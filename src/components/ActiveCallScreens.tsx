import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Check,
  Copy,
  Headphones,
  Languages,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneOff,
  RefreshCw,
  Send,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AcousticOrb } from './AcousticOrb.tsx';
import { Avatar } from './Avatar.tsx';
import {
  PcmPlaybackScheduler,
  listAudioDevices,
  startMicPcmCapture,
  type MicCaptureController,
} from '../lib/audioEngine.ts';
import { authFetch } from '../lib/firebase.ts';
import { getLanguageByCode, getLanguageFlag } from '../shared/languages.ts';
import type {
  ActiveCallSession,
  IncomingCallInvite,
  LiveSubtitleEntry,
  PrivateSettings,
  UserProfile,
  VoiceProfile,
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
    <div className="fixed inset-0 h-[100dvh] z-50 tb-app-bg text-white flex flex-col items-center justify-between px-4 sm:px-6 py-10 pb-safe overflow-hidden">
      <div className="text-center space-y-2">
        <p className="text-xs font-medium tracking-wide text-sky-300">
          {invite.isSimCall
            ? invite.simSource === 'carrier_pstn'
              ? 'Incoming Carrier Mobile Call'
              : 'Incoming Android SIM Call'
            : `Incoming ${invite.callType === 'video' ? 'Translated Video Call' : 'Translated Voice Call'}`}
        </p>
        <p className="text-xs text-slate-300">
          {getLanguageFlag(invite.fromNativeLanguage)} {getLanguageByCode(invite.fromNativeLanguage).name}
          <span aria-hidden="true"> → </span>
          {getLanguageFlag(userLanguage)} {getLanguageByCode(userLanguage).name}
        </p>
      </div>

      <div className="flex flex-col items-center text-center space-y-5">
        <div className="relative flex flex-col items-center gap-4">
          <AcousticOrb size="md" active ariaLabel="Incoming call orb" />
          <Avatar src={invite.fromAvatar} name={invite.fromName} size="lg" />
        </div>
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-white">{invite.fromName}</h1>
          <p className="text-sm text-slate-300">
            {invite.fromNativeLanguage === 'auto'
              ? 'Auto-Detecting Caller Language (Hindi, English, etc.)'
              : `Speaking ${getLanguageByCode(invite.fromNativeLanguage).name} (${getLanguageByCode(invite.fromNativeLanguage).nativeName})`}
          </p>
          {invite.isSimCall && invite.simSource === 'android_native' && (
            <p className="text-xs text-sky-300 max-w-xs mx-auto leading-relaxed">
              Answer on your phone, turn on Speaker, and tap Translate below to start live translation.
            </p>
          )}
        </div>
      </div>

      <div className="w-full max-w-xs flex items-center justify-center gap-4">
        <button
          type="button"
          onClick={onDecline}
          className="flex-1 min-h-[52px] px-5 py-3 rounded-full bg-red-500/90 hover:bg-red-500 text-white flex items-center justify-center gap-2 text-sm font-medium transition-colors"
        >
          <PhoneOff className="w-4 h-4" />
          <span>Dismiss</span>
        </button>
        <button
          type="button"
          onClick={onAccept}
          className="flex-1 min-h-[52px] px-5 py-3 rounded-full tb-cobalt-btn text-white flex items-center justify-center gap-2 text-sm font-medium transition-opacity hover:opacity-95"
        >
          <Phone className="w-4 h-4" />
          <span>{invite.isSimCall ? 'Translate' : 'Accept'}</span>
        </button>
      </div>
    </div>
  );
}

interface ActiveCallScreenProps {
  session: ActiveCallSession;
  userProfile: UserProfile;
  activeVoiceProfile?: VoiceProfile | null;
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
  activeVoiceProfile,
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
  const [livePitchHz, setLivePitchHz] = useState<number | null>(null);
  const [detectedVoiceOwner, setDetectedVoiceOwner] = useState<'user_og' | 'receiver_og' | null>(null);
  const [activeOutputRole, setActiveOutputRole] = useState<'user' | 'receiver' | null>(null);
  const [detectedPartnerLang, setDetectedPartnerLang] = useState<string | null>(
    session.peerLanguage && session.peerLanguage !== 'auto' ? session.peerLanguage : null,
  );
  const [ogMirrorActive, setOgMirrorActive] = useState(userProfile.voiceMode === 'mirror');
  const [latestLatencyMs, setLatestLatencyMs] = useState<number | null>(null);
  const [connectionQuality, setConnectionQuality] = useState<'Connecting' | 'Good' | 'Fair' | 'Reconnecting'>('Connecting');
  const [subtitles, setSubtitles] = useState<LiveSubtitleEntry[]>([]);
  const [interimInput, setInterimInput] = useState('');
  const [interimOutput, setInterimOutput] = useState('');
  const [interimSpeakerRole, setInterimSpeakerRole] = useState<'user' | 'receiver'>('user');
  const [engineStatus, setEngineStatus] = useState('Connecting voice translator...');
  const [audioBlocked, setAudioBlocked] = useState(false);
  const [audioOutputs, setAudioOutputs] = useState<MediaDeviceInfo[]>([]);
  const [selectedOutputId, setSelectedOutputId] = useState('');

  // Composer & Message Actions
  const [composerText, setComposerText] = useState('');
  const [sendingText, setSendingText] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);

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
    listAudioDevices()
      .then(({ outputs }) => {
        setAudioOutputs(outputs);
      })
      .catch(() => {});
  }, []);

  // Decay output speaker meter smoothly & track browser autoplay lock state
  useEffect(() => {
    playbackRef.current.setBlockedListener(setAudioBlocked);
    const meterTimer = window.setInterval(() => {
      if (!playbackRef.current.isPlaying()) {
        setOutRms((prev) => (prev > 0.01 ? prev * 0.6 : 0));
      }
    }, 120);
    return () => {
      playbackRef.current.setBlockedListener(null);
      window.clearInterval(meterTimer);
    };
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
      if (type.startsWith('translate:') && typeof msg.channelKey === 'string' && msg.channelKey !== 'call_main') {
        return;
      }

      if (type === 'translate:ready') {
        const ogMirroring = Boolean(msg.ogVoiceMirroring);
        setOgMirrorActive(ogMirroring || userProfile.voiceMode === 'mirror');
        setEngineStatus(
          effectiveEngineMode === 'companion'
            ? ogMirroring
              ? 'OG Voices Active · listening to both sides'
              : 'Listening to both languages live'
            : ogMirroring
              ? 'OG Voice Ready · speak naturally'
              : 'Ready — start speaking',
        );
        if (isSingleDeviceMode) setConnectionQuality('Good');
      } else if (type === 'translate:partner_lang_detected') {
        const detected = String(msg.languageCode || '').trim();
        if (detected) {
          setDetectedPartnerLang(detected);
          setEngineStatus(`Auto-detected ${getLanguageByCode(detected).name} — translating both OG voices`);
        }
      } else if (type === 'translate:error') {
        setInterimInput('');
        setInterimOutput('');
        setEngineStatus(String(msg.error || 'Translation error'));
      } else if (type === 'translate:closed') {
        setInterimInput('');
        setInterimOutput('');
        setEngineStatus('Voice channel paused');
      } else if (type === 'translate:subtitle') {
        const kind = String(msg.kind || '');
        const text = String(msg.text || '');
        const latency = Number(msg.latencyMs || 0);
        const role: 'user' | 'receiver' = msg.speakerRole === 'receiver' ? 'receiver' : 'user';
        setInterimSpeakerRole(role);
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
        const role: 'user' | 'receiver' = msg.speakerRole === 'receiver' ? 'receiver' : 'user';
        const speakerName =
          role === 'receiver'
            ? `${session.peerName === 'Phone / Live Call' ? 'Receiver' : session.peerName} (OG Voice)`
            : 'You (OG Voice)';
        const sourceLang = String(msg.sourceLang || activeSourceLang);
        const targetLang = String(msg.targetLang || activeTargetLang);
        setInterimInput('');
        setInterimOutput('');
        if (originalText || translatedText) {
          const entry: LiveSubtitleEntry = {
            id: `sub_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            speakerName,
            isLocal: role === 'user',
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
        const role: 'user' | 'receiver' = msg.speakerRole === 'receiver' ? 'receiver' : 'user';
        if (latency > 0) setLatestLatencyMs(latency);
        if (audio && translationEnabledRef.current) {
          setActiveOutputRole(role);
          playbackRef.current.enqueueBase64Pcm(
            audio,
            (rms) => {
              setOutRms(Math.min(1, rms * 6));
            },
            role,
          );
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
          onAudioChunk: (base64Pcm16k, rms, active, pitchHz) => {
            if (cancelled) return;
            setMicRms(Math.min(1, rms * 8));
            setSpeechActive(active);
            if (active && pitchHz) {
              setLivePitchHz(pitchHz);
              if (activeVoiceProfile?.detectedPitchHz) {
                const enrolledHz = activeVoiceProfile.detectedPitchHz;
                const diff = Math.abs(pitchHz - enrolledHz);
                const tolerance = Math.max(36, enrolledHz * 0.28);
                setDetectedVoiceOwner(diff <= tolerance ? 'user_og' : 'receiver_og');
              } else {
                setDetectedVoiceOwner('user_og');
              }
            } else if (!active) {
              setDetectedVoiceOwner(null);
            }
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
      playbackRef.current.clearQueue();
      setInterimInput('');
      setInterimOutput('');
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
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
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
    void playbackRef.current.ensureContext(selectedOutputId || undefined);
    const next = !muted;
    setMuted(next);
    micControllerRef.current?.setMuted(next);
  }

  function toggleTranslation() {
    void playbackRef.current.ensureContext(selectedOutputId || undefined);
    const next = !translationEnabled;
    setTranslationEnabled(next);
    if (!next) {
      playbackRef.current.clearQueue();
      setInterimInput('');
      setInterimOutput('');
    }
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

  async function speakText(entryId: string, text: string, langCode: string) {
    if (!text.trim()) return;
    setSpeakingId(entryId);
    const cleanLang = langCode === 'auto' ? 'en' : langCode;

    const speakWithBrowserFallback = () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = getLanguageByCode(cleanLang).bcp47 || cleanLang;
        utter.onend = () => setSpeakingId((cur) => (cur === entryId ? null : cur));
        utter.onerror = () => setSpeakingId((cur) => (cur === entryId ? null : cur));
        window.speechSynthesis.speak(utter);
      } else {
        setSpeakingId(null);
      }
    };

    try {
      const res = await authFetch('/api/tts/preview', {
        method: 'POST',
        body: JSON.stringify({
          text: text.slice(0, 380),
          voiceName: userProfile.matchedPresetVoice || 'Zephyr',
          languageCode: getLanguageByCode(cleanLang).bcp47 || cleanLang,
        }),
      });
      if (!res.ok) {
        speakWithBrowserFallback();
        return;
      }
      const json = await res.json();
      if (!json.audioBase64) {
        speakWithBrowserFallback();
        return;
      }
      const audio = new Audio(`data:${json.mimeType || 'audio/wav'};base64,${json.audioBase64}`);
      audio.onended = () => setSpeakingId((cur) => (cur === entryId ? null : cur));
      audio.onerror = () => speakWithBrowserFallback();
      await audio.play();
    } catch {
      speakWithBrowserFallback();
    }
  }

  function handleCopyEntry(id: string, text: string) {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 2000);
  }

  async function handleSendTypedMessage(e: React.FormEvent) {
    e.preventDefault();
    const raw = composerText.trim();
    if (!raw || sendingText) return;
    setSendingText(true);
    const resolvedTarget =
      activeTargetLang === 'auto'
        ? detectedPartnerLang || (activeSourceLang === 'en' ? 'hi' : 'en')
        : activeTargetLang;

    try {
      const startedAt = Date.now();
      const res = await authFetch('/api/translate-text', {
        method: 'POST',
        body: JSON.stringify({
          text: raw,
          sourceLang: activeSourceLang,
          targetLang: resolvedTarget,
        }),
      });
      const json = await res.json();
      const translatedText = res.ok && json.translatedText ? String(json.translatedText) : raw;
      const latency = Math.max(120, Date.now() - startedAt);
      const entryId = `msg_${Date.now()}`;
      const entry: LiveSubtitleEntry = {
        id: entryId,
        speakerName: 'You',
        isLocal: true,
        sourceLang: activeSourceLang,
        targetLang: resolvedTarget,
        originalText: raw,
        translatedText,
        latencyMs: latency,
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
      setComposerText('');
      if (!speakerMuted && translationEnabled) {
        void speakText(entryId, translatedText, resolvedTarget);
      }
    } finally {
      setSendingText(false);
    }
  }

  const mins = String(Math.floor(durationSec / 60)).padStart(2, '0');
  const secs = String(durationSec % 60).padStart(2, '0');
  const partnerDisplayCode = detectedPartnerLang || session.peerLanguage;
  const partnerLangLabel =
    partnerDisplayCode === 'auto'
      ? 'Auto-Detect'
      : `${getLanguageByCode(partnerDisplayCode).name}${detectedPartnerLang && session.peerLanguage === 'auto' ? ' (Auto)' : ''}`;

  return (
    <div className="fixed inset-0 h-[100dvh] z-50 tb-app-bg text-white flex flex-col overflow-hidden">
      {/* Compact Header — matches Screen 3 "Voice & Chat" */}
      <header className="h-12 sm:h-14 px-3 sm:px-5 border-b border-blue-400/15 bg-[#040d21]/75 backdrop-blur-md flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={finalizeAndExit}
          aria-label="Back and end call"
          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full hover:bg-blue-400/10 text-slate-200 transition-colors"
        >
          <ArrowLeft className="w-5 h-5" />
        </button>

        <h1 className="font-display text-base sm:text-lg font-semibold text-white whitespace-nowrap">
          Voice &amp; Chat
        </h1>

        <div className="flex items-center gap-1.5 text-[11px] sm:text-xs text-slate-300 shrink-0 font-mono tabular-nums">
          <span>{latestLatencyMs !== null ? `${latestLatencyMs}ms` : wsConnected ? connectionQuality : 'Offline'}</span>
        </div>
      </header>

      {/* Main Stage */}
      <main className="flex-1 min-h-0 max-w-4xl w-full mx-auto px-3 sm:px-5 py-3 flex flex-col gap-3 overflow-hidden">
        {audioBlocked && !speakerMuted && (
          <button
            type="button"
            onClick={() => void playbackRef.current.ensureContext(selectedOutputId || undefined)}
            className="w-full min-h-[42px] px-4 py-2 rounded-2xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-xs font-semibold flex items-center justify-center gap-2 transition-colors shrink-0"
          >
            <Volume2 className="w-4 h-4 shrink-0" />
            <span>Tap to Enable Translated Voice Audio</span>
          </button>
        )}

        {/* Top Frosted Call Operations Card — matches Screen 3 top card */}
        <section className="tb-glass-card rounded-3xl p-3.5 sm:p-4 space-y-2.5 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Avatar src={session.peerAvatar} name={session.peerName} size="sm" />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-medium text-blue-100 truncate">
                  {session.peerName}
                </p>
                <p className="text-[11px] text-slate-400 truncate">
                  {ogMirrorActive ? 'OG Voices Active' : 'Studio Voice'}
                  <span aria-hidden="true"> · </span>
                  <span>{muted ? 'Mic muted' : speechActive ? (livePitchHz ? `${livePitchHz} Hz` : 'Speaking') : 'Listening'}</span>
                </p>
              </div>
            </div>

            {cleanTelHref && (
              <a
                href={cleanTelHref}
                className="min-h-[36px] px-3 py-1.5 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-200 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Dial</span>
              </a>
            )}
          </div>

          {/* Language Pair Row */}
          <div className="flex items-center justify-center gap-3 py-1 text-sm sm:text-base font-medium text-white">
            <span className="inline-flex items-center gap-1.5 truncate">
              <span aria-hidden="true">{getLanguageFlag(session.userLanguage)}</span>
              <span>{getLanguageByCode(session.userLanguage).name}</span>
            </span>
            <ArrowLeftRight className="w-4 h-4 text-sky-400 shrink-0" />
            <span className="inline-flex items-center gap-1.5 truncate">
              <span aria-hidden="true">{getLanguageFlag(partnerDisplayCode)}</span>
              <span>{partnerLangLabel}</span>
            </span>
          </div>

          {/* Controls + Timer + Red End Button */}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full border flex items-center justify-center transition-colors ${
                  muted
                    ? 'bg-red-500/25 border-red-400/60 text-red-300'
                    : 'bg-[#0c2146] border-blue-400/25 text-slate-200 hover:text-white'
                }`}
              >
                {muted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={() => {
                  void playbackRef.current.ensureContext(selectedOutputId || undefined);
                  setSpeakerMuted((s) => !s);
                }}
                aria-label={speakerMuted ? 'Unmute speaker' : 'Mute speaker'}
                className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full border flex items-center justify-center transition-colors ${
                  speakerMuted
                    ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                    : 'bg-[#0c2146] border-blue-400/25 text-slate-200 hover:text-white'
                }`}
              >
                {speakerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>

              <button
                type="button"
                onClick={toggleTranslation}
                aria-label={translationEnabled ? 'Pause live translation' : 'Resume live translation'}
                title={translationEnabled ? 'Translation Active' : 'Translation Paused'}
                className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full border flex items-center justify-center transition-colors ${
                  translationEnabled
                    ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
                    : 'bg-[#0c2146] border-blue-400/25 text-slate-400'
                }`}
              >
                <Languages className="w-4 h-4" />
              </button>

              {session.mode === 'webrtc' && (
                <button
                  type="button"
                  onClick={() => setVideoEnabled((v) => !v)}
                  aria-label="Toggle video"
                  className={`w-10 h-10 sm:w-11 sm:h-11 rounded-full border flex items-center justify-center transition-colors ${
                    videoEnabled
                      ? 'bg-blue-500/30 border-blue-400 text-white'
                      : 'bg-[#0c2146] border-blue-400/25 text-slate-300'
                  }`}
                >
                  {videoEnabled ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                </button>
              )}
            </div>

            <span className="font-mono tabular-nums text-sm sm:text-base font-medium text-slate-200">
              {mins}:{secs}
            </span>

            <button
              type="button"
              onClick={finalizeAndExit}
              aria-label="End call"
              className="w-11 h-11 rounded-full bg-red-500 hover:bg-red-600 text-white flex items-center justify-center shadow-lg shadow-red-500/30 transition-colors shrink-0"
            >
              <PhoneOff className="w-4 h-4" />
            </button>
          </div>

          {/* Subtle Dual Voice Level Strip + Optional Single-Device Turn Switch */}
          <div className="flex items-center gap-3 pt-1">
            <div className="flex-1 flex items-center gap-2 text-[10px] text-slate-400">
              <span className="shrink-0">Mic</span>
              <div className="flex-1 h-1 rounded-full bg-blue-950 overflow-hidden">
                <div
                  className="h-full bg-sky-400 transition-transform duration-75 origin-left"
                  style={{ transform: `scaleX(${muted ? 0 : Math.max(0.04, micRms)})` }}
                />
              </div>
            </div>
            <div className="flex-1 flex items-center gap-2 text-[10px] text-slate-400">
              <span className="shrink-0">
                {outRms > 0.08
                  ? activeOutputRole === 'receiver'
                    ? 'Partner OG'
                    : 'Your OG'
                  : 'Audio'}
              </span>
              <div className="flex-1 h-1 rounded-full bg-blue-950 overflow-hidden">
                <div
                  className="h-full bg-emerald-400 transition-transform duration-75 origin-left"
                  style={{ transform: `scaleX(${speakerMuted ? 0 : Math.max(0.04, outRms)})` }}
                />
              </div>
            </div>
          </div>

          {isSingleDeviceMode && (
            <div className="flex items-center gap-2 pt-0.5">
              {!autoCompanion && (
                <button
                  type="button"
                  onClick={() => setBridgeTurn((t) => (t === 'local' ? 'peer' : 'local'))}
                  className="flex-1 min-h-[36px] px-3 py-1.5 rounded-full tb-cobalt-btn text-white text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">
                    Turn: {getLanguageByCode(activeSourceLang).name} → {getLanguageByCode(activeTargetLang).name}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setAutoCompanion((a) => !a)}
                className={`min-h-[36px] px-3 py-1.5 rounded-full text-xs font-medium border transition-colors whitespace-nowrap ${
                  autoCompanion
                    ? 'flex-1 bg-sky-500/15 border-sky-400/40 text-sky-200'
                    : 'bg-[#0c2146] border-blue-400/20 text-slate-300'
                }`}
              >
                {autoCompanion ? 'Auto Both Voices Active (Tap for Turns)' : 'Switch to Auto Both Voices'}
              </button>
            </div>
          )}

          {videoEnabled && session.mode === 'webrtc' && (
            <div className="relative h-36 rounded-2xl overflow-hidden bg-[#040d21] border border-blue-400/20">
              <video ref={remoteVideoRef} autoPlay playsInline className="w-full h-full object-cover" />
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="w-20 h-20 rounded-xl object-cover border border-blue-400/40 absolute bottom-2 right-2 bg-[#091834]"
              />
            </div>
          )}
          <audio ref={remoteAudioRef} autoPlay className="hidden" />
        </section>

        {/* Conversation Feed — Right user bubbles, Left clean unboxed receiver text + Copy/Replay/Regenerate icons */}
        <section className="flex-1 min-h-0 overflow-y-auto px-1 py-1 space-y-4">
          {subtitles.length === 0 && !interimInput && !interimOutput && (
            <div className="h-full flex flex-col items-center justify-center text-center py-6 space-y-4">
              <AcousticOrb size="sm" active={speechActive || outRms > 0.08} audioLevel={Math.max(micRms, outRms)} />
              <div className="space-y-1 max-w-sm">
                <p className="text-sm font-medium text-white">
                  {autoCompanion
                    ? `Speak ${getLanguageByCode(session.userLanguage).name} — replies auto-match their language`
                    : `Start speaking in ${getLanguageByCode(activeSourceLang).name}`}
                </p>
                <p className="text-xs text-slate-400">{engineStatus}</p>
              </div>
            </div>
          )}

          {subtitles.map((item) =>
            item.isLocal ? (
              <div key={item.id} className="flex justify-end">
                <div className="max-w-[85%] sm:max-w-[75%] rounded-2xl rounded-tr-sm bg-[#102956]/90 border border-blue-400/25 px-4 py-3 space-y-1.5 shadow-sm">
                  <p className="text-sm text-white leading-relaxed">{item.originalText}</p>
                  {item.translatedText && item.translatedText !== item.originalText && (
                    <p className="text-xs text-sky-300 leading-relaxed">{item.translatedText}</p>
                  )}
                  <div className="flex items-center justify-between gap-3 pt-0.5 text-[10px] text-slate-400">
                    <span>
                      {getLanguageByCode(item.sourceLang).name} → {getLanguageByCode(item.targetLang).name}
                    </span>
                    <span className="font-mono tabular-nums">{item.latencyMs}ms</span>
                  </div>
                </div>
              </div>
            ) : (
              <div key={item.id} className="max-w-[92%] sm:max-w-[82%] space-y-1.5 px-1">
                {item.originalText && item.originalText !== '(spoken audio)' && (
                  <p className="text-xs text-slate-400 leading-relaxed">{item.originalText}</p>
                )}
                <p className="text-sm sm:text-base text-white leading-relaxed">{item.translatedText}</p>
                <div className="flex items-center gap-3 pt-1 text-slate-400">
                  <button
                    type="button"
                    onClick={() => handleCopyEntry(item.id, item.translatedText)}
                    aria-label="Copy translation"
                    className="p-1.5 rounded-lg hover:bg-blue-400/10 hover:text-white transition-colors"
                  >
                    {copiedId === item.id ? <Check className="w-4 h-4 text-sky-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void speakText(item.id, item.translatedText, item.targetLang)}
                    aria-label="Listen to translation"
                    className={`p-1.5 rounded-lg hover:bg-blue-400/10 transition-colors ${
                      speakingId === item.id ? 'text-sky-400' : 'hover:text-white'
                    }`}
                  >
                    <Volume2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void speakText(`${item.id}_orig`, item.originalText, item.sourceLang)}
                    aria-label="Replay original audio"
                    className="p-1.5 rounded-lg hover:bg-blue-400/10 hover:text-white transition-colors"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <span className="ml-auto text-[10px] font-mono tabular-nums text-slate-500">
                    {item.latencyMs}ms
                  </span>
                </div>
              </div>
            ),
          )}

          {(interimInput || interimOutput) && (
            <div className={`flex ${interimSpeakerRole === 'user' ? 'justify-end' : 'justify-start'}`}>
              <div className="max-w-[85%] rounded-2xl bg-[#0b1f44]/85 border border-blue-400/25 px-4 py-3 space-y-1">
                <p className="text-[11px] text-sky-300">
                  {interimSpeakerRole === 'receiver' ? 'Receiver (OG Voice)' : 'You (OG Voice)'} · Translating live...
                </p>
                {interimInput && <p className="text-xs text-slate-300">{interimInput}</p>}
                {interimOutput && <p className="text-sm font-medium text-white">{interimOutput}</p>}
              </div>
            </div>
          )}
          <div ref={subtitlesEndRef} />
        </section>

        {/* Optional Audio Output Selector (Bluetooth / Headset) */}
        {audioOutputs.length > 0 && (
          <div className="flex items-center justify-between gap-2 px-1 text-xs text-slate-400 shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <Headphones className="w-3.5 h-3.5" />
              <span>Speaker Output</span>
            </span>
            <select
              value={selectedOutputId}
              onChange={(e) => setSelectedOutputId(e.target.value)}
              className="min-h-[34px] max-w-[210px] px-2.5 rounded-full bg-[#091834] border border-blue-400/20 text-xs text-slate-200 truncate"
            >
              <option value="">System Default</option>
              {audioOutputs.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Audio Output ${d.deviceId.slice(0, 6)}`}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Bottom Message Composer Bar — matches Screen 3 */}
        <form onSubmit={handleSendTypedMessage} className="shrink-0 flex items-center gap-2.5 pb-safe pt-0.5">
          <input
            type="text"
            value={composerText}
            onChange={(e) => setComposerText(e.target.value)}
            placeholder="Type message..."
            aria-label="Type message to translate and speak"
            className="flex-1 min-w-0 min-h-[48px] px-4 rounded-full bg-[#091834]/90 border border-blue-400/25 text-sm text-white placeholder:text-slate-400 focus:outline-none focus:border-blue-400/60"
          />
          <button
            type="submit"
            disabled={!composerText.trim() || sendingText}
            aria-label="Send message"
            className="w-[48px] h-[48px] rounded-full tb-cobalt-btn text-white flex items-center justify-center shrink-0 disabled:opacity-50 transition-opacity"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </main>
    </div>
  );
}
