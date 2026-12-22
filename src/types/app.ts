export type AppScreen =
  | 'splash'
  | 'auth'
  | 'languages'
  | 'voice-enrollment'
  | 'dashboard'
  | 'contacts'
  | 'incoming-call'
  | 'active-call'
  | 'voice-profiles'
  | 'history'
  | 'subscription'
  | 'settings';

export type VoiceMode = 'mirror' | 'preset_fallback';

export interface UserProfile {
  uid: string;
  displayName: string;
  nativeLanguage: string;
  targetLanguage: string;
  voiceMode: VoiceMode;
  matchedPresetVoice: string;
  avatarUrl?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PrivateSettings {
  uid: string;
  email: string;
  planTier: 'starter' | 'pro' | 'enterprise';
  saveTranscriptsByDefault: boolean;
  recordCallsByDefault: boolean;
  noiseSuppression: boolean;
  echoCancellation: boolean;
  autoDetectSource: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface VoiceProfile {
  id: string;
  uid: string;
  label: string;
  consentGranted: boolean;
  consentText: string;
  sampleDurationMs: number;
  detectedPitchHz: number;
  vocalTimbre: 'warm' | 'bright' | 'deep' | 'balanced';
  matchedVoiceId: string;
  matchedVoiceName: string;
  replicationTier: 'gemini_mirror_and_preset_fallback';
  status: 'active' | 'revoked';
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Contact {
  id: string;
  uid: string;
  name: string;
  handle: string;
  phoneNumber?: string;
  nativeLanguage: string;
  preferredTargetLanguage: string;
  avatarUrl: string;
  isFavorite: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CallRecord {
  id: string;
  uid: string;
  peerName: string;
  peerLanguage: string;
  userLanguage: string;
  callType: 'voice' | 'video';
  direction: 'outgoing' | 'incoming' | 'bridge';
  durationSec: number;
  avgLatencyMs: number;
  translationEnabled: boolean;
  voiceModeUsed: string;
  turnCount: number;
  createdAt?: unknown;
}

export interface TranscriptSegment {
  id: string;
  uid: string;
  callId: string;
  speakerLabel: string;
  sourceLang: string;
  targetLang: string;
  originalText: string;
  translatedText: string;
  latencyMs: number;
  createdAt?: unknown;
}

export interface OnlinePeer {
  clientId: string;
  uid: string;
  displayName: string;
  nativeLanguage: string;
  targetLanguage: string;
  avatarUrl: string;
  inCall: boolean;
}

export interface IncomingCallInvite {
  roomId: string;
  callType: 'voice' | 'video';
  fromClientId: string;
  fromUid: string;
  fromName: string;
  fromAvatar: string;
  fromNativeLanguage: string;
  fromTargetLanguage: string;
  isSimCall?: boolean;
  simSource?: 'carrier_pstn' | 'android_native';
  callerPhoneNumber?: string;
  callerRegion?: string;
  callSid?: string;
}

export interface LiveSubtitleEntry {
  id: string;
  speakerName: string;
  isLocal: boolean;
  sourceLang: string;
  targetLang: string;
  originalText: string;
  translatedText: string;
  latencyMs: number;
  isFinal: boolean;
  timestamp: number;
}

export interface ActiveCallSession {
  mode: 'webrtc' | 'bridge' | 'companion' | 'pstn';
  roomId: string;
  callType: 'voice' | 'video';
  direction: 'outgoing' | 'incoming' | 'bridge';
  peerClientId?: string;
  callSid?: string;
  peerName: string;
  peerPhoneNumber?: string;
  peerAvatar: string;
  peerLanguage: string;
  userLanguage: string;
  translationEnabled: boolean;
}

export interface GeminiVoiceOption {
  id: string;
  displayName: string;
  description: string;
  gender: string;
  languageCode: string;
  accent: string;
  pitch: string;
}

export interface CapabilitiesInfo {
  liveTranslation: {
    model: string;
    inputAudioFormat: string;
    outputAudioFormat: string;
    autoSourceLanguageDetection: boolean;
    voiceMirroringSupported: boolean;
    presetVoiceFallbackSupported: boolean;
  };
  liveTranscription: {
    model: string;
    interimResults: boolean;
  };
  ttsFallback: {
    model: string;
    outputFormat: string;
  };
  customVoiceReplication: {
    tier3CustomVoiceApiAvailable: boolean;
    reason: string;
  };
  supportedLanguagesCount: number;
  prebuiltVoicesCount: number;
}
