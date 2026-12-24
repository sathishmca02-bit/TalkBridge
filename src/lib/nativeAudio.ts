import { Capacitor, registerPlugin } from '@capacitor/core';

export type AudioRouteType = 'speaker' | 'earpiece' | 'bluetooth' | 'wired' | 'default';

export interface NativeAudioDevice {
  id: number;
  name: string;
  type: string;
  isActive: boolean;
}

export interface CallingAppCapability {
  id: string;
  name: string;
  category: 'in_app_voip' | 'cellular' | 'third_party_voip';
  canCaptureRemoteCallAudio: boolean;
  canInjectTranslatedOutgoingAudio: boolean;
  supportsFullBiDirectionalTranslation: boolean;
  status: 'supported' | 'limited_system_api' | 'restricted_by_android' | 'web_only';
  officialApi: string;
  limitation: string;
  installed?: boolean;
}

export interface EnvironmentVerdict {
  audioMode: string;
  canReceiveCallAudio: boolean;
  canDeliverTranslatedAudio: boolean;
  canStartBiDirectionalTranslation: boolean;
  recommendedMode: string;
  warningMessage: string;
}

export interface NativeAudioCapabilities {
  platform: string;
  apiLevel: number;
  manufacturer: string;
  model: string;
  audioMode: string;
  isMicrophoneMuted: boolean;
  hardwareAecAvailable: boolean;
  hardwareNsAvailable: boolean;
  isDefaultDialerRoleHeld: boolean;
  isCallScreeningRoleHeld: boolean;
  permissions: {
    recordAudio: boolean;
    readPhoneState: boolean;
    bluetoothConnect: boolean;
    modifyAudioSettings: boolean;
  };
  audioDevices: NativeAudioDevice[];
  apps: CallingAppCapability[];
  activeCallSummary: EnvironmentVerdict;
}

export interface AudioEngineStatus {
  running: boolean;
  hasAudioFocus: boolean;
  audioMode: string;
  sampleRateHz: number;
  hardwareAecAvailable: boolean;
  hardwareNsAvailable: boolean;
  aecEnabled: boolean;
  nsEnabled: boolean;
}

export interface VadEventDetail {
  rmsDb: number;
  speechActive: boolean;
  aecEnabled: boolean;
  nsEnabled: boolean;
}

interface TalkBridgeAudioNativePlugin {
  getCapabilities(): Promise<NativeAudioCapabilities>;
  checkEnvironment(): Promise<EnvironmentVerdict>;
  listAudioDevices(): Promise<{ devices: NativeAudioDevice[] }>;
  setAudioRoute(options: { route: AudioRouteType }): Promise<{ success: boolean; route: string }>;
  getAudioEngineStatus(): Promise<AudioEngineStatus>;
  startAudioMonitor(): Promise<{
    running: boolean;
    sampleRateHz: number;
    aecEnabled: boolean;
    nsEnabled: boolean;
  }>;
  stopAudioMonitor(): Promise<{ stopped: boolean }>;
}

const talkBridgeAudio = registerPlugin<TalkBridgeAudioNativePlugin>('TalkBridgeAudio');

export async function getNativeAudioCapabilities(): Promise<NativeAudioCapabilities> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return talkBridgeAudio.getCapabilities();
  }

  return {
    platform: Capacitor.getPlatform(),
    apiLevel: 0,
    manufacturer: 'Browser',
    model: 'Web',
    audioMode: 'WEB_AUDIO',
    isMicrophoneMuted: false,
    hardwareAecAvailable: true,
    hardwareNsAvailable: true,
    isDefaultDialerRoleHeld: false,
    isCallScreeningRoleHeld: false,
    permissions: {
      recordAudio: false,
      readPhoneState: false,
      bluetoothConnect: false,
      modifyAudioSettings: true,
    },
    audioDevices: [],
    apps: [
      {
        id: 'talkbridge_webrtc',
        name: 'TalkBridge AI Calls (WebRTC)',
        category: 'in_app_voip',
        canCaptureRemoteCallAudio: true,
        canInjectTranslatedOutgoingAudio: true,
        supportsFullBiDirectionalTranslation: true,
        status: 'supported',
        officialApi: 'WebRTC + Web Audio API',
        limitation: 'Both participants must join via TalkBridge AI or a shared room link.',
      },
      {
        id: 'android_sim',
        name: 'Normal Android SIM Calls',
        category: 'cellular',
        canCaptureRemoteCallAudio: false,
        canInjectTranslatedOutgoingAudio: false,
        supportsFullBiDirectionalTranslation: false,
        status: 'limited_system_api',
        officialApi: 'Not available in browser; requires OEM/system Telecom privileges on Android.',
        limitation: 'Regular apps and browsers cannot capture or inject cellular call audio.',
      },
      {
        id: 'third_party_voip',
        name: 'WhatsApp / Telegram / Instagram / Messenger / Meet',
        category: 'third_party_voip',
        canCaptureRemoteCallAudio: false,
        canInjectTranslatedOutgoingAudio: false,
        supportsFullBiDirectionalTranslation: false,
        status: 'restricted_by_android',
        officialApi: 'None for private third-party call audio interception',
        limitation: 'Android isolates private VoIP call audio. Use TalkBridge in-app calls for bi-directional translation.',
      },
    ],
    activeCallSummary: {
      audioMode: 'WEB_AUDIO',
      canReceiveCallAudio: true,
      canDeliverTranslatedAudio: true,
      canStartBiDirectionalTranslation: true,
      recommendedMode: 'talkbridge_webrtc_native',
      warningMessage:
        'Full bi-directional translation works inside TalkBridge AI WebRTC calls. External SIM and third-party VoIP call audio injection is restricted on Android.',
    },
  };
}

export async function checkNativeCallEnvironment(): Promise<EnvironmentVerdict> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return talkBridgeAudio.checkEnvironment();
  }
  const caps = await getNativeAudioCapabilities();
  return caps.activeCallSummary;
}

export async function listNativeAudioDevices(): Promise<NativeAudioDevice[]> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    const res = await talkBridgeAudio.listAudioDevices();
    return res.devices || [];
  }
  return [];
}

export async function setNativeAudioRoute(route: AudioRouteType): Promise<boolean> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    const res = await talkBridgeAudio.setAudioRoute({ route });
    return Boolean(res.success);
  }
  return false;
}

export async function getNativeAudioEngineStatus(): Promise<AudioEngineStatus | null> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    return talkBridgeAudio.getAudioEngineStatus();
  }
  return null;
}

export async function startNativeAudioMonitor(): Promise<{
  running: boolean;
  sampleRateHz: number;
  aecEnabled: boolean;
  nsEnabled: boolean;
}> {
  if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') {
    throw new Error('Native Android audio monitor is only available in the Android app.');
  }
  return talkBridgeAudio.startAudioMonitor();
}

export async function stopNativeAudioMonitor(): Promise<void> {
  if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
    await talkBridgeAudio.stopAudioMonitor();
  }
}

export function subscribeNativeVad(handler: (detail: VadEventDetail) => void): () => void {
  const listener = (event: Event) => {
    const custom = event as CustomEvent<VadEventDetail>;
    if (custom.detail) {
      handler(custom.detail);
    }
  };
  window.addEventListener('talkbridge:audio-vad', listener);
  return () => window.removeEventListener('talkbridge:audio-vad', listener);
}
