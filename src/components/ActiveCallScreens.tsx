import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Headphones,
  Languages,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneOff,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import {
  PcmPlaybackScheduler,
  listAudioDevices,
  startMicPcmCapture,
  type MicCaptureController,
} from '../lib/audioEngine.ts';
import { getLanguageByCode } from '../shared/languages.ts';
import type {
  ActiveCallSession,
  IncomingCallInvite,
  LiveSubtitleEntry,
  PrivateSettings,
  UserProfile,
} from '../types/app.ts';

interface IncomingCallScreenProps {
  invite: IncomingCallInvite;
  userLanguage: string;
  onAccept: () => void;
  onDecline: () => void;
}

export function IncomingCallScreen({
  invite,
  userLanguage,
  onAccept,
  onDecline,
}: IncomingCallScreenProps) {
  return (
    <div className="fixed inset-0 h-[100dvh] z-50 bg-slate-950 text-white flex flex-col items-center justify-between px-4 sm:px-6 py-10 pb-safe overflow-hidden">
      <div className="text-center space-y-2">
        <p className="text-xs font-medium tracking-wide text-blue-400">
          {invite.isSimCall
            ? invite.simSource === 'carrier_pstn'
              ? 'Incoming Carrier Mobile Call'
              : 'Incoming Android SIM Call'
            : `Incoming ${invite.callType === 'video' ? 'Translated Video Call' : 'Translated Voice Call'}`}
        </p>
        <p className="text-xs text-slate-400">
          {getLanguageByCode(invite.fromNativeLanguage).name} → {getLanguageByCode(userLanguage).name}
        </p>
      </div>

      <div className="flex flex-col items-center text-center space-y-5">
        <Avatar src={invite.fromAvatar} name={invite.fromName} size="xl" />
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl sm:text-3xl font-bold">{invite.fromName}</h1>
          <p className="text-sm text-slate-400">
            {invite.fromNativeLanguage === 'auto'
              ? 'Auto-Detecting Caller Language (Hindi, English, etc.)'
              : `Speaking ${getLanguageByCode(invite.fromNativeLanguage).name} (${getLanguageByCode(invite.fromNativeLanguage).nativeName})`}
          </p>
          {invite.isSimCall && invite.simSource === 'android_native' && (
            <p className="text-xs text-emerald-300 max-w-xs mx-auto">
              Answer on your phone, turn on Speaker, and tap Accept below to translate live.
            </p>
          )}
        </div>
      </div>

      <div className="flex items-center gap-6 sm:gap-8">
        <button
          type="button"
          onClick={onDecline}
          className="min-w-[68px] min-h-[68px] px-6 py-4 rounded-full bg-red-600 hover:bg-red-700 text-white flex flex-col items-center justify-center gap-1 transition-colors"
        >
          <PhoneOff className="w-6 h-6" />
          <span className="text-[11px] font-medium">Dismiss</span>
        </button>
        <button
          type="button"
          onClick={onAccept}
          className="min-w-[68px] min-h-[68px] px-6 py-4 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex flex-col items-center justify-center gap-1 transition-colors"
        >
          <Phone className="w-6 h-6" />
          <span className="text-[11px] font-medium">
            {invite.isSimCall ? 'Translate' : 'Accept'}
          </span>
        </button>
      </div>
    </div>
  );
}

interface ActiveCallScreenProps {
  session: ActiveCallSession;
  userProfile: UserProfile;
  privateSettings: PrivateSettings;
  wsRef: React.RefObject<WebSocket | null>;
  wsConnected: boolean;
  onEndCall: (summary: {
    durationSec: number;
    avgLatencyMs: number;
    translationEnabled: boolean;
    segments: Array<{
      id: string;
      speakerLabel: string;
      sourceLang: string;
      targetLang: string;
      originalText: string;
      translatedText: string;
      latencyMs: number;
    }>;
  }) => Promise<void>;
}

export function ActiveCallScreen({
  session,
  userProfile,
  privateSettings,
  wsRef,
  wsConnected,
  onEndCall,
}: ActiveCallScreenProps) {
  const [muted, setMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [videoEnabled, setVideoEnabled] = useState(session.callType === 'video');
  const [translationEnabled, setTranslationEnabled] = useState(session.translationEnabled);
  const [autoCompanion, setAutoCompanion] = useState(session.mode === 'companion');
  const [bridgeTurn, setBridgeTurn] = useState<'local' | 'peer'>('local');

  const [durationSec, setDurationSec] = useState(0);
  const [micRms, setMicRms] = useState(0);
  const [outRms, setOutRms] = useState(0);
  const [speechActive, setSpeechActive] = useState(false);
  const [latestLatencyMs, setLatestLatencyMs] = useState<number | null>(null);
  const [connectionQuality, setConnectionQuality] = useState<'Connecting' | 'Good' | 'Fair' | 'Reconnecting'>('Connecting');
  const [subtitles, setSubtitles] = useState<LiveSubtitleEntry[]>([]);
  const [interimInput, setInterimInput] = useState('');
  const [interimOutput, setInterimOutput] = useState('');
  const [engineStatus, setEngineStatus] = useState('Initializing stream...');
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedOutputId, setSelectedOutputId] = useState('');

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const subtitlesEndRef = useRef<HTMLDivElement | null>(null);

  const micControllerRef = useRef<MicCaptureController | null>(null);
  const playbackRef = useRef<PcmPlaybackScheduler>(new PcmPlaybackScheduler());
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const videoStreamRef = useRef<MediaStream | null>(null);
  const latenciesRef = useRef<number[]>([]);
  const finalizedTurnsRef = useRef<
    Array<{
      id: string;
      speakerLabel: string;
      sourceLang: string;
      targetLang: string;
      originalText: string;
      translatedText: string;
      latencyMs: number;
    }>
  >([]);

  const translationEnabledRef = useRef(translationEnabled);
  translationEnabledRef.current = translationEnabled;

  const isSingleDeviceMode = session.mode === 'bridge' || session.mode === 'companion';
  const effectiveEngineMode: 'translate' | 'companion' =
    isSingleDeviceMode && autoCompanion ? 'companion' : 'translate';

  const activeSourceLang =
    isSingleDeviceMode && !autoCompanion && bridgeTurn === 'peer'
      ? session.peerLanguage
      : session.userLanguage;
  const activeTargetLang =
    isSingleDeviceMode && !autoCompanion && bridgeTurn === 'peer'
      ? session.userLanguage
      : session.peerLanguage;
  const activeSpeakerName =
    isSingleDeviceMode && !autoCompanion && bridgeTurn === 'peer'
      ? session.peerName
      : userProfile.displayName;

  const cleanTelHref = session.peerPhoneNumber
    ? `tel:${session.peerPhoneNumber.replace(/[^+\d*#]/g, '')}`
    : null;

  // Call duration timer
  useEffect(() => {
    const t = window.setInterval(() => {
      setDurationSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(t);
  }, []);

  // Auto-scroll live subtitle feed to newest line
  useEffect(() => {
    subtitlesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [subtitles.length, interimInput, interimOutput]);

  // Load audio output devices (Bluetooth headsets, external speakers)
  useEffect(() => {
    listAudioDevices().then(({ outputs }) => {
      setAudioOutputs(outputs);
    }).catch(() => {});
  }, []);

  // Decay output speaker meter smoothly when audio finishes
  useEffect(() => {
    const meterTimer = window.setInterval(() => {
      if (!playbackRef.current.isPlaying()) {
        setOutRms((prev) => (prev > 0.01 ? prev * 0.6 : 0));
      }
    }, 120);
    return () => window.clearInterval(meterTimer);
  }, []);

  // Handle WebSocket translation & WebRTC signaling events
  useEffect(() => {
    const ws = wsRef.current;
    if (!ws) return;

    const onMessage = async (event: MessageEvent) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = String(msg.type || '');

      if (type === 'translate:ready') {
        setEngineStatus(
          effectiveEngineMode === 'companion'
            ? 'Ready — listening to both languages'
            : 'Ready — start speaking',
        );
        if (isSingleDeviceMode) setConnectionQuality('Good');
      } else if (type === 'translate:error') {
        setEngineStatus(String(msg.error || 'Translation error'));
      } else if (type === 'translate:subtitle') {
        const kind = String(msg.kind || '');
        const text = String(msg.text || '');
        const latency = Number(msg.latencyMs || 0);
        if (latency > 0) {
          setLatestLatencyMs(latency);
          latenciesRef.current.push(latency);
        }
        if (kind === 'input') setInterimInput(text);
        if (kind === 'output') setInterimOutput(text);
      } else if (type === 'translate:turn_complete') {
        const originalText = String(msg.originalText || '').trim();
        const translatedText = String(msg.translatedText || '').trim();
        const latency = Number(msg.latencyMs || 0);
        const speakerName = String(
          effectiveEngineMode === 'companion' ? 'Live Interpreter' : msg.speakerName || activeSpeakerName,
        );
        const sourceLang = String(msg.sourceLang || activeSourceLang);
        const targetLang = String(msg.targetLang || activeTargetLang);
        setInterimInput('');
        setInterimOutput('');
        if (originalText || translatedText) {
          const entry: LiveSubtitleEntry = {
            id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            speakerName,
            isLocal: msg.speakerUid === userProfile.uid,
            sourceLang,
            targetLang,
            originalText: originalText || '(spoken audio)',
            translatedText: translatedText || '(translated speech)',
            latencyMs: latency || latestLatencyMs || 450,
            isFinal: true,
            timestamp: Date.now(),
          };
          setSubtitles((prev) => [...prev.slice(-30), entry]);
          finalizedTurnsRef.current.push({
            id: entry.id,
            speakerLabel: entry.speakerName,
            sourceLang: entry.sourceLang,
            targetLang: entry.targetLang,
            originalText: entry.originalText,
            translatedText: entry.translatedText,
            latencyMs: entry.latencyMs,
          });
        }
      } else if (type === 'translate:audio_out') {
        const audio = String(msg.audio || '');
        const latency = Number(msg.latencyMs || 0);
        if (latency > 0) setLatestLatencyMs(latency);
        if (audio && translationEnabledRef.current) {
          playbackRef.current.enqueueBase64Pcm(audio, (rms) => {
            setOutRms(Math.min(1, rms * 6));
          });
        }
      } else if (type === 'translate:interrupted') {
        if (session.mode === 'webrtc') {
          playbackRef.current.clearQueue();
          setOutRms(0);
        }
      } else if (type === 'call:toggle-translation') {
        const enabled = Boolean(msg.enabled);
        setTranslationEnabled(enabled);
      } else if (type === 'webrtc:offer' && pcRef.current) {
        await pcRef.current.setRemoteDescription(msg.offer as RTCSessionDescriptionInit);
        const answer = await pcRef.current.createAnswer();
        await pcRef.current.setLocalDescription(answer);
        ws.send(
          JSON.stringify({
            type: 'webrtc:answer',
            toClientId: session.peerClientId,
            answer,
          }),
        );
      } else if (type === 'webrtc:answer' && pcRef.current) {
        await pcRef.current.setRemoteDescription(msg.answer as RTCSessionDescriptionInit);
      } else if (type === 'webrtc:ice-candidate' && pcRef.current && msg.candidate) {
        try {
          await pcRef.current.addIceCandidate(msg.candidate as RTCIceCandidateInit);
        } catch {
          // ignore stale candidates
        }
      } else if (type === 'call:end') {
        await finalizeAndExit();
      }
    };

    ws.addEventListener('message', onMessage);
    return () => {
      ws.removeEventListener('message', onMessage);
    };
  }, [
    wsRef,
    session.peerClientId,
    session.mode,
    effectiveEngineMode,
    isSingleDeviceMode,
    userProfile.uid,
    activeSpeakerName,
    activeSourceLang,
    activeTargetLang,
  ]);

  // Start microphone capture + Gemini Live Translate / Companion stream
  useEffect(() => {
    let cancelled = false;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setConnectionQuality('Reconnecting');
      setEngineStatus('Waiting for real-time signaling connection...');
      return;
    }

    const startPipeline = async () => {
      try {
        await playbackRef.current.ensureContext(selectedOutputId || undefined);

        if (session.mode === 'pstn') {
          setConnectionQuality('Good');
          setEngineStatus('Connected to carrier phone line');
        } else if (translationEnabled) {
          ws.send(
            JSON.stringify({
              type: 'translate:start',
              channelKey: 'call_main',
              mode: effectiveEngineMode,
              sourceLang: activeSourceLang,
              targetLang: activeTargetLang,
              voiceMode: userProfile.voiceMode,
              presetVoiceName: userProfile.matchedPresetVoice,
              forwardToClientId: session.mode === 'webrtc' ? session.peerClientId : null,
            }),
          );
        } else {
          setEngineStatus('Direct call audio (translation paused)');
        }

        const mic = await startMicPcmCapture({
          echoCancellation: privateSettings.echoCancellation,
          noiseSuppression: privateSettings.noiseSuppression,
          shouldSuppressInput: () =>
            (isSingleDeviceMode || session.mode === 'pstn') && playbackRef.current.isPlaying(),
          onAudioChunk: (base64Pcm16k, rms, active) => {
            if (cancelled) return;
            setMicRms(Math.min(1, rms * 8));
            setSpeechActive(active);
            if (base64Pcm16k && translationEnabledRef.current && ws.readyState === WebSocket.OPEN) {
              if (session.mode === 'pstn' && session.callSid) {
                ws.send(
                  JSON.stringify({
                    type: 'pstn:audio',
                    callSid: session.callSid,
                    audio: base64Pcm16k,
                  }),
                );
              } else {
                ws.send(
                  JSON.stringify({
                    type: 'translate:audio',
                    channelKey: 'call_main',
                    audio: base64Pcm16k,
                  }),
                );
              }
            }
          },
        });

        if (cancelled) {
          mic.stop();
          return;
        }
        micControllerRef.current = mic;
      } catch (err) {
        setEngineStatus(
          err instanceof Error ? err.message : 'Microphone access is required for live calls.',
        );
      }
    };

    void startPipeline();

    return () => {
      cancelled = true;
      micControllerRef.current?.stop();
      micControllerRef.current = null;
      if (ws.readyState === WebSocket.OPEN && session.mode !== 'pstn') {
        ws.send(JSON.stringify({ type: 'translate:stop', channelKey: 'call_main' }));
      }
    };
  }, [
    wsConnected,
    effectiveEngineMode,
    activeSourceLang,
    activeTargetLang,
    translationEnabled,
    userProfile.voiceMode,
    userProfile.matchedPresetVoice,
    privateSettings.echoCancellation,
    privateSettings.noiseSuppression,
    session.mode,
    session.peerClientId,
    isSingleDeviceMode,
  ]);

  // WebRTC PeerConnection setup for 2-user audio/video transport
  useEffect(() => {
    if (session.mode !== 'webrtc' || !session.peerClientId) return;
    const ws = wsRef.current;
    if (!ws) return;

    let active = true;
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    pcRef.current = pc;

    pc.onicecandidate = (ev) => {
      if (ev.candidate && ws.readyState === WebSocket.OPEN) {
        ws.send(
          JSON.stringify({
            type: 'webrtc:ice-candidate',
            toClientId: session.peerClientId,
            candidate: ev.candidate,
          }),
        );
      }
    };

    pc.ontrack = (ev) => {
      const [stream] = ev.streams;
      if (remoteVideoRef.current && stream) {
        remoteVideoRef.current.srcObject = stream;
      }
      if (remoteAudioRef.current && stream) {
        remoteAudioRef.current.srcObject = stream;
        remoteAudioRef.current.muted = translationEnabledRef.current;
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') setConnectionQuality('Good');
      else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        setConnectionQuality('Reconnecting');
      }
    };

    const statsInterval = window.setInterval(async () => {
      if (!pcRef.current) return;
      try {
        const stats = await pcRef.current.getStats();
        stats.forEach((report) => {
          if (report.type === 'candidate-pair' && report.state === 'succeeded' && typeof report.currentRoundTripTime === 'number') {
            const rttMs = report.currentRoundTripTime * 1000;
            setConnectionQuality(rttMs < 180 ? 'Good' : 'Fair');
          }
        });
      } catch {
        // ignore stats error
      }
    }, 3000);

    const setupMediaAndOffer = async () => {
      try {
        const media = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: privateSettings.echoCancellation,
            noiseSuppression: privateSettings.noiseSuppression,
          },
          video: videoEnabled,
        });
        if (!active) {
          media.getTracks().forEach((t) => t.stop());
          return;
        }
        videoStreamRef.current = media;
        if (localVideoRef.current && videoEnabled) {
          localVideoRef.current.srcObject = media;
        }
        media.getTracks().forEach((track) => pc.addTrack(track, media));

        if (session.direction === 'outgoing') {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          ws.send(
            JSON.stringify({
              type: 'webrtc:offer',
              toClientId: session.peerClientId,
              offer,
            }),
          );
        }
      } catch {
        // audio-only fallback handled by PCM bridge
      }
    };

    void setupMediaAndOffer();

    return () => {
      active = false;
      window.clearInterval(statsInterval);
      videoStreamRef.current?.getTracks().forEach((t) => t.stop());
      videoStreamRef.current = null;
      pc.close();
      pcRef.current = null;
    };
  }, [session.mode, session.peerClientId, session.direction, videoEnabled]);

  useEffect(() => {
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = translationEnabled || speakerMuted;
    }
    playbackRef.current.setMuted(speakerMuted);
  }, [translationEnabled, speakerMuted]);

  useEffect(() => {
    if (selectedOutputId) {
      void playbackRef.current.ensureContext(selectedOutputId);
    }
  }, [selectedOutputId]);

  useEffect(() => {
    return () => {
      playbackRef.current.dispose();
    };
  }, []);

  async function finalizeAndExit() {
    const lats = latenciesRef.current;
    const avg = lats.length > 0 ? Math.round(lats.reduce((a, b) => a + b, 0) / lats.length) : 0;
    if (session.mode === 'webrtc' && session.peerClientId && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'call:end',
          toClientId: session.peerClientId,
          roomId: session.roomId,
        }),
      );
    }
    await onEndCall({
      durationSec,
      avgLatencyMs: avg,
      translationEnabled,
      segments: finalizedTurnsRef.current,
    });
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    micControllerRef.current?.setMuted(next);
  }

  function toggleTranslation() {
    const next = !translationEnabled;
    setTranslationEnabled(next);
    if (session.mode === 'webrtc' && session.peerClientId && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'call:toggle-translation',
          toClientId: session.peerClientId,
          enabled: next,
        }),
      );
    }
  }

  const mins = String(Math.floor(durationSec / 60)).padStart(2, '0');
  const secs = String(durationSec % 60).padStart(2, '0');

  return (
    <div className="fixed inset-0 h-[100dvh] z-50 bg-slate-950 text-white flex flex-col overflow-hidden">
      {/* Top Call Telemetry Bar */}
      <header className="px-3 sm:px-6 py-2.5 sm:py-3.5 border-b border-slate-800/80 flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <p className="text-sm font-semibold truncate">{session.peerName}</p>
          <p className="text-[11px] sm:text-xs text-slate-400 truncate">
            {getLanguageByCode(session.userLanguage).name} ↔ {getLanguageByCode(session.peerLanguage).name}
            <span aria-hidden="true"> · </span>
            <span className="font-mono tabular-nums">{mins}:{secs}</span>
          </p>
        </div>

        <div className="flex items-center gap-2 sm:gap-3 text-[11px] sm:text-xs text-slate-300 shrink-0">
          <span className="font-mono tabular-nums">
            {latestLatencyMs !== null ? `${latestLatencyMs} ms` : '— ms'}
          </span>
          <span aria-hidden="true" className="text-slate-600">·</span>
          <span>{wsConnected ? connectionQuality : 'Reconnecting'}</span>
        </div>
      </header>

      {/* Main Stage: Responsive Mobile Stack / Desktop 12-Col Split */}
      <main className="flex-1 min-h-0 px-3 sm:px-6 py-3 sm:py-5 max-w-5xl w-full mx-auto flex flex-col lg:grid lg:grid-cols-12 gap-3 sm:gap-5 overflow-hidden">
        {/* Participants & Normal Call Companion Controls */}
        <div className="lg:col-span-5 flex flex-col gap-2.5 sm:gap-4 shrink-0 lg:shrink">
          {/* Native Carrier Call Companion Banner when in companion or pstn mode */}
          {(session.mode === 'companion' || session.mode === 'pstn') && (
            <div className="rounded-xl bg-blue-950/60 border border-blue-800/80 p-3 flex flex-wrap items-center justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-blue-200">
                  {session.mode === 'pstn' ? 'Carrier Call Connected Live' : 'Phone Call Translator'}
                </p>
                <p className="text-[11px] text-slate-300 leading-snug">
                  {session.mode === 'pstn'
                    ? 'Speak naturally in your language — your translated voice goes directly into the phone call.'
                    : 'Turn on Speakerphone during your phone call — both voices translate automatically.'}
                </p>
              </div>
              {cleanTelHref && (
                <a
                  href={cleanTelHref}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  <span>Dial Phone</span>
                </a>
              )}
            </div>
          )}

          {/* Remote / Partner Stage */}
          <div
            className={`relative rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden ${
              videoEnabled && session.mode === 'webrtc'
                ? 'min-h-[180px] sm:min-h-[220px] flex-1 flex flex-col items-center justify-center p-4 text-center'
                : 'p-3.5 sm:p-5 lg:flex-1 flex lg:flex-col items-center lg:justify-center justify-between gap-3'
            }`}
          >
            {videoEnabled && session.mode === 'webrtc' ? (
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className="absolute inset-0 w-full h-full object-cover"
              />
            ) : null}
            <audio ref={remoteAudioRef} autoPlay className="hidden" />
            <div
              className={`relative z-10 flex items-center gap-3 min-w-0 ${
                videoEnabled && session.mode === 'webrtc'
                  ? 'flex-col text-center'
                  : 'lg:flex-col lg:text-center'
              }`}
            >
              <Avatar src={session.peerAvatar} name={session.peerName} size="md" />
              <div className="min-w-0">
                <p className="text-sm sm:text-base font-semibold truncate">{session.peerName}</p>
                <p className="text-[11px] sm:text-xs text-slate-400 truncate">
                  {getLanguageByCode(session.peerLanguage).name} ({getLanguageByCode(session.peerLanguage).nativeName})
                </p>
              </div>
            </div>
            <div className="relative z-10 flex flex-col items-end lg:items-center gap-1 shrink-0">
              <div className="w-24 sm:w-36 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-transform duration-75 origin-left"
                  style={{ transform: `scaleX(${Math.max(0.04, outRms)})` }}
                />
              </div>
              <p className="text-[10px] sm:text-[11px] text-slate-400">
                {outRms > 0.08 ? 'Playing speech' : 'Listening'}
              </p>
            </div>
          </div>

          {/* Local Speaker Card */}
          <div className="rounded-2xl bg-slate-900 border border-slate-800 p-3 sm:p-4 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {videoEnabled && session.mode === 'webrtc' ? (
                <video
                  ref={localVideoRef}
                  autoPlay
                  muted
                  playsInline
                  className="w-10 h-10 sm:w-12 sm:h-12 rounded-full object-cover bg-slate-800 shrink-0"
                />
              ) : (
                <Avatar src={userProfile.avatarUrl} name={userProfile.displayName} size="sm" />
              )}
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-semibold truncate">{userProfile.displayName} (You)</p>
                <p className="text-[11px] sm:text-xs text-slate-400 truncate">
                  {autoCompanion
                    ? `Auto ${getLanguageByCode(session.userLanguage).name} ↔ ${getLanguageByCode(session.peerLanguage).name}`
                    : `${getLanguageByCode(activeSourceLang).name} → ${getLanguageByCode(activeTargetLang).name}`}{' '}
                  · {userProfile.voiceMode === 'mirror' ? 'Mirror' : userProfile.matchedPresetVoice}
                </p>
              </div>
            </div>
            <div className="text-right shrink-0 space-y-1">
              <div className="w-20 sm:w-24 h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-500 transition-transform duration-75 origin-left"
                  style={{ transform: `scaleX(${muted ? 0 : Math.max(0.04, micRms)})` }}
                />
              </div>
              <p className="text-[10px] sm:text-[11px] text-slate-400">
                {muted ? 'Muted' : speechActive ? 'Speaking' : 'Mic ready'}
              </p>
            </div>
          </div>

          {/* Single-device turn & Auto-Companion mode controls */}
          {isSingleDeviceMode && (
            <div className="flex items-center gap-2">
              {!autoCompanion && (
                <button
                  type="button"
                  onClick={() => setBridgeTurn((t) => (t === 'local' ? 'peer' : 'local'))}
                  className="flex-1 min-h-[44px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium flex items-center justify-center gap-2 transition-colors"
                >
                  <ArrowLeftRight className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    Now: {getLanguageByCode(activeSourceLang).name} → {getLanguageByCode(activeTargetLang).name} (Switch)
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setAutoCompanion((a) => !a)}
                className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap ${
                  autoCompanion
                    ? 'flex-1 bg-emerald-600/20 border-emerald-600 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                }`}
              >
                {autoCompanion ? 'Auto Receiver Language (Tap for Turns)' : 'Auto Both Languages'}
              </button>
            </div>
          )}
        </div>

        {/* Right: Synchronized Bilingual Subtitles */}
        <div className="lg:col-span-7 flex-1 min-h-0 rounded-2xl bg-slate-900 border border-slate-800 p-3.5 sm:p-5 flex flex-col justify-between overflow-hidden">
          <div className="flex items-center justify-between gap-2 pb-2.5 sm:pb-3 border-b border-slate-800 shrink-0">
            <h2 className="text-xs sm:text-sm font-semibold text-white whitespace-nowrap">
              Live Subtitles
            </h2>
            <span className="text-[11px] sm:text-xs text-slate-400 truncate">{engineStatus}</span>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto py-3 space-y-3">
            {subtitles.length === 0 && !interimInput && !interimOutput && (
              <div className="h-full flex flex-col items-center justify-center text-center py-6 space-y-2">
                <Languages className="w-6 h-6 text-slate-500" />
                <p className="text-sm text-slate-300">
                  {autoCompanion
                    ? session.peerLanguage === 'auto'
                      ? `Speak ${getLanguageByCode(session.userLanguage).name} — we auto-detect their language`
                      : `Speak in ${getLanguageByCode(session.userLanguage).name} or ${getLanguageByCode(session.peerLanguage).name}`
                    : `Start speaking in ${getLanguageByCode(activeSourceLang).name}`}
                </p>
                <p className="text-xs text-slate-500 max-w-sm">
                  {autoCompanion
                    ? `Whichever language the other person speaks, you hear ${getLanguageByCode(session.userLanguage).name} and your replies match their language.`
                    : `Your words appear here and translate into ${getLanguageByCode(activeTargetLang).name} right away.`}
                </p>
              </div>
            )}

            {subtitles.map((item) => (
              <div key={item.id} className="space-y-1 pb-2.5 border-b border-slate-800/70">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    {item.speakerName} · {getLanguageByCode(item.sourceLang).name} ↔ {getLanguageByCode(item.targetLang).name}
                  </span>
                  <span className="font-mono tabular-nums">{item.latencyMs} ms</span>
                </div>
                <p className="text-xs text-slate-400">{item.originalText}</p>
                <p className="text-sm sm:text-base font-medium text-white">{item.translatedText}</p>
              </div>
            ))}

            {(interimInput || interimOutput) && (
              <div className="p-3 rounded-xl bg-slate-800/70 border border-slate-700 space-y-1">
                <p className="text-[11px] text-blue-400">Translating live...</p>
                {interimInput && <p className="text-xs text-slate-300">{interimInput}</p>}
                {interimOutput && <p className="text-sm sm:text-base font-medium text-white">{interimOutput}</p>}
              </div>
            )}
            <div ref={subtitlesEndRef} />
          </div>

          {/* Bluetooth / Audio Output Selector */}
          {audioOutputs.length > 0 && (
            <div className="pt-2.5 border-t border-slate-800 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Headphones className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Output Device</span>
              </div>
              <select
                value={selectedOutputId}
                onChange={(e) => setSelectedOutputId(e.target.value)}
                className="min-h-[38px] max-w-[220px] px-2.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-200 truncate"
              >
                <option value="">System Default / Speaker</option>
                {audioOutputs.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Audio Output ${d.deviceId.slice(0, 6)}`}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </main>

      {/* Bottom Call Controls Bar — fits 375px cleanly in 5 columns */}
      <footer className="px-2 sm:px-6 py-2.5 sm:py-4 border-t border-slate-800/80 grid grid-cols-5 gap-1.5 sm:flex sm:items-center sm:justify-center sm:gap-4 pb-safe shrink-0 bg-slate-950">
        <button
          type="button"
          onClick={toggleMute}
          className={`min-h-[50px] px-1.5 sm:px-4 py-2 rounded-2xl text-[10px] sm:text-xs font-medium flex flex-col items-center justify-center gap-1 transition-colors ${
            muted ? 'bg-red-600/20 text-red-400 border border-red-700' : 'bg-slate-800 hover:bg-slate-700 text-white'
          }`}
        >
          {muted ? <MicOff className="w-4 h-4 sm:w-5 sm:h-5" /> : <Mic className="w-4 h-4 sm:w-5 sm:h-5" />}
          <span>{muted ? 'Unmute' : 'Mute'}</span>
        </button>

        <button
          type="button"
          onClick={() => setSpeakerMuted((s) => !s)}
          className={`min-h-[50px] px-1.5 sm:px-4 py-2 rounded-2xl text-[10px] sm:text-xs font-medium flex flex-col items-center justify-center gap-1 transition-colors ${
            speakerMuted ? 'bg-amber-600/20 text-amber-300 border border-amber-700' : 'bg-slate-800 hover:bg-slate-700 text-white'
          }`}
        >
          {speakerMuted ? <VolumeX className="w-4 h-4 sm:w-5 sm:h-5" /> : <Volume2 className="w-4 h-4 sm:w-5 sm:h-5" />}
          <span>{speakerMuted ? 'Muted' : 'Speaker'}</span>
        </button>

        <button
          type="button"
          onClick={() => setVideoEnabled((v) => !v)}
          className={`min-h-[50px] px-1.5 sm:px-4 py-2 rounded-2xl text-[10px] sm:text-xs font-medium flex flex-col items-center justify-center gap-1 transition-colors ${
            videoEnabled ? 'bg-blue-600 text-white' : 'bg-slate-800 hover:bg-slate-700 text-white'
          }`}
        >
          {videoEnabled ? <Video className="w-4 h-4 sm:w-5 sm:h-5" /> : <VideoOff className="w-4 h-4 sm:w-5 sm:h-5" />}
          <span>Video</span>
        </button>

        <button
          type="button"
          onClick={toggleTranslation}
          className={`min-h-[50px] px-1.5 sm:px-4 py-2 rounded-2xl text-[10px] sm:text-xs font-medium flex flex-col items-center justify-center gap-1 transition-colors whitespace-nowrap ${
            translationEnabled
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
              : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
          }`}
        >
          <Languages className="w-4 h-4 sm:w-5 sm:h-5" />
          <span>{translationEnabled ? 'Translate' : 'Paused'}</span>
        </button>

        <button
          type="button"
          onClick={finalizeAndExit}
          className="min-h-[50px] px-1.5 sm:px-6 py-2 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-[10px] sm:text-xs font-medium flex flex-col items-center justify-center gap-1 transition-colors"
        >
          <PhoneOff className="w-4 h-4 sm:w-5 sm:h-5" />
          <span>End</span>
        </button>
      </footer>
    </div>
  );
}
