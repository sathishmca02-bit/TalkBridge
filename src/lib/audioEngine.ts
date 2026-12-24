// Real-time 16kHz PCM capture (with hardware-rate resampling) + gapless 24kHz PCM playback + pitch analyzer

export function resampleFloat32(
  input: Float32Array,
  fromRate: number,
  toRate: number,
): Float32Array {
  if (fromRate === toRate || input.length === 0) return input;
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcPos = i * ratio;
    const i0 = Math.floor(srcPos);
    const i1 = Math.min(input.length - 1, i0 + 1);
    const frac = srcPos - i0;
    output[i] = input[i0] + (input[i1] - input[i0]) * frac;
  }
  return output;
}

export function float32ToInt16Base64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

export function base64ToInt16Float32(base64: string): Float32Array {
  const binary = atob(base64);
  const evenLen = binary.length & ~1;
  if (evenLen === 0) return new Float32Array(0);
  const bytes = new Uint8Array(evenLen);
  for (let i = 0; i < evenLen; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 0x8000;
  }
  return float32;
}

export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

export class PcmPlaybackScheduler {
  private ctx: AudioContext | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private gainNode: GainNode | null = null;
  private muted = false;
  private pendingChunks: Array<{
    base64: string;
    onVolume?: (rms: number) => void;
    streamTag?: string;
  }> = [];
  private ensuringPromise: Promise<void> | null = null;
  private lastStreamTag: string | null = null;
  private lastChunkEnqueuedAt = 0;
  private gestureAttached = false;
  private onBlockedChange?: ((blocked: boolean) => void) | null;

  public setBlockedListener(cb: ((blocked: boolean) => void) | null) {
    this.onBlockedChange = cb;
  }

  public isSuspended(): boolean {
    return this.ctx?.state === 'suspended';
  }

  private attachGestureUnlock() {
    if (this.gestureAttached || typeof document === 'undefined') return;
    this.gestureAttached = true;
    const unlock = () => {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx
          .resume()
          .then(() => {
            this.onBlockedChange?.(false);
            this.flushPending();
          })
          .catch(() => {});
      }
    };
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('keydown', unlock, { passive: true });
  }

  public async ensureContext(sinkId?: string) {
    this.attachGestureUnlock();
    if (this.ensuringPromise && !sinkId) {
      return this.ensuringPromise;
    }

    const run = async () => {
      if (!this.ctx || this.ctx.state === 'closed') {
        this.ctx = new AudioContext({ sampleRate: 24000 });
        this.gainNode = this.ctx.createGain();
        this.gainNode.gain.value = this.muted ? 0 : 1;
        this.gainNode.connect(this.ctx.destination);
        this.nextStartTime = this.ctx.currentTime + 0.06;
      }
      if (this.ctx.state === 'suspended') {
        try {
          await this.ctx.resume();
        } catch {
          // Will unlock on next user gesture
        }
      }
      this.onBlockedChange?.(this.ctx.state === 'suspended');

      if (
        sinkId &&
        'setSinkId' in this.ctx &&
        typeof (this.ctx as AudioContext & { setSinkId?: (id: string) => Promise<void> }).setSinkId ===
          'function'
      ) {
        try {
          await (this.ctx as AudioContext & { setSinkId: (id: string) => Promise<void> }).setSinkId(
            sinkId,
          );
        } catch {
          // Ignore unsupported sinkId
        }
      }
      this.flushPending();
    };

    this.ensuringPromise = run().finally(() => {
      this.ensuringPromise = null;
    });
    return this.ensuringPromise;
  }

  private flushPending() {
    if (!this.ctx || this.ctx.state !== 'running' || !this.gainNode) return;
    while (this.pendingChunks.length > 0) {
      const next = this.pendingChunks.shift()!;
      this.scheduleSync(next.base64, next.onVolume, next.streamTag);
    }
  }

  public setMuted(muted: boolean) {
    this.muted = muted;
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setValueAtTime(muted ? 0 : 1, this.ctx.currentTime);
    }
  }

  public isPlaying(): boolean {
    if (!this.ctx || this.ctx.state !== 'running') return false;
    return this.activeSources.size > 0 && this.ctx.currentTime < this.nextStartTime + 0.04;
  }

  public enqueueBase64Pcm(
    base64: string,
    onVolume?: (rms: number) => void,
    streamTag?: string,
  ) {
    const nowMs = Date.now();
    // Anti-interleave guard: never mix chunks from two competing speaker streams mid-burst
    if (
      streamTag &&
      this.lastStreamTag &&
      streamTag !== this.lastStreamTag &&
      nowMs - this.lastChunkEnqueuedAt < 450 &&
      this.isPlaying()
    ) {
      return;
    }

    if (!this.ctx || this.ctx.state !== 'running' || !this.gainNode) {
      if (this.pendingChunks.length >= 24) {
        this.pendingChunks.shift();
      }
      this.pendingChunks.push({ base64, onVolume, streamTag });
      if (this.ctx?.state === 'suspended') {
        this.onBlockedChange?.(true);
      }
      void this.ensureContext();
      return;
    }
    this.scheduleSync(base64, onVolume, streamTag);
  }

  private scheduleSync(
    base64: string,
    onVolume?: (rms: number) => void,
    streamTag?: string,
  ) {
    if (!this.ctx || !this.gainNode) return;

    const float32 = base64ToInt16Float32(base64);
    if (float32.length === 0) return;

    const rms = computeRms(float32);
    if (rms < 0.0012) {
      if (onVolume) onVolume(0);
      return;
    }

    this.lastStreamTag = streamTag || null;
    this.lastChunkEnqueuedAt = Date.now();

    if (onVolume) {
      onVolume(rms);
    }

    const now = this.ctx.currentTime;
    const isNewBurst = this.nextStartTime < now + 0.01;
    if (isNewBurst) {
      // Smooth 2ms edge ramp on burst onset to eliminate initial DAC click
      const rampSamples = Math.min(48, float32.length);
      for (let i = 0; i < rampSamples; i++) {
        float32[i] *= i / rampSamples;
      }
      this.nextStartTime = now + 0.06;
    }

    const buffer = this.ctx.createBuffer(1, float32.length, 24000);
    buffer.getChannelData(0).set(float32);

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(this.gainNode);

    source.start(this.nextStartTime);
    this.nextStartTime += buffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
    };
  }

  public clearQueue() {
    this.pendingChunks = [];
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    if (this.ctx) {
      this.nextStartTime = this.ctx.currentTime;
    }
    this.lastStreamTag = null;
  }

  public dispose() {
    this.clearQueue();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
    this.gainNode = null;
  }
}

export interface MicCaptureController {
  stop: () => void;
  setMuted: (muted: boolean) => void;
  getStream: () => MediaStream;
}

export function estimateFramePitchHz(samples: Float32Array, sampleRate = 16000): number | null {
  if (computeRms(samples) < 0.012) return null;
  const minLag = Math.floor(sampleRate / 340);
  const maxLag = Math.floor(sampleRate / 75);
  if (maxLag >= samples.length) return null;

  let bestLag = -1;
  let bestCorr = 0;
  let energy = 0;
  for (let i = 0; i < samples.length - maxLag; i++) {
    energy += samples[i] * samples[i];
  }
  if (energy <= 0.0001) return null;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let corr = 0;
    for (let i = 0; i < samples.length - lag; i++) {
      corr += samples[i] * samples[i + lag];
    }
    if (corr > bestCorr) {
      bestCorr = corr;
      bestLag = lag;
    }
  }

  if (bestLag <= 0 || bestCorr / energy < 0.35) return null;
  return Math.round(sampleRate / bestLag);
}

// Reusable silent 16kHz PCM frame (~128ms = 2048 Int16 samples = 4096 bytes) so VAD stays clocked smoothly
const SILENT_FRAME_BASE64 = float32ToInt16Base64(new Float32Array(2048));

export async function startMicPcmCapture(options: {
  echoCancellation: boolean;
  noiseSuppression: boolean;
  deviceId?: string;
  shouldSuppressInput?: () => boolean;
  onAudioChunk: (
    base64Pcm16k: string,
    rms: number,
    speechActive: boolean,
    pitchHz: number | null,
  ) => void;
}): Promise<MicCaptureController> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: options.deviceId ? { exact: options.deviceId } : undefined,
      echoCancellation: options.echoCancellation,
      noiseSuppression: options.noiseSuppression,
      autoGainControl: true,
      channelCount: 1,
    },
    video: false,
  });

  const ctx = new AudioContext({ sampleRate: 16000 });
  if (ctx.state === 'suspended') {
    await ctx.resume();
  }

  const bufferSize = ctx.sampleRate > 32000 ? 4096 : 2048;
  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(bufferSize, 1, 1);

  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;

  let isMuted = false;
  let stopped = false;

  // Keep strong references on window/controller so Chromium GC never pauses onaudioprocess mid-call
  const gcPin = { ctx, source, processor, silentGain };

  processor.onaudioprocess = (event) => {
    if (stopped) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    if (isMuted) {
      options.onAudioChunk('', 0, false, null);
      return;
    }

    const rawInput = event.inputBuffer.getChannelData(0);
    // Resample to exact 16kHz if OS/Bluetooth forced 44.1kHz or 48kHz AudioContext
    const samples16k =
      ctx.sampleRate !== 16000 ? resampleFloat32(rawInput, ctx.sampleRate, 16000) : rawInput;

    const rms = computeRms(samples16k);
    const speechActive = rms >= 0.005;

    // In speakerphone mode while audio is playing, keep 16kHz stream clocked cleanly with silence
    // if sound is quieter than speaker bleed threshold (0.025), while allowing clear barge-in speech (>= 0.025)
    if (options.shouldSuppressInput?.() && rms < 0.025) {
      options.onAudioChunk(SILENT_FRAME_BASE64, rms, false, null);
      return;
    }

    const pitchHz = speechActive ? estimateFramePitchHz(samples16k, 16000) : null;
    const base64 = float32ToInt16Base64(samples16k);
    options.onAudioChunk(base64, rms, speechActive, pitchHz);
  };

  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  return {
    stop: () => {
      stopped = true;
      void gcPin;
      processor.onaudioprocess = null;
      processor.disconnect();
      source.disconnect();
      silentGain.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      if (ctx.state !== 'closed') {
        void ctx.close();
      }
    },
    setMuted: (muted: boolean) => {
      isMuted = muted;
      stream.getAudioTracks().forEach((t) => {
        t.enabled = !muted;
      });
    },
    getStream: () => stream,
  };
}

// Autocorrelation pitch detector on recorded PCM buffer for honest voice profile analysis
export async function analyzeAudioBlobCharacteristics(blob: Blob): Promise<{
  durationMs: number;
  pitchHz: number;
  timbre: 'warm' | 'bright' | 'deep' | 'balanced';
}> {
  const arrayBuffer = await blob.arrayBuffer();
  const ctx = new AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    const data = decoded.getChannelData(0);
    const sampleRate = decoded.sampleRate;
    const durationMs = Math.max(500, Math.round(decoded.duration * 1000));

    const frameSize = 2048;
    const pitches: number[] = [];
    for (let offset = 0; offset + frameSize < data.length; offset += frameSize) {
      const slice = data.subarray(offset, offset + frameSize);
      if (computeRms(slice) < 0.015) continue;
      let bestLag = -1;
      let bestCorr = 0;
      const minLag = Math.floor(sampleRate / 350);
      const maxLag = Math.floor(sampleRate / 70);
      for (let lag = minLag; lag <= maxLag; lag++) {
        let corr = 0;
        for (let i = 0; i < frameSize - lag; i++) {
          corr += slice[i] * slice[i + lag];
        }
        if (corr > bestCorr) {
          bestCorr = corr;
          bestLag = lag;
        }
      }
      if (bestLag > 0) {
        pitches.push(sampleRate / bestLag);
      }
    }

    pitches.sort((a, b) => a - b);
    const medianPitch = pitches.length > 0 ? pitches[Math.floor(pitches.length / 2)] : 155;
    const clampedPitch = Math.round(Math.max(75, Math.min(340, medianPitch)));

    let timbre: 'warm' | 'bright' | 'deep' | 'balanced' = 'balanced';
    if (clampedPitch < 125) timbre = 'deep';
    else if (clampedPitch < 165) timbre = 'warm';
    else if (clampedPitch > 205) timbre = 'bright';

    return { durationMs, pitchHz: clampedPitch, timbre };
  } finally {
    if (ctx.state !== 'closed') {
      await ctx.close();
    }
  }
}

export async function listAudioDevices(): Promise<{
  inputs: MediaDeviceInfo[];
  outputs: MediaDeviceInfo[];
}> {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return { inputs: [], outputs: [] };
  }
  const devices = await navigator.mediaDevices.enumerateDevices();
  return {
    inputs: devices.filter((d) => d.kind === 'audioinput'),
    outputs: devices.filter((d) => d.kind === 'audiooutput'),
  };
}
