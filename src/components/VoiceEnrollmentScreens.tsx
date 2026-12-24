import { useEffect, useRef, useState } from 'react';
import { Mic, Play, ShieldCheck, Square, Trash2, Volume2, CheckCircle2 } from 'lucide-react';
import {
  PcmPlaybackScheduler,
  analyzeAudioBlobCharacteristics,
  startMicPcmCapture,
  type MicCaptureController,
} from '../lib/audioEngine.ts';
import { authFetch } from '../lib/firebase.ts';
import { SUPPORTED_LANGUAGES, getLanguageByCode } from '../shared/languages.ts';
import type { CapabilitiesInfo, GeminiVoiceOption, VoiceMode, VoiceProfile } from '../types/app.ts';

interface VoiceEnrollmentScreenProps {
  uid: string;
  nativeLanguage: string;
  onProfileCreated: (profileId: string, matchedVoiceId: string) => Promise<void>;
  onNavigateProfiles: () => void;
}

const CONSENT_STATEMENT =
  'I explicitly authorize TalkBridge AI to analyze my voice recording to configure my personal translation voice profile and prevent unauthorized impersonation.';

export function VoiceEnrollmentScreen({
  uid,
  nativeLanguage,
  onProfileCreated,
  onNavigateProfiles,
}: VoiceEnrollmentScreenProps) {
  const [label, setLabel] = useState('Primary Natural Voice');
  const [consentChecked, setConsentChecked] = useState(false);
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [analysisResult, setAnalysisResult] = useState<{
    transcript: string;
    pitchHz: number;
    timbre: 'warm' | 'bright' | 'deep' | 'balanced';
    durationMs: number;
    matchedVoiceId: string;
    matchedVoiceName: string;
    note: string;
  } | null>(null);
  const [rmsLevel, setRmsLevel] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const timerRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const animRef = useRef<number | null>(null);

  const lang = getLanguageByCode(nativeLanguage);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (animRef.current) cancelAnimationFrame(animRef.current);
      if (recordedUrl) URL.revokeObjectURL(recordedUrl);
    };
  }, [recordedUrl]);

  async function startRecording() {
    setErrorMsg(null);
    setAnalysisResult(null);
    if (!consentChecked) {
      setErrorMsg('Please confirm explicit voice consent before recording.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });

      const audioCtx = new AudioContext();
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const dataArr = new Uint8Array(analyser.frequencyBinCount);

      const updateMeter = () => {
        analyser.getByteTimeDomainData(dataArr);
        let sum = 0;
        for (let i = 0; i < dataArr.length; i++) {
          const v = (dataArr[i] - 128) / 128;
          sum += v * v;
        }
        setRmsLevel(Math.min(1, Math.sqrt(sum / dataArr.length) * 4));
        animRef.current = requestAnimationFrame(updateMeter);
      };
      updateMeter();

      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (animRef.current) cancelAnimationFrame(animRef.current);
        if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
          void audioCtxRef.current.close();
        }
        setRmsLevel(0);
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        setRecordedBlob(blob);
        if (recordedUrl) URL.revokeObjectURL(recordedUrl);
        setRecordedUrl(URL.createObjectURL(blob));
      };

      recorderRef.current = recorder;
      recorder.start();
      setRecording(true);
      const startedAt = Date.now();
      setElapsedMs(0);
      timerRef.current = window.setInterval(() => {
        setElapsedMs(Date.now() - startedAt);
      }, 100);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Microphone permission is required for voice enrollment.',
      );
    }
  }

  function stopRecording() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  }

  async function analyzeAndSave() {
    if (!recordedBlob || !consentChecked) return;
    setAnalyzing(true);
    setErrorMsg(null);
    try {
      const acoustic = await analyzeAudioBlobCharacteristics(recordedBlob);
      const arrayBuf = await recordedBlob.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const audioBase64 = btoa(bin);

      const res = await authFetch('/api/voice-profile/analyze', {
        method: 'POST',
        body: JSON.stringify({
          audioBase64,
          mimeType: recordedBlob.type || 'audio/webm',
          detectedPitchHz: acoustic.pitchHz,
          vocalTimbre: acoustic.timbre,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.error || 'Failed to analyze voice sample.');
      }

      const { createVoiceProfileDoc } = await import('../lib/firebase.ts');
      const profileId = `vp_${Date.now()}`;
      await createVoiceProfileDoc(uid, profileId, {
        label: label.trim() || 'Primary Voice',
        consentGranted: true,
        consentText: CONSENT_STATEMENT,
        sampleDurationMs: acoustic.durationMs,
        detectedPitchHz: acoustic.pitchHz,
        vocalTimbre: acoustic.timbre,
        matchedVoiceId: json.matchedVoiceId,
        matchedVoiceName: json.matchedVoiceName,
        replicationTier: 'gemini_mirror_and_preset_fallback',
        status: 'active',
      });

      setAnalysisResult({
        transcript: json.transcript || '(Speech verified)',
        pitchHz: acoustic.pitchHz,
        timbre: acoustic.timbre,
        durationMs: acoustic.durationMs,
        matchedVoiceId: json.matchedVoiceId,
        matchedVoiceName: json.matchedVoiceName,
        note: json.voiceMirroringNote,
      });

      await onProfileCreated(profileId, json.matchedVoiceId);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Enrollment failed.');
    } finally {
      setAnalyzing(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Record Your Voice
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Read one short sentence in {lang.name} so translations can match your natural voice tone.
        </p>
      </div>

      <div className="bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 backdrop-blur-md rounded-3xl p-6 space-y-5">
        <div>
          <label htmlFor="vp-label" className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
            Profile Label
          </label>
          <input
            id="vp-label"
            type="text"
            value={label}
            maxLength={80}
            onChange={(e) => setLabel(e.target.value)}
            className="w-full max-w-md min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>

        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2">
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Read this sample phrase aloud ({lang.name} · {lang.nativeName}):
          </p>
          <p className="text-base font-medium text-slate-900 dark:text-white leading-relaxed">
            “{lang.sampleEnrollmentPhrase}”
          </p>
        </div>

        <label className="flex items-start gap-3 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={consentChecked}
            onChange={(e) => setConsentChecked(e.target.checked)}
            className="mt-1 w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
          />
          <span className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {CONSENT_STATEMENT}
          </span>
        </label>

        {/* Live RMS Meter */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>{recording ? 'Recording live microphone...' : recordedBlob ? 'Sample ready for analysis' : 'Microphone idle'}</span>
            <span className="font-mono tabular-nums">{(elapsedMs / 1000).toFixed(1)}s</span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-blue-600 transition-transform duration-75 origin-left"
              style={{ transform: `scaleX(${recording ? Math.max(0.05, rmsLevel) : recordedBlob ? 1 : 0})` }}
            />
          </div>
        </div>

        {errorMsg && (
          <div role="alert" className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
            {errorMsg}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          {!recording ? (
            <button
              type="button"
              onClick={startRecording}
              className="min-h-[44px] px-5 py-2.5 rounded-full tb-cobalt-btn text-white text-sm font-medium inline-flex items-center gap-2 transition-opacity hover:opacity-95 whitespace-nowrap"
            >
              <Mic className="w-4 h-4" />
              <span>{recordedBlob ? 'Re-record Sample' : 'Record Voice Sample'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={stopRecording}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <Square className="w-4 h-4" />
              <span>Stop Recording</span>
            </button>
          )}

          {recordedUrl && !recording && (
            <audio controls src={recordedUrl} className="h-10 w-full sm:max-w-xs" />
          )}

          {recordedBlob && !recording && (
            <button
              type="button"
              disabled={analyzing}
              onClick={analyzeAndSave}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 text-sm font-medium transition-opacity whitespace-nowrap"
            >
              {analyzing ? 'Analyzing & Creating Profile...' : 'Verify & Save Voice Profile'}
            </button>
          )}
        </div>
      </div>

      {analysisResult && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="w-5 h-5" />
            <h2 className="text-base font-semibold">Authorized Voice Profile Saved</h2>
          </div>
          <div className="grid sm:grid-cols-3 gap-4 text-sm">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Your Voice Pitch & Tone</p>
              <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                {analysisResult.pitchHz} Hz · {analysisResult.timbre}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Studio Backup Voice</p>
              <p className="font-semibold text-slate-900 dark:text-white mt-0.5">
                {analysisResult.matchedVoiceName}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Sample Length</p>
              <p className="font-mono font-semibold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                {(analysisResult.durationMs / 1000).toFixed(1)}s
              </p>
            </div>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            What we heard: “{analysisResult.transcript}”
          </p>
          <p className="text-xs text-emerald-700 dark:text-emerald-400">
            Your natural voice signature is saved. Live calls mirror your own OG voice automatically.
          </p>
          <button
            type="button"
            onClick={onNavigateProfiles}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-medium whitespace-nowrap"
          >
            Test & Manage My Voice
          </button>
        </div>
      )}
    </div>
  );
}

interface VoiceProfileManagementScreenProps {
  uid: string;
  nativeLanguage: string;
  targetLanguage: string;
  profiles: VoiceProfile[];
  voiceMode: VoiceMode;
  matchedPresetVoice: string;
  voicesCatalog: GeminiVoiceOption[];
  capabilities: CapabilitiesInfo | null;
  wsRef: React.RefObject<WebSocket | null>;
  wsConnected: boolean;
  onUpdateVoicePreference: (mode: VoiceMode, presetVoice: string) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onToggleStatus: (profileId: string, nextStatus: 'active' | 'revoked') => Promise<void>;
  onGoEnroll: () => void;
}

export function VoiceProfileManagementScreen({
  nativeLanguage,
  targetLanguage,
  profiles,
  voiceMode,
  matchedPresetVoice,
  voicesCatalog,
  wsRef,
  wsConnected,
  onUpdateVoicePreference,
  onDeleteProfile,
  onToggleStatus,
  onGoEnroll,
}: VoiceProfileManagementScreenProps) {
  const [previewingVoice, setPreviewingVoice] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Live OG Voice Mirror Test state
  const [testingMirror, setTestingMirror] = useState(false);
  const [testTargetLang, setTestTargetLang] = useState(() =>
    targetLanguage && targetLanguage !== 'auto'
      ? targetLanguage
      : nativeLanguage === 'en'
        ? 'ta'
        : 'en',
  );
  const [testStatus, setTestStatus] = useState('Speak in your language to hear how your OG voice sounds translated');
  const [testPitchHz, setTestPitchHz] = useState<number | null>(null);
  const [testMicRms, setTestMicRms] = useState(0);
  const [testInputText, setTestInputText] = useState('');
  const [testOutputText, setTestOutputText] = useState('');
  const [testError, setTestError] = useState<string | null>(null);
  const [testAudioBlocked, setTestAudioBlocked] = useState(false);

  const testMicRef = useRef<MicCaptureController | null>(null);
  const testPlaybackRef = useRef<PcmPlaybackScheduler>(new PcmPlaybackScheduler());

  const activeProfile = profiles.find((vp) => vp.status === 'active') || profiles[0] || null;

  useEffect(() => {
    testPlaybackRef.current.setBlockedListener(setTestAudioBlocked);
    return () => {
      testPlaybackRef.current.setBlockedListener(null);
      testMicRef.current?.stop();
      testMicRef.current = null;
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'translate:stop', channelKey: 'voice_mirror_test' }));
      }
      testPlaybackRef.current.dispose();
    };
  }, [wsRef]);

  useEffect(() => {
    if (!testingMirror) return;
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setTestError('Real-time connection is offline. Please wait a second and try again.');
      setTestingMirror(false);
      return;
    }

    let cancelled = false;

    const onMessage = (event: MessageEvent) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(event.data) as Record<string, unknown>;
      } catch {
        return;
      }
      if (msg.channelKey !== 'voice_mirror_test') return;
      const type = String(msg.type || '');
      if (type === 'translate:ready') {
        setTestStatus('Listening now — say one sentence naturally');
      } else if (type === 'translate:subtitle') {
        if (msg.kind === 'input') setTestInputText(String(msg.text || ''));
        if (msg.kind === 'output') setTestOutputText(String(msg.text || ''));
      } else if (type === 'translate:turn_complete') {
        const orig = String(msg.originalText || '').trim();
        const trans = String(msg.translatedText || '').trim();
        if (orig) setTestInputText(orig);
        if (trans) setTestOutputText(trans);
      } else if (type === 'translate:audio_out') {
        const audio = String(msg.audio || '');
        if (audio) {
          testPlaybackRef.current.enqueueBase64Pcm(audio, undefined, 'user');
        }
      } else if (type === 'translate:error') {
        setTestError(String(msg.error || 'Voice mirror test encountered an error.'));
      } else if (type === 'translate:closed') {
        setTestStatus('Voice test ended.');
      }
    };

    ws.addEventListener('message', onMessage);

    const startTest = async () => {
      try {
        setTestError(null);
        setTestInputText('');
        setTestOutputText('');
        setTestStatus('Starting live OG voice mirror...');
        await testPlaybackRef.current.ensureContext();
        ws.send(
          JSON.stringify({
            type: 'translate:start',
            channelKey: 'voice_mirror_test',
            mode: 'translate',
            sourceLang: nativeLanguage,
            targetLang: testTargetLang,
            voiceMode,
            presetVoiceName: matchedPresetVoice,
          }),
        );
        const mic = await startMicPcmCapture({
          echoCancellation: true,
          noiseSuppression: true,
          shouldSuppressInput: () => testPlaybackRef.current.isPlaying(),
          onAudioChunk: (base64Pcm16k, rms, active, pitchHz) => {
            if (cancelled) return;
            setTestMicRms(Math.min(1, rms * 8));
            if (active && pitchHz) setTestPitchHz(pitchHz);
            if (base64Pcm16k && ws.readyState === WebSocket.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'translate:audio',
                  channelKey: 'voice_mirror_test',
                  audio: base64Pcm16k,
                }),
              );
            }
          },
        });
        if (cancelled) {
          mic.stop();
          return;
        }
        testMicRef.current = mic;
      } catch (err) {
        setTestError(err instanceof Error ? err.message : 'Microphone permission is needed to test your voice.');
        setTestingMirror(false);
      }
    };

    void startTest();

    return () => {
      cancelled = true;
      ws.removeEventListener('message', onMessage);
      testMicRef.current?.stop();
      testMicRef.current = null;
      testPlaybackRef.current.clearQueue();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'translate:stop', channelKey: 'voice_mirror_test' }));
      }
      setTestMicRms(0);
    };
  }, [testingMirror, wsRef, nativeLanguage, testTargetLang, voiceMode, matchedPresetVoice]);

  async function playVoicePreview(voiceId: string) {
    setPreviewingVoice(voiceId);
    setPreviewError(null);
    try {
      const res = await authFetch('/api/tts/preview', {
        method: 'POST',
        body: JSON.stringify({
          text: 'Hello! This is how your TalkBridge studio backup voice sounds during calls.',
          voiceName: voiceId,
          languageCode: 'en-US',
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Preview unavailable');
      const audio = new Audio(`data:${json.mimeType || 'audio/wav'};base64,${json.audioBase64}`);
      await audio.play();
    } catch (err) {
      setPreviewError(err instanceof Error ? err.message : 'Unable to play voice preview');
    } finally {
      setPreviewingVoice(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            My Voice & OG Mirror
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Keep your natural OG voice when translating — and keep the receiver’s natural voice too.
          </p>
        </div>
        <button
          type="button"
          onClick={onGoEnroll}
          className="min-h-[44px] px-5 py-2 rounded-full tb-cobalt-btn text-white text-sm font-medium whitespace-nowrap shrink-0"
        >
          + Record 5s Voice Sample
        </button>
      </div>

      {/* Interactive Live OG Voice Mirror Test */}
      <div className="p-5 sm:p-6 rounded-3xl tb-glass-card text-white space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold">Test My OG Voice Live</h2>
            <p className="text-xs text-slate-300 mt-0.5">
              Speak {getLanguageByCode(nativeLanguage).name} and hear it translated live in your own natural voice tone.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <select
              value={testTargetLang}
              disabled={testingMirror}
              onChange={(e) => setTestTargetLang(e.target.value)}
              aria-label="Test output language"
              className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white"
            >
              {SUPPORTED_LANGUAGES.filter((l) => l.code !== nativeLanguage && l.code !== 'auto').map((lang) => (
                <option key={lang.code} value={lang.code}>
                  Hear in {lang.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!wsConnected}
              onClick={() => {
                if (!testingMirror) {
                  void testPlaybackRef.current.ensureContext();
                }
                setTestingMirror((t) => !t);
              }}
              className={`min-h-[44px] px-5 py-2 rounded-full text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap transition-all ${
                testingMirror
                  ? 'bg-red-500 hover:bg-red-600 text-white'
                  : 'tb-cobalt-btn text-white disabled:opacity-50'
              }`}
            >
              {testingMirror ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              <span>{testingMirror ? 'Stop Test' : 'Start Live Voice Test'}</span>
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>{testStatus}</span>
            <span className="font-mono tabular-nums">
              {testPitchHz
                ? `Detected Pitch: ${testPitchHz} Hz`
                : activeProfile
                  ? `Saved Signature: ${activeProfile.detectedPitchHz} Hz`
                  : 'Ready'}
            </span>
          </div>
          <div className="h-2 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-emerald-500 transition-transform duration-75 origin-left"
              style={{ transform: `scaleX(${testingMirror ? Math.max(0.04, testMicRms) : 0})` }}
            />
          </div>
        </div>

        {testAudioBlocked && testingMirror && (
          <button
            type="button"
            onClick={() => void testPlaybackRef.current.ensureContext()}
            className="w-full min-h-[40px] px-3 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <Volume2 className="w-4 h-4 shrink-0" />
            <span>Tap to Enable Audio Playback</span>
          </button>
        )}

        {testError && (
          <p className="text-xs text-red-300">{testError}</p>
        )}

        {(testInputText || testOutputText) && (
          <div className="p-3.5 rounded-xl bg-slate-800/80 border border-slate-700 space-y-1">
            {testInputText && <p className="text-xs text-slate-300">You said: “{testInputText}”</p>}
            {testOutputText && (
              <p className="text-sm font-medium text-emerald-300">
                Translated in your OG voice: “{testOutputText}”
              </p>
            )}
          </div>
        )}
      </div>

      {/* Simple Voice Style Choice */}
      <div className="p-5 rounded-3xl bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 space-y-3">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Voice Style During Calls
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              With “My Natural Voice (Mirror)” enabled, your translations match your real voice and the caller’s translations match their real voice. Switch to a Studio Backup Voice anytime if you prefer a consistent announcer sound.
            </p>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 dark:border-blue-400/15 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => onUpdateVoicePreference('mirror', matchedPresetVoice)}
            className={`min-h-[44px] px-4 py-2 rounded-full border text-xs font-medium transition-colors whitespace-nowrap ${
              voiceMode === 'mirror'
                ? 'border-sky-400 bg-sky-500/15 text-blue-700 dark:text-sky-200'
                : 'border-slate-200 dark:border-blue-400/20 text-slate-700 dark:text-slate-300'
            }`}
          >
            My Natural Voice (Mirror — Recommended)
          </button>
          <button
            type="button"
            onClick={() => onUpdateVoicePreference('preset_fallback', matchedPresetVoice)}
            className={`min-h-[44px] px-4 py-2 rounded-full border text-xs font-medium transition-colors whitespace-nowrap ${
              voiceMode === 'preset_fallback'
                ? 'border-sky-400 bg-sky-500/15 text-blue-700 dark:text-sky-200'
                : 'border-slate-200 dark:border-blue-400/20 text-slate-700 dark:text-slate-300'
            }`}
          >
            Studio Backup Voice ({matchedPresetVoice})
          </button>
        </div>
      </div>

      {/* Saved Voice Samples */}
      <div className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
          My Saved Voice Signature
        </h2>
        {profiles.length === 0 ? (
          <div className="p-8 rounded-3xl bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 text-center space-y-3">
            <Volume2 className="w-8 h-8 text-sky-400 mx-auto" />
            <p className="text-sm text-slate-600 dark:text-slate-300">
              No voice sample recorded yet. Record a 5-second phrase so TalkBridge knows your natural pitch and tone.
            </p>
            <button
              type="button"
              onClick={onGoEnroll}
              className="min-h-[44px] px-5 py-2 rounded-full tb-cobalt-btn text-white text-sm font-medium whitespace-nowrap"
            >
              Record 5s Voice Sample
            </button>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 gap-4">
            {profiles.map((vp) => (
              <div
                key={vp.id}
                className="p-5 rounded-3xl bg-white dark:bg-[#091834]/75 border border-slate-200 dark:border-blue-400/20 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 dark:text-white">{vp.label}</h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      <span className="font-mono tabular-nums">{vp.detectedPitchHz} Hz</span>
                      <span aria-hidden="true"> · </span>
                      <span>{vp.vocalTimbre}</span>
                      <span aria-hidden="true"> · </span>
                      <span>{vp.status === 'active' ? 'OG Mirror Active' : 'Paused'}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => playVoicePreview(vp.matchedVoiceId)}
                    disabled={previewingVoice === vp.matchedVoiceId}
                    className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{previewingVoice === vp.matchedVoiceId ? 'Playing...' : `Hear Backup (${vp.matchedVoiceName})`}</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={() => onToggleStatus(vp.id, vp.status === 'active' ? 'revoked' : 'active')}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                  >
                    {vp.status === 'active' ? 'Pause Voice Profile' : 'Activate Voice Profile'}
                  </button>

                  {confirmDeleteId === vp.id ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteProfile(vp.id);
                          setConfirmDeleteId(null);
                        }}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-red-600 text-white text-xs font-medium whitespace-nowrap"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs text-slate-500 whitespace-nowrap"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(vp.id)}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Studio Backup Voices */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900 dark:text-white">
            Studio Backup Voices
          </h2>
          {previewError && <span className="text-xs text-red-600">{previewError}</span>}
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {voicesCatalog.slice(0, 9).map((v) => {
            const selected = matchedPresetVoice === v.id;
            return (
              <div
                key={v.id}
                className={`p-4 rounded-2xl border flex flex-col justify-between gap-3 ${
                  selected
                    ? 'border-sky-400 bg-sky-500/15'
                    : 'border-slate-200 dark:border-blue-400/20 bg-white dark:bg-[#091834]/75'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">{v.displayName}</span>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {v.gender} · {v.pitch}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                    {v.description || `${v.languageCode} clear studio voice`}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onUpdateVoicePreference('preset_fallback', v.id)}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-xs font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    {selected ? 'Selected Backup' : 'Use Backup'}
                  </button>
                  <button
                    type="button"
                    onClick={() => playVoicePreview(v.id)}
                    disabled={previewingVoice === v.id}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-950/30 whitespace-nowrap"
                  >
                    {previewingVoice === v.id ? 'Playing...' : 'Preview'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
