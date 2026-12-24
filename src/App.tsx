import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  Globe,
  History,
  Home,
  PhoneCall,
  Settings,
  Users,
  Volume2,
} from 'lucide-react';
import {
  auth,
  authFetch,
  deleteAllUserData,
  deleteContactDoc,
  deleteVoiceProfileDoc,
  ensureUserDocuments,
  listCallHistory,
  listContacts,
  listVoiceProfiles,
  logOut,
  saveCompletedCall,
  saveContactDoc,
  classifyAuthError,
  signInWithGoogle,
  updatePrivateSettingsFields,
  updateUserProfileFields,
  updateVoiceProfileDoc,
} from './lib/firebase.ts';
import {
  buildContactHandle,
  detectRegionFromPhone,
  matchContactByPhone,
  phoneComparisonKey,
  type ImportedDeviceContact,
} from './lib/contactDetect.ts';
import { ActiveCallScreen, IncomingCallScreen } from './components/ActiveCallScreens.tsx';
import { Avatar } from './components/Avatar.tsx';
import { ContactsScreen, HistoryScreen } from './components/ContactsAndHistoryScreens.tsx';
import {
  DashboardScreen,
  SettingsPrivacyScreen,
  SubscriptionScreen,
} from './components/DashboardAndSettingsScreens.tsx';
import {
  AuthScreen,
  LanguageSelectionScreen,
  SplashScreen,
} from './components/OnboardingScreens.tsx';
import {
  VoiceEnrollmentScreen,
  VoiceProfileManagementScreen,
} from './components/VoiceEnrollmentScreens.tsx';
import type {
  ActiveCallSession,
  AppScreen,
  CallRecord,
  CapabilitiesInfo,
  Contact,
  GeminiVoiceOption,
  IncomingCallInvite,
  OnlinePeer,
  PrivateSettings,
  UserProfile,
  VoiceMode,
  VoiceProfile,
} from './types/app.ts';

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [screen, setScreen] = useState<AppScreen>('splash');
  const [darkMode, setDarkMode] = useState(true);

  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [privateSettings, setPrivateSettings] = useState<PrivateSettings | null>(null);
  const [voiceProfiles, setVoiceProfiles] = useState<VoiceProfile[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [calls, setCalls] = useState<CallRecord[]>([]);
  const [voicesCatalog, setVoicesCatalog] = useState<GeminiVoiceOption[]>([]);
  const [capabilities, setCapabilities] = useState<CapabilitiesInfo | null>(null);
  const [savingLangs, setSavingLangs] = useState(false);

  // Real-time WebSocket signaling & presence
  const wsRef = useRef<WebSocket | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [myClientId, setMyClientId] = useState<string | null>(null);
  const [onlinePeers, setOnlinePeers] = useState<OnlinePeer[]>([]);
  const [incomingInvite, setIncomingInvite] = useState<IncomingCallInvite | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [joinedRoomId, setJoinedRoomId] = useState<string | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const room = params.get('room')?.trim();
    return room || null;
  });

  const userProfileRef = useRef<UserProfile | null>(null);
  userProfileRef.current = userProfile;
  const activeCallRef = useRef<ActiveCallSession | null>(null);
  activeCallRef.current = activeCall;
  const contactsRef = useRef<Contact[]>([]);
  contactsRef.current = contacts;

  const findContactByPhone = useCallback((phone?: string): Contact | undefined => {
    return matchContactByPhone(contactsRef.current, phone);
  }, []);

  const triggerIncomingSimNotification = useCallback((callerLabel: string, callerRegion?: string) => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    try {
      new Notification('Incoming Phone Call — TalkBridge AI', {
        body: callerRegion
          ? `${callerLabel} (${callerRegion}) — Tap to open live voice translator`
          : `${callerLabel} — Tap to open live voice translator`,
        tag: 'talkbridge-incoming-sim',
        requireInteraction: true,
      });
    } catch {
      // ignore Notification constructor errors in restricted frames
    }
  }, []);

  // Sync dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add('dark');
    else root.classList.remove('dark');
  }, [darkMode]);

  // Fetch server capabilities once
  useEffect(() => {
    fetch('/api/capabilities')
      .then((r) => r.json())
      .then((data) => setCapabilities(data as CapabilitiesInfo))
      .catch(() => {});
  }, []);

  const loadWorkspaceData = useCallback(async (user: User) => {
    const { profile, settings } = await ensureUserDocuments(user);
    setUserProfile(profile);
    setPrivateSettings(settings);

    const [vpList, contactList, historyList] = await Promise.all([
      listVoiceProfiles(user.uid),
      listContacts(user.uid),
      listCallHistory(user.uid),
    ]);
    setVoiceProfiles(vpList);
    setContacts(contactList);
    setCalls(historyList);

    try {
      const voicesRes = await authFetch('/api/voices');
      if (voicesRes.ok) {
        const vJson = await voicesRes.json();
        setVoicesCatalog(vJson.voices || []);
      }
    } catch {
      // non-fatal
    }
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      if (user) {
        try {
          setAuthError(null);
          await loadWorkspaceData(user);
          setScreen((prev) => (prev === 'splash' || prev === 'auth' ? 'dashboard' : prev));
        } catch (err) {
          console.error('[TalkBridgeAuth] Failed loading user workspace data:', err instanceof Error ? err.message : String(err));
          setAuthError(
            'Signed in with Google, but failed to load your TalkBridge profile. Please check your internet connection and Firebase permissions.',
          );
        }
      } else {
        setUserProfile(null);
        setPrivateSettings(null);
        setVoiceProfiles([]);
        setContacts([]);
        setCalls([]);
      }
      setAuthReady(true);
    });
    return unsub;
  }, [loadWorkspaceData]);

  const initiateWebRtcCall = useCallback(
    (peer: OnlinePeer, callType: 'voice' | 'video', customRoomId?: string) => {
      const profile = userProfileRef.current;
      const ws = wsRef.current;
      if (!profile || !ws || ws.readyState !== WebSocket.OPEN) return;
      const roomId = customRoomId || `room_${Date.now()}`;
      ws.send(
        JSON.stringify({
          type: 'call:invite',
          toClientId: peer.clientId,
          roomId,
          callType,
        }),
      );
      setActiveCall({
        mode: 'webrtc',
        roomId,
        callType,
        direction: 'outgoing',
        peerClientId: peer.clientId,
        peerName: peer.displayName,
        peerAvatar: peer.avatarUrl,
        peerLanguage: peer.nativeLanguage,
        userLanguage: profile.nativeLanguage,
        translationEnabled: true,
      });
      setScreen('active-call');
    },
    [],
  );

  // Persistent WebSocket signaling with automatic reconnection & shareable room join
  useEffect(() => {
    if (!firebaseUser || !userProfile) return;

    let disposed = false;
    let reconnectTimer: number | null = null;
    let attempt = 0;

    const connect = async () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = async () => {
        attempt = 0;
        setWsConnected(true);
        const token = await firebaseUser.getIdToken().catch(() => '');
        ws.send(
          JSON.stringify({
            type: 'auth:register',
            token,
            uid: firebaseUser.uid,
            displayName: userProfile.displayName,
            nativeLanguage: userProfile.nativeLanguage,
            targetLanguage: userProfile.targetLanguage,
            avatarUrl: userProfile.avatarUrl || '',
          }),
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data) as Record<string, unknown>;
        } catch {
          return;
        }

        const type = String(msg.type || '');
        if (type === 'auth:registered') {
          setMyClientId(String(msg.clientId || ''));
          if (joinedRoomId) {
            ws.send(JSON.stringify({ type: 'room:join', roomId: joinedRoomId }));
          }
        } else if (type === 'presence:list') {
          setOnlinePeers((msg.peers as OnlinePeer[]) || []);
        } else if (type === 'room:peer_joined') {
          const peer = msg.peer as OnlinePeer | undefined;
          const roomId = String(msg.roomId || '');
          if (peer && !activeCallRef.current) {
            initiateWebRtcCall(peer, 'voice', roomId);
          }
        } else if (type === 'call:incoming') {
          setIncomingInvite(msg as unknown as IncomingCallInvite);
          setScreen('incoming-call');
        } else if (type === 'sim:incoming_call') {
          if (activeCallRef.current) return;
          const rawInvite = msg as unknown as IncomingCallInvite;
          const matched = findContactByPhone(rawInvite.callerPhoneNumber);
          const inferredRegion = detectRegionFromPhone(rawInvite.callerPhoneNumber);
          const regionLabel = rawInvite.callerRegion || inferredRegion?.country;
          const displayCaller =
            matched?.name ||
            rawInvite.fromName ||
            rawInvite.callerPhoneNumber ||
            'Incoming Mobile Call';
          setIncomingInvite({
            ...rawInvite,
            fromName: displayCaller,
            fromAvatar: matched?.avatarUrl || rawInvite.fromAvatar || '',
            fromNativeLanguage:
              matched?.nativeLanguage ||
              rawInvite.fromNativeLanguage ||
              inferredRegion?.suggestedLanguage ||
              'auto',
            callerRegion: regionLabel,
          });
          setScreen('incoming-call');
          triggerIncomingSimNotification(displayCaller, regionLabel);
        } else if (type === 'call:reject') {
          setActiveCall(null);
          setScreen('dashboard');
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!disposed) {
          const delay = Math.min(8000, 1000 * Math.pow(2, attempt));
          attempt += 1;
          reconnectTimer = window.setTimeout(connect, delay);
        }
      };
    };

    void connect();

    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [
    firebaseUser?.uid,
    userProfile?.displayName,
    userProfile?.nativeLanguage,
    userProfile?.targetLanguage,
    joinedRoomId,
    initiateWebRtcCall,
    findContactByPhone,
    triggerIncomingSimNotification,
  ]);

  // Listen for native Android Capacitor SIM-ring popup events
  useEffect(() => {
    const onNativeSimCall = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          phoneNumber?: string;
          contactName?: string;
          region?: string;
        }>
      ).detail || {};
      if (activeCallRef.current) return;
      const profile = userProfileRef.current;
      if (!profile) return;

      const phoneNumber = String(detail.phoneNumber || '').trim();
      const matched = findContactByPhone(phoneNumber);
      const inferredRegion = detectRegionFromPhone(phoneNumber);
      const region = detail.region
        ? String(detail.region).trim()
        : inferredRegion?.country;
      const displayCaller =
        matched?.name ||
        (detail.contactName ? String(detail.contactName).trim() : '') ||
        (phoneNumber ? (region ? `${phoneNumber} (${region})` : phoneNumber) : 'Incoming SIM Call');

      setIncomingInvite({
        roomId: `sim_android_${Date.now()}`,
        callType: 'voice',
        fromClientId: 'android_native_sim',
        fromUid: profile.uid,
        fromName: displayCaller,
        fromAvatar: matched?.avatarUrl || '',
        fromNativeLanguage:
          matched?.nativeLanguage || inferredRegion?.suggestedLanguage || 'auto',
        fromTargetLanguage: profile.nativeLanguage,
        isSimCall: true,
        simSource: 'android_native',
        callerPhoneNumber: phoneNumber || undefined,
        callerRegion: region,
      });
      setScreen('incoming-call');
      triggerIncomingSimNotification(displayCaller, region);
    };

    window.addEventListener('talkbridge:sim-incoming-call', onNativeSimCall);
    return () => {
      window.removeEventListener('talkbridge:sim-incoming-call', onNativeSimCall);
    };
  }, [findContactByPhone, triggerIncomingSimNotification]);

  async function handleGoogleSignIn() {
    setAuthLoading(true);
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const classified = classifyAuthError(err);
      setAuthError(classified.message);
    } finally {
      setAuthLoading(false);
    }
  }

  function handleStartQuickBridge(callType: 'voice' | 'video') {
    if (!userProfile) return;
    setActiveCall({
      mode: 'bridge',
      roomId: `bridge_${Date.now()}`,
      callType,
      direction: 'bridge',
      peerName: 'Live Bilingual Partner',
      peerAvatar: '/src/assets/images/avatar_ananya_1797959324875.jpg',
      peerLanguage: userProfile.targetLanguage,
      userLanguage: userProfile.nativeLanguage,
      translationEnabled: true,
    });
    setScreen('active-call');
  }

  function handleStartQuickCompanion() {
    if (!userProfile) return;
    setActiveCall({
      mode: 'companion',
      roomId: `companion_${Date.now()}`,
      callType: 'voice',
      direction: 'bridge',
      peerName: 'Phone / Live Call',
      peerAvatar: '/src/assets/images/avatar_ananya_1797959324875.jpg',
      peerLanguage: privateSettings?.autoDetectSource ? 'auto' : userProfile.targetLanguage,
      userLanguage: userProfile.nativeLanguage,
      translationEnabled: true,
    });
    setScreen('active-call');
  }

  function handleStartCompanionCall(params: {
    phoneNumber?: string;
    peerName: string;
    peerLanguage: string;
    peerAvatar?: string;
  }) {
    if (!userProfile) return;
    setActiveCall({
      mode: 'companion',
      roomId: `companion_${Date.now()}`,
      callType: 'voice',
      direction: 'bridge',
      peerName: params.peerName,
      peerPhoneNumber: params.phoneNumber,
      peerAvatar: params.peerAvatar || '/src/assets/images/avatar_karthik_1797959323901.jpg',
      peerLanguage: params.peerLanguage,
      userLanguage: userProfile.nativeLanguage,
      translationEnabled: true,
    });
    setScreen('active-call');
  }

  async function handleShareRoomLink(): Promise<string> {
    const roomId = joinedRoomId || `tb_${Math.random().toString(36).slice(2, 8)}`;
    setJoinedRoomId(roomId);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'room:join', roomId }));
    }
    const url = `${window.location.origin}/?room=${encodeURIComponent(roomId)}`;
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Join TalkBridge AI Translated Call',
          text: 'Open this link to start a live translated voice/video call:',
          url,
        });
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(url);
      }
    } catch {
      await navigator.clipboard?.writeText(url).catch(() => {});
    }
    return url;
  }

  function handleStartContactBridge(contact: Contact, callType: 'voice' | 'video') {
    if (!userProfile) return;
    setActiveCall({
      mode: 'bridge',
      roomId: `bridge_${Date.now()}`,
      callType,
      direction: 'bridge',
      peerName: contact.name,
      peerAvatar: contact.avatarUrl,
      peerLanguage: contact.nativeLanguage,
      userLanguage: userProfile.nativeLanguage,
      translationEnabled: true,
    });
    setScreen('active-call');
  }

  function handleStartWebRtcCall(peer: OnlinePeer, callType: 'voice' | 'video') {
    initiateWebRtcCall(peer, callType);
  }

  function handleAcceptIncoming() {
    if (!incomingInvite || !userProfile) return;

    if (incomingInvite.isSimCall) {
      const nextMode = incomingInvite.simSource === 'carrier_pstn' ? 'pstn' : 'companion';
      setActiveCall({
        mode: nextMode,
        roomId: incomingInvite.roomId,
        callType: 'voice',
        direction: 'incoming',
        callSid: incomingInvite.callSid,
        peerName: incomingInvite.fromName,
        peerPhoneNumber: incomingInvite.callerPhoneNumber,
        peerAvatar: incomingInvite.fromAvatar,
        peerLanguage: incomingInvite.fromNativeLanguage || 'auto',
        userLanguage: userProfile.nativeLanguage,
        translationEnabled: true,
      });
      setIncomingInvite(null);
      setScreen('active-call');
      return;
    }

    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    wsRef.current.send(
      JSON.stringify({
        type: 'call:accept',
        toClientId: incomingInvite.fromClientId,
        roomId: incomingInvite.roomId,
      }),
    );
    setActiveCall({
      mode: 'webrtc',
      roomId: incomingInvite.roomId,
      callType: incomingInvite.callType,
      direction: 'incoming',
      peerClientId: incomingInvite.fromClientId,
      peerName: incomingInvite.fromName,
      peerAvatar: incomingInvite.fromAvatar,
      peerLanguage: incomingInvite.fromNativeLanguage,
      userLanguage: userProfile.nativeLanguage,
      translationEnabled: true,
    });
    setIncomingInvite(null);
    setScreen('active-call');
  }

  function handleDeclineIncoming() {
    if (
      incomingInvite &&
      !incomingInvite.isSimCall &&
      wsRef.current?.readyState === WebSocket.OPEN
    ) {
      wsRef.current.send(
        JSON.stringify({
          type: 'call:reject',
          toClientId: incomingInvite.fromClientId,
          roomId: incomingInvite.roomId,
        }),
      );
    }
    setIncomingInvite(null);
    setScreen('dashboard');
  }

  async function handleEndActiveCall(summary: {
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
  }) {
    if (firebaseUser && userProfile && activeCall && (privateSettings?.saveTranscriptsByDefault ?? true)) {
      const callId = `call_${Date.now()}`;
      await saveCompletedCall(
        firebaseUser.uid,
        callId,
        {
          peerName: activeCall.peerName,
          peerLanguage: activeCall.peerLanguage,
          userLanguage: activeCall.userLanguage,
          callType: activeCall.callType,
          direction: activeCall.direction,
          durationSec: summary.durationSec,
          avgLatencyMs: summary.avgLatencyMs,
          translationEnabled: summary.translationEnabled,
          voiceModeUsed:
            userProfile.voiceMode === 'mirror'
              ? 'gemini_speaker_mirror'
              : userProfile.matchedPresetVoice,
          turnCount: summary.segments.length,
        },
        summary.segments,
      );
      const updated = await listCallHistory(firebaseUser.uid);
      setCalls(updated);
    }
    setActiveCall(null);
    setScreen('dashboard');
  }

  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 dark:tb-app-bg flex items-center justify-center">
        <p className="text-sm text-slate-500 dark:text-sky-200/80">Loading TalkBridge AI...</p>
      </div>
    );
  }

  if (screen === 'splash') {
    return (
      <SplashScreen
        isAuthenticated={Boolean(firebaseUser)}
        onContinue={() => setScreen(firebaseUser ? 'dashboard' : 'auth')}
      />
    );
  }

  if (!firebaseUser || !userProfile || !privateSettings || screen === 'auth') {
    return (
      <AuthScreen
        onSignIn={handleGoogleSignIn}
        onBack={() => setScreen('splash')}
        authError={authError}
        loading={authLoading}
      />
    );
  }

  if (screen === 'incoming-call' && incomingInvite) {
    return (
      <IncomingCallScreen
        invite={incomingInvite}
        userLanguage={userProfile.nativeLanguage}
        onAccept={handleAcceptIncoming}
        onDecline={handleDeclineIncoming}
      />
    );
  }

  if (screen === 'active-call' && activeCall) {
    return (
      <ActiveCallScreen
        session={activeCall}
        userProfile={userProfile}
        activeVoiceProfile={voiceProfiles.find((vp) => vp.status === 'active') || null}
        privateSettings={privateSettings}
        wsRef={wsRef}
        wsConnected={wsConnected}
        onEndCall={handleEndActiveCall}
      />
    );
  }

  const navItems: Array<{ id: AppScreen; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: 'Home', icon: Home },
    { id: 'contacts', label: 'Phone & Contacts', icon: Users },
    { id: 'languages', label: 'Languages', icon: Globe },
    { id: 'voice-profiles', label: 'My Voice', icon: Volume2 },
    { id: 'history', label: 'Past Calls', icon: History },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const mobileTabs: Array<{ id: AppScreen; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'dashboard', label: 'Home', icon: Home },
    { id: 'contacts', label: 'Phone', icon: Users },
    { id: 'voice-profiles', label: 'My Voice', icon: Volume2 },
    { id: 'history', label: 'History', icon: History },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const activeScreenTitle =
    screen === 'voice-enrollment'
      ? 'Record Voice Sample'
      : screen === 'subscription'
        ? 'Plans & Minutes'
        : navItems.find((n) => n.id === screen)?.label || 'Home';

  return (
    <div className="min-h-screen bg-slate-50 dark:tb-app-bg text-slate-900 dark:text-slate-100 flex flex-col lg:flex-row overflow-x-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white dark:bg-[#051026]/90 backdrop-blur-md border-r border-slate-200 dark:border-blue-400/15 px-4 py-6 justify-between">
        <div className="space-y-6">
          <div className="px-3">
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              TalkBridge AI
            </span>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active =
                screen === item.id ||
                (item.id === 'voice-profiles' && screen === 'voice-enrollment') ||
                (item.id === 'settings' && screen === 'subscription');
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setScreen(item.id)}
                  className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-2xl text-sm font-medium flex items-center gap-3 transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-blue-50 dark:bg-[#0e2550] text-blue-700 dark:text-sky-300 border border-transparent dark:border-blue-400/20'
                      : 'text-slate-600 dark:text-slate-300/80 hover:bg-slate-50 dark:hover:bg-[#0a1b3d] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={() => setScreen('subscription')}
          className="px-3 pt-4 border-t border-slate-100 dark:border-blue-400/15 flex items-center gap-3 text-left hover:opacity-80 transition-opacity"
        >
          <Avatar src={userProfile.avatarUrl} name={userProfile.displayName} size="sm" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
              {userProfile.displayName}
            </p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {privateSettings.planTier.toUpperCase()} Plan · Manage →
            </p>
          </div>
        </button>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen min-w-0">
        {/* Top Bar Contract: compact <= 48px on mobile */}
        <header className="sticky top-0 z-30 h-12 sm:h-14 bg-white/90 dark:bg-[#040e22]/80 backdrop-blur-md border-b border-slate-200 dark:border-blue-400/15 px-4 sm:px-6 flex items-center justify-between gap-4">
          <span className="font-display text-base font-bold text-slate-900 dark:text-white whitespace-nowrap shrink-0 lg:hidden">
            TalkBridge AI
          </span>
          <span className="hidden lg:inline text-sm font-medium text-slate-500 dark:text-slate-300 whitespace-nowrap shrink-0">
            {screen === 'dashboard' ? 'Call Translator' : activeScreenTitle}
          </span>

          <div className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-500 dark:text-slate-300">
            <button type="button" onClick={() => setScreen('languages')} className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Languages
            </button>
            <button type="button" onClick={() => setScreen('voice-profiles')} className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              My Voice
            </button>
            <button type="button" onClick={() => setScreen('subscription')} className="hover:text-slate-900 dark:hover:text-white whitespace-nowrap shrink-0">
              Plans
            </button>
          </div>

          <button
            type="button"
            onClick={handleStartQuickCompanion}
            className="min-h-[36px] sm:min-h-[40px] px-3.5 sm:px-4 py-1.5 rounded-full tb-cobalt-btn text-white text-xs font-medium inline-flex items-center gap-1.5 transition-opacity hover:opacity-95 whitespace-nowrap shrink-0"
          >
            <PhoneCall className="w-3.5 h-3.5" />
            <span>Start Translator</span>
          </button>
        </header>

        <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-6 pb-20 lg:pb-10">
          {screen === 'dashboard' && (
            <DashboardScreen
              userProfile={userProfile}
              voiceProfiles={voiceProfiles}
              contacts={contacts}
              onlinePeers={onlinePeers}
              calls={calls}
              myClientId={myClientId}
              onSwapLanguages={async () => {
                const nextNat = userProfile.targetLanguage === 'auto' ? 'en' : userProfile.targetLanguage;
                const nextTgt = userProfile.nativeLanguage;
                await updateUserProfileFields(firebaseUser.uid, {
                  nativeLanguage: nextNat,
                  targetLanguage: nextTgt,
                });
                setUserProfile((p) => (p ? { ...p, nativeLanguage: nextNat, targetLanguage: nextTgt } : p));
              }}
              onChangeLanguages={async (nativeLang, targetLang) => {
                await updateUserProfileFields(firebaseUser.uid, {
                  nativeLanguage: nativeLang,
                  targetLanguage: targetLang,
                });
                setUserProfile((p) => (p ? { ...p, nativeLanguage: nativeLang, targetLanguage: targetLang } : p));
              }}
              onStartQuickBridge={handleStartQuickBridge}
              onStartQuickCompanion={handleStartQuickCompanion}
              onStartCompanionCall={handleStartCompanionCall}
              onShareRoomLink={handleShareRoomLink}
              onStartWebRtcCall={handleStartWebRtcCall}
              onStartContactBridge={handleStartContactBridge}
              onNavigate={setScreen}
            />
          )}

          {screen === 'contacts' && (
            <ContactsScreen
              contacts={contacts}
              onlinePeers={onlinePeers}
              myClientId={myClientId}
              userNativeLanguage={userProfile.nativeLanguage}
              defaultTargetLanguage={userProfile.targetLanguage}
              onStartWebRtcCall={handleStartWebRtcCall}
              onStartBridgeCall={handleStartContactBridge}
              onStartCompanionCall={handleStartCompanionCall}
              onShareRoomLink={handleShareRoomLink}
              onAddContact={async (data) => {
                const contactId = `c_${Date.now()}`;
                await saveContactDoc(firebaseUser.uid, contactId, {
                  ...data,
                  avatarUrl: '',
                });
                setContacts(await listContacts(firebaseUser.uid));
              }}
              onImportContacts={async (entries: ImportedDeviceContact[]) => {
                const existingKeys = new Set(
                  contactsRef.current
                    .map((c) => phoneComparisonKey(c.phoneNumber))
                    .filter(Boolean),
                );
                let added = 0;
                let skipped = 0;
                for (let i = 0; i < entries.length; i += 1) {
                  const item = entries[i];
                  const key = phoneComparisonKey(item.phoneNumber);
                  if (!key || existingKeys.has(key)) {
                    skipped += 1;
                    continue;
                  }
                  existingKeys.add(key);
                  const contactId = `c_${Date.now()}_${i}`;
                  await saveContactDoc(firebaseUser.uid, contactId, {
                    name: item.name,
                    handle: item.handle || buildContactHandle(item.name, item.phoneNumber),
                    phoneNumber: item.phoneNumber,
                    nativeLanguage: item.nativeLanguage || 'auto',
                    preferredTargetLanguage: userProfile.nativeLanguage,
                    avatarUrl: '',
                    isFavorite: false,
                  });
                  added += 1;
                }
                setContacts(await listContacts(firebaseUser.uid));
                return { added, skipped };
              }}
              onDeleteContact={async (contactId) => {
                await deleteContactDoc(firebaseUser.uid, contactId);
                setContacts(await listContacts(firebaseUser.uid));
              }}
            />
          )}

          {screen === 'languages' && (
            <LanguageSelectionScreen
              nativeLanguage={userProfile.nativeLanguage}
              targetLanguage={userProfile.targetLanguage}
              autoDetectSource={privateSettings.autoDetectSource}
              saving={savingLangs}
              onSave={async (nat, tgt, autoDetect) => {
                setSavingLangs(true);
                try {
                  await Promise.all([
                    updateUserProfileFields(firebaseUser.uid, {
                      nativeLanguage: nat,
                      targetLanguage: tgt,
                    }),
                    updatePrivateSettingsFields(firebaseUser.uid, {
                      autoDetectSource: autoDetect,
                    }),
                  ]);
                  setUserProfile((p) => (p ? { ...p, nativeLanguage: nat, targetLanguage: tgt } : p));
                  setPrivateSettings((s) => (s ? { ...s, autoDetectSource: autoDetect } : s));
                  setScreen('dashboard');
                } finally {
                  setSavingLangs(false);
                }
              }}
            />
          )}

          {screen === 'voice-enrollment' && (
            <VoiceEnrollmentScreen
              uid={firebaseUser.uid}
              nativeLanguage={userProfile.nativeLanguage}
              onProfileCreated={async (_profileId, matchedVoiceId) => {
                await updateUserProfileFields(firebaseUser.uid, {
                  matchedPresetVoice: matchedVoiceId,
                });
                setUserProfile((p) => (p ? { ...p, matchedPresetVoice: matchedVoiceId } : p));
                setVoiceProfiles(await listVoiceProfiles(firebaseUser.uid));
              }}
              onNavigateProfiles={() => setScreen('voice-profiles')}
            />
          )}

          {screen === 'voice-profiles' && (
            <VoiceProfileManagementScreen
              uid={firebaseUser.uid}
              nativeLanguage={userProfile.nativeLanguage}
              targetLanguage={userProfile.targetLanguage}
              profiles={voiceProfiles}
              voiceMode={userProfile.voiceMode}
              matchedPresetVoice={userProfile.matchedPresetVoice}
              voicesCatalog={voicesCatalog}
              capabilities={capabilities}
              wsRef={wsRef}
              wsConnected={wsConnected}
              onUpdateVoicePreference={async (mode: VoiceMode, presetVoice: string) => {
                await updateUserProfileFields(firebaseUser.uid, {
                  voiceMode: mode,
                  matchedPresetVoice: presetVoice,
                });
                setUserProfile((p) =>
                  p ? { ...p, voiceMode: mode, matchedPresetVoice: presetVoice } : p,
                );
              }}
              onDeleteProfile={async (profileId) => {
                await deleteVoiceProfileDoc(firebaseUser.uid, profileId);
                setVoiceProfiles(await listVoiceProfiles(firebaseUser.uid));
              }}
              onToggleStatus={async (profileId, nextStatus) => {
                await updateVoiceProfileDoc(firebaseUser.uid, profileId, { status: nextStatus });
                setVoiceProfiles(await listVoiceProfiles(firebaseUser.uid));
              }}
              onGoEnroll={() => setScreen('voice-enrollment')}
            />
          )}

          {screen === 'history' && <HistoryScreen uid={firebaseUser.uid} calls={calls} />}

          {screen === 'subscription' && (
            <SubscriptionScreen
              currentPlan={privateSettings.planTier}
              onSelectPlan={async (plan) => {
                await updatePrivateSettingsFields(firebaseUser.uid, { planTier: plan });
                setPrivateSettings((s) => (s ? { ...s, planTier: plan } : s));
              }}
            />
          )}

          {screen === 'settings' && (
            <SettingsPrivacyScreen
              settings={privateSettings}
              nativeLanguage={userProfile.nativeLanguage}
              darkMode={darkMode}
              onToggleDarkMode={() => setDarkMode((d) => !d)}
              onUpdateSetting={async (key, value) => {
                await updatePrivateSettingsFields(firebaseUser.uid, { [key]: value });
                setPrivateSettings((s) => (s ? { ...s, [key]: value } : s));
              }}
              onOpenPlans={() => setScreen('subscription')}
              onDeleteAccountData={async () => {
                await deleteAllUserData(firebaseUser.uid);
                await logOut();
                setScreen('splash');
              }}
              onSignOut={async () => {
                await logOut();
                setScreen('splash');
              }}
            />
          )}
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (Thumb Zone, compact <= 15% cap) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#040e22]/92 backdrop-blur-md border-t border-slate-200 dark:border-blue-400/15 grid grid-cols-5 h-14 pb-safe">
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          const active =
            screen === item.id ||
            (item.id === 'voice-profiles' && screen === 'voice-enrollment') ||
            (item.id === 'settings' && screen === 'subscription');
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setScreen(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                active
                  ? 'text-blue-600 dark:text-sky-400'
                  : 'text-slate-500 dark:text-slate-400'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="truncate max-w-[68px]">{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
