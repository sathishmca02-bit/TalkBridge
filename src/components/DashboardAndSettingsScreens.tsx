import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Bell,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Moon,
  Phone,
  PhoneCall,
  Share2,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Video,
} from 'lucide-react';
import { Avatar } from './Avatar.tsx';
import { getLanguageByCode } from '../shared/languages.ts';
import type {
  AppScreen,
  CallRecord,
  Contact,
  OnlinePeer,
  PrivateSettings,
  UserProfile,
  VoiceProfile,
} from '../types/app.ts';

interface DashboardScreenProps {
  userProfile: UserProfile;
  voiceProfiles: VoiceProfile[];
  contacts: Contact[];
  onlinePeers: OnlinePeer[];
  calls: CallRecord[];
  myClientId: string | null;
  onSwapLanguages: () => Promise<void>;
  onStartQuickBridge: (callType: 'voice' | 'video') => void;
  onStartQuickCompanion: () => void;
  onShareRoomLink: () => Promise<string>;
  onStartWebRtcCall: (peer: OnlinePeer, callType: 'voice' | 'video') => void;
  onStartContactBridge: (contact: Contact, callType: 'voice' | 'video') => void;
  onNavigate: (screen: AppScreen) => void;
}

export function DashboardScreen({
  userProfile,
  voiceProfiles,
  contacts,
  onlinePeers,
  calls,
  myClientId,
  onSwapLanguages,
  onStartQuickBridge,
  onStartQuickCompanion,
  onShareRoomLink,
  onStartWebRtcCall,
  onStartContactBridge,
  onNavigate,
}: DashboardScreenProps) {
  const [sharedLink, setSharedLink] = useState<string | null>(null);
  const [swapping, setSwapping] = useState(false);
  const nativeLang = getLanguageByCode(userProfile.nativeLanguage);
  const targetLang = getLanguageByCode(userProfile.targetLanguage);
  const activeVoice = voiceProfiles.find((vp) => vp.status === 'active');
  const remotePeers = onlinePeers.filter((p) => p.clientId !== myClientId);
  const favoriteContacts = contacts.filter((c) => c.isFavorite).slice(0, 4);

  async function handleShare() {
    const link = await onShareRoomLink();
    setSharedLink(link);
    window.setTimeout(() => setSharedLink(null), 5000);
  }

  async function handleSwap() {
    setSwapping(true);
    try {
      await onSwapLanguages();
    } finally {
      setSwapping(false);
    }
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Primary Hero: Clear Everyday Choices */}
      <section className="rounded-2xl bg-slate-900 dark:bg-slate-900 border border-slate-800 text-white p-5 sm:p-8 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <p className="text-xs text-slate-400">Active Translation Pair</p>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm sm:text-base font-semibold text-blue-300">
                You speak {nativeLang.name} ({nativeLang.nativeName})
              </span>
              <span className="text-slate-500">↔</span>
              <span className="text-sm sm:text-base font-semibold text-emerald-300">
                They hear {targetLang.name} ({targetLang.nativeName})
              </span>
            </div>
          </div>

          <button
            type="button"
            disabled={swapping}
            onClick={handleSwap}
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 self-start sm:self-center whitespace-nowrap"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>{swapping ? 'Swapping...' : 'Swap Languages'}</span>
          </button>
        </div>

        <div className="space-y-2 max-w-2xl">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight [text-wrap:balance]">
            Who would you like to talk to?
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed">
            Pick how you want to connect below. Both people speak naturally and hear instant voice translation with live subtitles.
          </p>
        </div>

        <div className="grid sm:grid-cols-3 gap-3">
          <button
            type="button"
            onClick={() => onNavigate('contacts')}
            className="text-left p-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white transition-colors flex flex-col justify-between gap-2 min-h-[104px]"
          >
            <div className="flex items-center justify-between">
              <PhoneCall className="w-5 h-5" />
              <ArrowRight className="w-4 h-4 opacity-80" />
            </div>
            <div>
              <p className="text-sm font-semibold">Call a Phone Number</p>
              <p className="text-xs text-emerald-100 mt-0.5">
                Dial any normal phone & put it on speaker
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={handleShare}
            className="text-left p-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-colors flex flex-col justify-between gap-2 min-h-[104px]"
          >
            <div className="flex items-center justify-between">
              {sharedLink ? <Check className="w-5 h-5" /> : <Share2 className="w-5 h-5" />}
              <ArrowRight className="w-4 h-4 opacity-80" />
            </div>
            <div>
              <p className="text-sm font-semibold">
                {sharedLink ? 'Call Link Copied!' : 'Free Internet Call'}
              </p>
              <p className="text-xs text-blue-100 mt-0.5">
                Send a WhatsApp or SMS link to connect phones
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={onStartQuickCompanion}
            className="text-left p-4 rounded-xl bg-slate-800 hover:bg-slate-700 text-white transition-colors flex flex-col justify-between gap-2 min-h-[104px]"
          >
            <div className="flex items-center justify-between">
              <Phone className="w-5 h-5 text-blue-400" />
              <ArrowRight className="w-4 h-4 opacity-80" />
            </div>
            <div>
              <p className="text-sm font-semibold">Start Live Translator Now</p>
              <p className="text-xs text-slate-300 mt-0.5">
                Already on a speaker call or talking in person
              </p>
            </div>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800 text-xs text-slate-400">
          <span>
            Want video or manual turn-by-turn translation?
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onStartQuickBridge('voice')}
              className="text-blue-400 hover:text-blue-300 font-medium whitespace-nowrap"
            >
              Take-Turns Voice
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => onStartQuickBridge('video')}
              className="text-blue-400 hover:text-blue-300 font-medium inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Video className="w-3.5 h-3.5" />
              <span>Video Mode</span>
            </button>
          </div>
        </div>
      </section>

      {sharedLink && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-200">
          <span className="truncate flex-1 font-mono">{sharedLink}</span>
          <span className="inline-flex items-center gap-1 font-medium shrink-0">
            <Copy className="w-3.5 h-3.5" />
            Send this link to the other person — your call starts when they open it
          </span>
        </div>
      )}

      {/* Simple Summary Cards */}
      <section className="grid sm:grid-cols-3 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigate('languages')}
          className="text-left p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
        >
          <p className="text-xs text-slate-500 dark:text-slate-400">Your Languages</p>
          <p className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white mt-1">
            {nativeLang.name} ↔ {targetLang.name}
          </p>
          <p className="text-xs text-blue-600 dark:text-blue-400 mt-2">Change languages →</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate(activeVoice ? 'voice-profiles' : 'voice-enrollment')}
          className="text-left p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
        >
          <p className="text-xs text-slate-500 dark:text-slate-400">How You Sound</p>
          <p className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white mt-1">
            {userProfile.voiceMode === 'mirror' ? 'Matches Your Voice' : `Studio Voice (${userProfile.matchedPresetVoice})`}
          </p>
          <p className="text-xs text-blue-600 dark:text-blue-400 mt-2">
            {activeVoice ? 'Your voice sample is ready →' : 'Record 5s voice sample →'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('history')}
          className="text-left p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 transition-colors"
        >
          <p className="text-xs text-slate-500 dark:text-slate-400">Past Calls</p>
          <p className="text-base sm:text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
            {calls.length} {calls.length === 1 ? 'Call' : 'Calls'} Saved
          </p>
          <p className="text-xs text-blue-600 dark:text-blue-400 mt-2">Read subtitles →</p>
        </button>
      </section>

      {/* Two-Column: Online Friends & Saved Contacts */}
      <section className="grid lg:grid-cols-2 gap-5 sm:gap-6">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Online Friends ({remotePeers.length})
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('contacts')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              Open Phone Dialer
            </button>
          </div>
          {remotePeers.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed py-3">
              No friends are currently online in the app. Tap “Free Internet Call” above to send them a link, or tap “Call a Phone Number” to dial their normal mobile number.
            </p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {remotePeers.map((peer) => (
                <div key={peer.clientId} className="py-3 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <Avatar src={peer.avatarUrl} name={peer.displayName} />
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                        {peer.displayName}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                        Speaks {getLanguageByCode(peer.nativeLanguage).name}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={peer.inCall}
                    onClick={() => onStartWebRtcCall(peer, 'voice')}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    {peer.inCall ? 'On a Call' : 'Call Now'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              Favorite Contacts
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('contacts')}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
            >
              See All
            </button>
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {favoriteContacts.map((c) => (
              <div key={c.id} className="py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar src={c.avatarUrl} name={c.name} />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-white truncate">{c.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                      Speaks {getLanguageByCode(c.nativeLanguage).name}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onStartContactBridge(c, 'voice')}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <span>Translate</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

interface SubscriptionScreenProps {
  currentPlan: 'starter' | 'pro' | 'enterprise';
  onSelectPlan: (plan: 'starter' | 'pro' | 'enterprise') => Promise<void>;
}

const PLANS: Array<{
  id: 'starter' | 'pro' | 'enterprise';
  audience: string;
  name: string;
  price: string;
  minutesLimit: string;
  languagesLimit: string;
  voiceFeature: string;
  supportLevel: string;
}> = [
  {
    id: 'starter',
    audience: 'For personal calls with family & friends',
    name: 'Starter',
    price: '$0 / month',
    minutesLimit: '120 translated minutes / month',
    languagesLimit: 'Tamil, English + 14 languages',
    voiceFeature: 'Matches your voice & studio fallback',
    supportLevel: '7-day saved subtitles',
  },
  {
    id: 'pro',
    audience: 'For everyday travel & global calls',
    name: 'Pro',
    price: '$19 / month',
    minutesLimit: '1,200 translated minutes / month',
    languagesLimit: 'All 16 languages + faster priority',
    voiceFeature: 'Up to 5 saved voice profiles',
    supportLevel: 'Unlimited saved subtitle history',
  },
  {
    id: 'enterprise',
    audience: 'For teams & customer support desks',
    name: 'Enterprise',
    price: '$79 / seat / month',
    minutesLimit: 'Unlimited live minutes',
    languagesLimit: 'Custom team glossaries + support',
    voiceFeature: 'Enterprise voice cloning eligibility',
    supportLevel: 'Private zero-retention compliance mode',
  },
];

export function SubscriptionScreen({ currentPlan, onSelectPlan }: SubscriptionScreenProps) {
  const [updating, setUpdating] = useState<string | null>(null);
  const [confirmationNote, setConfirmationNote] = useState<string | null>(null);

  async function choosePlan(planId: 'starter' | 'pro' | 'enterprise') {
    setUpdating(planId);
    setConfirmationNote(null);
    try {
      await onSelectPlan(planId);
      setConfirmationNote(`Your plan is now ${planId.toUpperCase()}.`);
    } finally {
      setUpdating(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Plans & Minutes
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Simple monthly options. No real payment card is charged inside this preview.
        </p>
      </div>

      {confirmationNote && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-700 dark:text-emerald-300">
          {confirmationNote}
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-5">
        {PLANS.map((plan) => {
          const active = currentPlan === plan.id;
          return (
            <div
              key={plan.id}
              className={`p-5 sm:p-6 rounded-2xl border flex flex-col justify-between space-y-6 ${
                active
                  ? 'border-blue-600 bg-white dark:bg-slate-900'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
              }`}
            >
              <div className="space-y-4">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">{plan.audience}</p>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white mt-1">{plan.name}</h2>
                  <p className="text-2xl font-display font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-2">
                    {plan.price}
                  </p>
                </div>

                <dl className="space-y-2.5 pt-4 border-t border-slate-100 dark:border-slate-800 text-xs">
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Call Time</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{plan.minutesLimit}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Languages</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{plan.languagesLimit}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Voice</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{plan.voiceFeature}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500 dark:text-slate-400">Subtitles History</dt>
                    <dd className="font-medium text-slate-900 dark:text-slate-100 mt-0.5">{plan.supportLevel}</dd>
                  </div>
                </dl>
              </div>

              <button
                type="button"
                disabled={active || updating === plan.id}
                onClick={() => choosePlan(plan.id)}
                className={`w-full min-h-[44px] px-4 py-2.5 rounded-xl text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors ${
                  active
                    ? 'bg-slate-100 dark:bg-slate-800 text-slate-500 cursor-default'
                    : 'bg-blue-600 hover:bg-blue-700 text-white'
                }`}
              >
                {active && <Check className="w-4 h-4" />}
                <span>
                  {active ? 'Your Current Plan' : updating === plan.id ? 'Updating...' : `Choose ${plan.name}`}
                </span>
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface TelephonyStatus {
  pstnBridgeReady: boolean;
  twimlWebhookUrl: string;
  mediaStreamWsUrl: string;
  carrierGatewayConfigured: boolean;
}

interface SettingsPrivacyScreenProps {
  settings: PrivateSettings;
  nativeLanguage: string;
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onUpdateSetting: (
    key:
      | 'noiseSuppression'
      | 'echoCancellation'
      | 'autoDetectSource'
      | 'saveTranscriptsByDefault'
      | 'recordCallsByDefault',
    value: boolean,
  ) => Promise<void>;
  onDeleteAccountData: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function SettingsPrivacyScreen({
  settings,
  nativeLanguage,
  darkMode,
  onToggleDarkMode,
  onUpdateSetting,
  onDeleteAccountData,
  onSignOut,
}: SettingsPrivacyScreenProps) {
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [showAdvancedTelephony, setShowAdvancedTelephony] = useState(false);
  const [telephony, setTelephony] = useState<TelephonyStatus | null>(null);
  const [copiedWebhook, setCopiedWebhook] = useState(false);
  const [notifPermission, setNotifPermission] = useState<string>(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
    return Notification.permission;
  });

  useEffect(() => {
    fetch('/api/telephony/status')
      .then((r) => r.json())
      .then((data) => setTelephony(data as TelephonyStatus))
      .catch(() => {});
  }, []);

  const personalWebhookUrl = telephony
    ? `${telephony.twimlWebhookUrl}?uid=${encodeURIComponent(settings.uid)}&sourceLang=${encodeURIComponent(nativeLanguage)}&targetLang=auto`
    : '';

  async function handleEnableNotifications() {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotifPermission('unsupported');
      return;
    }
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
    } catch {
      setNotifPermission(Notification.permission);
    }
  }

  async function handleCopyWebhook() {
    if (!personalWebhookUrl || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(personalWebhookUrl);
      setCopiedWebhook(true);
      window.setTimeout(() => setCopiedWebhook(false), 3000);
    } catch {
      // ignore clipboard restriction
    }
  }

  const toggleItems: Array<{
    key:
      | 'echoCancellation'
      | 'noiseSuppression'
      | 'autoDetectSource'
      | 'saveTranscriptsByDefault'
      | 'recordCallsByDefault';
    title: string;
    description: string;
  }> = [
    {
      key: 'echoCancellation',
      title: 'Reduce Speaker Echo',
      description: 'Stops the translated voice from echoing back into your microphone.',
    },
    {
      key: 'noiseSuppression',
      title: 'Block Background Noise',
      description: 'Helps filter traffic, fans, and room noise while you speak.',
    },
    {
      key: 'autoDetectSource',
      title: 'Auto-Detect Spoken Language',
      description: 'Automatically recognizes which language is being spoken.',
    },
    {
      key: 'saveTranscriptsByDefault',
      title: 'Save Written Subtitles After Calls',
      description: 'Lets you read what was said later in the History tab.',
    },
    {
      key: 'recordCallsByDefault',
      title: 'Save Call Audio (Off for Privacy)',
      description: 'Keeps live voice audio temporary unless you explicitly turn this on.',
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
          Settings & Privacy
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
          Simple controls for sound quality, privacy, and how normal phone calls work.
        </p>
      </div>

      {/* Appearance & Account Info */}
      <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">Screen Theme & Account</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
            Signed in as {settings.email}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium inline-flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span>{darkMode ? 'Light Theme' : 'Dark Theme'}</span>
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap"
          >
            Sign Out
          </button>
        </div>
      </div>

      {/* Sound & Privacy Toggles */}
      <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        {toggleItems.map((item) => {
          const val = settings[item.key];
          return (
            <div key={item.key} className="p-4 sm:p-5 flex items-center justify-between gap-4">
              <div className="space-y-0.5 min-w-0">
                <p className="text-sm font-medium text-slate-900 dark:text-white">{item.title}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">{item.description}</p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={val}
                onClick={() => onUpdateSetting(item.key, !val)}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  val
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                }`}
              >
                {val ? 'On' : 'Off'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Incoming SIM Call Auto-Popup & Alerts */}
      <div className="p-4 sm:p-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <Bell className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Incoming SIM Call Auto-Popup
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Automatically pop up the live translator screen when an incoming call rings via Carrier Call Forwarding or the Android app bridge.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={notifPermission === 'granted' || notifPermission === 'unsupported'}
            onClick={handleEnableNotifications}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
              notifPermission === 'granted'
                ? 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-900'
                : notifPermission === 'denied'
                  ? 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900'
                  : 'bg-blue-600 hover:bg-blue-700 text-white'
            }`}
          >
            <Bell className="w-4 h-4" />
            <span>
              {notifPermission === 'granted'
                ? 'Popups Allowed'
                : notifPermission === 'denied'
                  ? 'Blocked in Browser'
                  : notifPermission === 'unsupported'
                    ? 'Alerts Unsupported'
                    : 'Allow Call Popups'}
            </span>
          </button>
        </div>

        <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
              1. Carrier / Twilio Auto-Popup URL (Works Immediately in Browser)
            </p>
            {personalWebhookUrl && (
              <button
                type="button"
                onClick={handleCopyWebhook}
                className="min-h-[34px] px-3 py-1 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-[11px] font-medium text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedWebhook ? 'Copied' : 'Copy URL'}</span>
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Forward missed or incoming mobile calls to your Twilio / SIP number configured with this Voice Webhook. When someone calls (e.g., from North India speaking Hindi), TalkBridge pops up automatically on your screen and translates both voices live:
          </p>
          <p className="font-mono text-[11px] text-slate-900 dark:text-slate-200 break-all bg-white dark:bg-slate-900 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800">
            {personalWebhookUrl || 'Loading your personal webhook URL...'}
          </p>
        </div>

        <div className="flex items-start gap-3 pt-1">
          <Smartphone className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-white">
              2. Direct Android SIM Ring Detection (Installed App Only)
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Regular mobile web browsers cannot detect cellular SIM rings for security. For offline SIM ring detection directly on Android, compile the Capacitor native Android service included in <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">/native/android/</code> into an APK and grant Phone & Screening permissions.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowAdvancedTelephony((s) => !s)}
          className="pt-1 text-xs font-medium text-blue-600 dark:text-blue-400 inline-flex items-center gap-1 hover:underline"
        >
          <span>Advanced: Carrier Stream & Endpoint Details</span>
          {showAdvancedTelephony ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {showAdvancedTelephony && telephony && (
          <dl className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2 text-xs">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Twilio / SIP Voice Webhook (POST)</dt>
              <dd className="font-mono text-[11px] text-slate-900 dark:text-slate-200 break-all mt-0.5">
                {personalWebhookUrl || telephony.twimlWebhookUrl}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">Audio Stream WebSocket (8 kHz mu-law)</dt>
              <dd className="font-mono text-[11px] text-slate-900 dark:text-slate-200 break-all mt-0.5">
                {telephony.mediaStreamWsUrl}
              </dd>
            </div>
          </dl>
        )}
      </div>

      {/* Delete Account & Data */}
      <div className="p-5 sm:p-6 rounded-2xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/60 space-y-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Delete My Account & Data
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Permanently erase your saved voice profile, contacts, and call history.
            </p>
          </div>
        </div>

        {!confirmDeleteAccount ? (
          <button
            type="button"
            onClick={() => setConfirmDeleteAccount(true)}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-medium inline-flex items-center gap-2"
          >
            <Trash2 className="w-4 h-4" />
            <span>Delete All My Data</span>
          </button>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={deleting}
              onClick={async () => {
                setDeleting(true);
                try {
                  await onDeleteAccountData();
                } finally {
                  setDeleting(false);
                }
              }}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-medium"
            >
              {deleting ? 'Deleting...' : 'Yes, Delete Everything'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteAccount(false)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-medium"
            >
              Keep My Account
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
