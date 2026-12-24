import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Bell,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Mic,
  Moon,
  PhoneCall,
  Send,
  Share2,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Volume2,
} from 'lucide-react';
import { AcousticOrb } from './AcousticOrb.tsx';
import { Avatar } from './Avatar.tsx';
import { authFetch } from '../lib/firebase.ts';
import {
  SUPPORTED_LANGUAGES,
  getLanguageByCode,
  getLanguageFlag,
} from '../shared/languages.ts';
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
  onChangeLanguages?: (nativeLang: string, targetLang: string) => Promise<void>;
  onStartQuickBridge: (callType: 'voice' | 'video') => void;
  onStartQuickCompanion: () => void;
  onStartCompanionCall?: (params: {
    phoneNumber?: string;
    peerName: string;
    peerLanguage: string;
  }) => void;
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
  onChangeLanguages,
  onStartQuickBridge,
  onStartQuickCompanion,
  onStartCompanionCall,
  onShareRoomLink,
  onStartWebRtcCall,
  onStartContactBridge,
  onNavigate,
}: DashboardScreenProps) {
  const [sharedLink, setSharedLink] = useState<string | null>(null);
  const [swapping, setSwapping] = useState(false);
  const [composerText, setComposerText] = useState('');
  const [translatingText, setTranslatingText] = useState(false);
  const [quickResult, setQuickResult] = useState<{
    original: string;
    translated: string;
    targetLang: string;
  } | null>(null);
  const [quickError, setQuickError] = useState<string | null>(null);
  const [copiedQuick, setCopiedQuick] = useState(false);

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

  async function handleQuickSend(e: React.FormEvent) {
    e.preventDefault();
    const raw = composerText.trim();
    if (!raw || translatingText) return;

    // If user entered a phone number, launch phone companion translator directly
    const isPhone = /^[+\d\s\-()*#]{5,}$/.test(raw) && /\d{4,}/.test(raw);
    if (isPhone && onStartCompanionCall) {
      const sanitized = raw.replace(/[^+\d*#]/g, '');
      onStartCompanionCall({
        phoneNumber: sanitized,
        peerName: sanitized,
        peerLanguage: userProfile.targetLanguage,
      });
      setComposerText('');
      return;
    }

    setTranslatingText(true);
    setQuickError(null);
    try {
      const effectiveTarget =
        userProfile.targetLanguage === 'auto'
          ? userProfile.nativeLanguage === 'en'
            ? 'ta'
            : 'en'
          : userProfile.targetLanguage;
      const res = await authFetch('/api/translate-text', {
        method: 'POST',
        body: JSON.stringify({
          text: raw,
          sourceLang: userProfile.nativeLanguage,
          targetLang: effectiveTarget,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Unable to translate message.');
      setQuickResult({
        original: raw,
        translated: json.translatedText || raw,
        targetLang: effectiveTarget,
      });
      setComposerText('');
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : 'Unable to translate right now.');
    } finally {
      setTranslatingText(false);
    }
  }

  function speakQuickTranslation(text: string, langCode: string) {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = getLanguageByCode(langCode).bcp47;
      window.speechSynthesis.speak(utter);
    } catch {
      // ignore speech synthesis restriction
    }
  }

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Primary Stage matching Screen 2 ("Call Translator") */}
        <section className="lg:col-span-7 flex flex-col items-center text-center space-y-6 pt-1 sm:pt-3">
          <div className="space-y-1.5">
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
              Say something. I&apos;ll translate it instantly.
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-sky-600 dark:text-sky-400 [text-wrap:balance]">
              Speak Now, I&apos;m Listening...
            </h1>
          </div>

          {/* Center Glowing Cobalt Acoustic Orb (tap to launch live translator) */}
          <div className="py-1">
            <AcousticOrb
              size="lg"
              active
              onClick={onStartQuickCompanion}
              ariaLabel="Start Call Translator"
            />
          </div>

          {/* Twin Glass Quick Actions matching "Camera" & "AI Voice" */}
          <div className="w-full max-w-md grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onStartQuickBridge('video')}
              className="min-h-[48px] px-4 py-2.5 rounded-full tb-glass-card hover:border-sky-400/50 text-slate-900 dark:text-white text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="w-7 h-7 rounded-full tb-cobalt-btn text-white flex items-center justify-center shrink-0">
                <Camera className="w-3.5 h-3.5" />
              </span>
              <span>Camera</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('voice-profiles')}
              className="min-h-[48px] px-4 py-2.5 rounded-full tb-glass-card hover:border-sky-400/50 text-slate-900 dark:text-white text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2.5 transition-colors cursor-pointer whitespace-nowrap"
            >
              <span className="w-7 h-7 rounded-full tb-cobalt-btn text-white flex items-center justify-center shrink-0">
                <Mic className="w-3.5 h-3.5" />
              </span>
              <span>AI Voice</span>
            </button>
          </div>

          {/* Frosted Bottom Card: Language Pair + Instant Phrase/Dial Composer */}
          <div className="w-full max-w-md tb-glass-card rounded-3xl p-4 sm:p-5 text-left space-y-4">
            {/* Language Switcher Row: [From v] (Swap) [To v] */}
            <div className="flex items-center gap-2 bg-slate-100/90 dark:bg-[#06132b]/85 border border-slate-200 dark:border-blue-400/20 rounded-full p-1.5">
              <div className="relative flex-1 min-w-0">
                <select
                  aria-label="Your spoken language"
                  value={userProfile.nativeLanguage}
                  onChange={(e) => {
                    if (onChangeLanguages) {
                      void onChangeLanguages(e.target.value, userProfile.targetLanguage);
                    } else {
                      onNavigate('languages');
                    }
                  }}
                  className="w-full min-h-[38px] pl-3 pr-7 rounded-full bg-transparent text-xs sm:text-sm font-medium text-slate-900 dark:text-white appearance-none cursor-pointer truncate focus:outline-none"
                >
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code} className="bg-white dark:bg-[#071633] text-slate-900 dark:text-white">
                      {getLanguageFlag(l.code)} {l.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
              </div>

              <button
                type="button"
                disabled={swapping}
                onClick={handleSwap}
                aria-label="Swap languages"
                className="w-9 h-9 rounded-full tb-cobalt-btn text-white flex items-center justify-center shrink-0 transition-transform active:scale-95 cursor-pointer"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>

              <div className="relative flex-1 min-w-0">
                <select
                  aria-label="Partner language"
                  value={userProfile.targetLanguage}
                  onChange={(e) => {
                    if (onChangeLanguages) {
                      void onChangeLanguages(userProfile.nativeLanguage, e.target.value);
                    } else {
                      onNavigate('languages');
                    }
                  }}
                  className="w-full min-h-[38px] pl-3 pr-7 rounded-full bg-transparent text-xs sm:text-sm font-medium text-slate-900 dark:text-white appearance-none cursor-pointer truncate focus:outline-none"
                >
                  <option value="auto" className="bg-white dark:bg-[#071633] text-slate-900 dark:text-white">
                    🌐 Auto-Detect
                  </option>
                  {SUPPORTED_LANGUAGES.map((l) => (
                    <option key={l.code} value={l.code} className="bg-white dark:bg-[#071633] text-slate-900 dark:text-white">
                      {getLanguageFlag(l.code)} {l.name}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 dark:text-slate-300 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
              </div>
            </div>

            {/* Output / Quick Preview Area */}
            <div className="min-h-[68px] px-1 flex flex-col justify-center space-y-1.5">
              {quickResult ? (
                <div className="space-y-1.5">
                  <p className="text-xs text-slate-500 dark:text-slate-400">{quickResult.original}</p>
                  <p className="text-sm font-medium text-slate-900 dark:text-white leading-snug">
                    {quickResult.translated}
                  </p>
                  <div className="flex items-center gap-3 pt-1 text-slate-500 dark:text-slate-300">
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(quickResult.translated);
                        setCopiedQuick(true);
                        window.setTimeout(() => setCopiedQuick(false), 2000);
                      }}
                      className="inline-flex items-center gap-1 text-[11px] hover:text-sky-400 cursor-pointer"
                    >
                      {copiedQuick ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedQuick ? 'Copied' : 'Copy'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => speakQuickTranslation(quickResult.translated, quickResult.targetLang)}
                      className="inline-flex items-center gap-1 text-[11px] hover:text-sky-400 cursor-pointer"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      <span>Speak</span>
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  Tap the glowing phone orb to translate a live call in your OG voice, or type a phrase or phone number below.
                </p>
              )}
              {quickError && <p className="text-xs text-red-500 dark:text-red-300">{quickError}</p>}
            </div>

            {/* Type message / phone number composer matching bottom input bar */}
            <form onSubmit={handleQuickSend} className="flex items-center gap-2">
              <input
                type="text"
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                placeholder="Type message or phone number..."
                className="flex-1 min-w-0 min-h-[44px] px-4 rounded-full bg-slate-100/90 dark:bg-[#051024]/90 border border-slate-200 dark:border-blue-400/20 text-xs sm:text-sm text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none focus:border-sky-400"
              />
              <button
                type="submit"
                disabled={translatingText || !composerText.trim()}
                aria-label="Translate or call"
                className="w-11 h-11 rounded-full tb-cobalt-btn disabled:opacity-50 text-white flex items-center justify-center shrink-0 transition-transform active:scale-95 cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </div>
        </section>

        {/* Right / Secondary Column: Phone Call Tools, Voice Mode & Quick Contacts */}
        <div className="lg:col-span-5 space-y-4">
          {/* Quick Call Shortcuts */}
          <div className="tb-glass-card rounded-3xl p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Phone & Internet Calls
              </h2>
              <button
                type="button"
                onClick={onStartQuickCompanion}
                className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap cursor-pointer"
              >
                Open Live Voice & Chat →
              </button>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
              <button
                type="button"
                onClick={() => onNavigate('contacts')}
                className="w-full text-left p-3.5 rounded-2xl bg-slate-50 dark:bg-[#06142e]/85 hover:bg-slate-100 dark:hover:bg-[#0b1f44] border border-slate-200 dark:border-blue-400/20 transition-colors flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-full bg-emerald-500/15 text-emerald-500 dark:text-emerald-400 flex items-center justify-center shrink-0">
                    <PhoneCall className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                      Dial a Phone Number
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      Auto-detects contact & caller language
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              <button
                type="button"
                onClick={handleShare}
                className="w-full text-left p-3.5 rounded-2xl bg-slate-50 dark:bg-[#06142e]/85 hover:bg-slate-100 dark:hover:bg-[#0b1f44] border border-slate-200 dark:border-blue-400/20 transition-colors flex items-center justify-between gap-3 cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-9 h-9 rounded-full bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                    {sharedLink ? <Check className="w-4 h-4 text-emerald-400" /> : <Share2 className="w-4 h-4" />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                      {sharedLink ? 'Call Link Copied!' : 'Send Free Call Link'}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      Share via WhatsApp or SMS for direct calls
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
              </button>
            </div>

            {sharedLink && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-500/30 flex items-center justify-between gap-2 text-[11px] text-emerald-800 dark:text-emerald-200">
                <span className="truncate font-mono">{sharedLink}</span>
                <Copy className="w-3.5 h-3.5 shrink-0" />
              </div>
            )}

            {/* Quiet unboxed summary strip */}
            <div className="pt-2 border-t border-slate-200 dark:border-blue-400/15 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <button
                type="button"
                onClick={() => onNavigate('voice-profiles')}
                className="hover:text-sky-400 transition-colors cursor-pointer"
              >
                {userProfile.voiceMode === 'mirror'
                  ? activeVoice
                    ? `OG Voice (${activeVoice.detectedPitchHz} Hz)`
                    : 'OG Voice Mirror On'
                  : `Studio (${userProfile.matchedPresetVoice})`}
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className="font-mono tabular-nums hover:text-sky-400 transition-colors cursor-pointer"
              >
                {calls.length} {calls.length === 1 ? 'Call' : 'Calls'} Saved
              </button>
              <span aria-hidden="true">·</span>
              <span>
                {nativeLang.name} ↔ {targetLang.code === 'auto' ? 'Auto' : targetLang.name}
              </span>
            </div>
          </div>

          {/* Online Friends & Favorites */}
          <div className="tb-glass-card rounded-3xl p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {remotePeers.length > 0 ? `Online Friends (${remotePeers.length})` : 'Quick Contacts'}
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('contacts')}
                className="text-xs font-medium text-sky-600 dark:text-sky-400 hover:underline whitespace-nowrap cursor-pointer"
              >
                See All
              </button>
            </div>

            {remotePeers.length > 0 ? (
              <div className="divide-y divide-slate-100 dark:divide-blue-400/15">
                {remotePeers.map((peer) => (
                  <div key={peer.clientId} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={peer.avatarUrl} name={peer.displayName} />
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-medium text-slate-900 dark:text-white truncate">
                          {peer.displayName}
                        </p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Speaks {getLanguageByCode(peer.nativeLanguage).name}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={peer.inCall}
                      onClick={() => onStartWebRtcCall(peer, 'voice')}
                      className="min-h-[38px] px-4 py-1.5 rounded-full tb-cobalt-btn disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {peer.inCall ? 'Busy' : 'Call'}
                    </button>
                  </div>
                ))}
              </div>
            ) : favoriteContacts.length > 0 ? (
              <div className="divide-y divide-slate-100 dark:divide-blue-400/15">
                {favoriteContacts.map((c) => (
                  <div key={c.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar src={c.avatarUrl} name={c.name} />
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-medium text-slate-900 dark:text-white truncate">{c.name}</p>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Speaks {getLanguageByCode(c.nativeLanguage).name}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onStartContactBridge(c, 'voice')}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-full border border-slate-200 dark:border-blue-400/25 hover:bg-slate-100 dark:hover:bg-[#0e2249] text-xs font-medium text-slate-800 dark:text-slate-100 inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Translate</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Import or add phone contacts to auto-detect who calls you and match their language automatically.
              </p>
            )}
          </div>
        </div>
      </div>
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
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
          Simple monthly options. No real payment card is charged inside this preview.
        </p>
      </div>

      {confirmationNote && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300">
          {confirmationNote}
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-5">
        {PLANS.map((plan) => {
          const active = currentPlan === plan.id;
          return (
            <div
              key={plan.id}
              className={`p-5 sm:p-6 rounded-3xl border flex flex-col justify-between space-y-6 ${
                active
                  ? 'border-sky-500 bg-white dark:bg-[#0c214a]/85'
                  : 'border-slate-200 dark:border-blue-400/20 bg-white dark:bg-[#091834]/75'
              }`}
            >
              <div className="space-y-4">
                <div>
                  <p className="text-xs text-slate-500 dark:text-slate-300">{plan.audience}</p>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white mt-1">{plan.name}</h2>
                  <p className="text-2xl font-display font-bold font-mono tabular-nums text-sky-600 dark:text-sky-400 mt-2">
                    {plan.price}
                  </p>
                </div>

                <dl className="space-y-2.5 pt-4 border-t border-slate-100 dark:border-blue-400/15 text-xs">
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
                className={`w-full min-h-[44px] px-4 py-2.5 rounded-full text-sm font-semibold inline-flex items-center justify-center gap-2 transition-all ${
                  active
                    ? 'bg-slate-100 dark:bg-[#06132b] text-slate-500 dark:text-slate-400 cursor-default border border-slate-200 dark:border-blue-400/20'
                    : 'tb-cobalt-btn text-white cursor-pointer'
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
  onOpenPlans?: () => void;
  onDeleteAccountData: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function SettingsPrivacyScreen({
  settings,
  nativeLanguage,
  darkMode,
  onToggleDarkMode,
  onUpdateSetting,
  onOpenPlans,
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
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
          Simple controls for sound quality, privacy, and how normal phone calls work.
        </p>
      </div>

      {/* Appearance & Account Info */}
      <div className="p-4 sm:p-5 rounded-3xl tb-glass-card flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">Screen Theme & Account</p>
          <p className="text-xs text-slate-500 dark:text-slate-300 truncate">
            Signed in as {settings.email}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {onOpenPlans && (
            <button
              type="button"
              onClick={onOpenPlans}
              className="min-h-[44px] px-4 py-2 rounded-full border border-slate-200 dark:border-blue-400/25 text-xs font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#0e2249] whitespace-nowrap"
            >
              Plan: {settings.planTier.toUpperCase()}
            </button>
          )}
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="min-h-[44px] px-4 py-2 rounded-full border border-slate-200 dark:border-blue-400/25 text-xs font-medium inline-flex items-center gap-2 hover:bg-slate-50 dark:hover:bg-[#0e2249] whitespace-nowrap"
          >
            {darkMode ? <Sun className="w-4 h-4 text-sky-400" /> : <Moon className="w-4 h-4" />}
            <span>{darkMode ? 'Daylight Theme' : 'Midnight Blue Theme'}</span>
          </button>
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[44px] px-4 py-2 rounded-full border border-slate-200 dark:border-blue-400/25 text-xs font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#0e2249] whitespace-nowrap"
          >
            Sign Out
          </button>
        </div>
      </div>

      {/* Sound & Privacy Toggles */}
      <div className="divide-y divide-slate-100 dark:divide-blue-400/15 rounded-3xl tb-glass-card overflow-hidden">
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
                className={`min-h-[40px] px-5 py-1.5 rounded-full text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  val
                    ? 'tb-cobalt-btn text-white'
                    : 'bg-slate-100 dark:bg-[#06132b] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-blue-400/20'
                }`}
              >
                {val ? 'On' : 'Off'}
              </button>
            </div>
          );
        })}
      </div>

      {/* Incoming SIM Call Auto-Popup & Alerts */}
      <div className="p-4 sm:p-5 rounded-3xl tb-glass-card space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <Bell className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
            <div className="space-y-1 min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Incoming SIM Call Auto-Popup
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Automatically pop up the live translator screen when an incoming call rings via Carrier Call Forwarding or the Android app bridge.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={notifPermission === 'granted' || notifPermission === 'unsupported'}
            onClick={handleEnableNotifications}
            className={`min-h-[44px] px-4 py-2 rounded-full text-xs font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors ${
              notifPermission === 'granted'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30'
                : notifPermission === 'denied'
                  ? 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-500/30'
                  : 'tb-cobalt-btn text-white cursor-pointer'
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

        <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-[#051024]/85 border border-slate-200 dark:border-blue-400/20 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-800 dark:text-slate-100">
              1. Carrier / Twilio Auto-Popup URL (Works Immediately in Browser)
            </p>
            {personalWebhookUrl && (
              <button
                type="button"
                onClick={handleCopyWebhook}
                className="min-h-[34px] px-3 py-1 rounded-full bg-white dark:bg-[#0b1f44] border border-slate-200 dark:border-blue-400/25 text-[11px] font-medium text-slate-700 dark:text-slate-100 inline-flex items-center gap-1.5"
              >
                {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedWebhook ? 'Copied' : 'Copy URL'}</span>
              </button>
            )}
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
            Forward missed or incoming mobile calls to your Twilio / SIP number configured with this Voice Webhook. When someone calls (e.g., from North India speaking Hindi), TalkBridge pops up automatically and translates both voices live:
          </p>
          <p className="font-mono text-[11px] text-slate-900 dark:text-sky-200 break-all bg-white dark:bg-[#030b1d] p-2.5 rounded-xl border border-slate-200 dark:border-blue-400/15">
            {personalWebhookUrl || 'Loading your personal webhook URL...'}
          </p>
        </div>

        <div className="flex items-start gap-3 pt-1">
          <Smartphone className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
          <div className="space-y-1 min-w-0">
            <p className="text-xs font-semibold text-slate-900 dark:text-white">
              2. Direct Android SIM Ring Detection (Installed App Only)
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Regular mobile web browsers cannot detect cellular SIM rings directly for security. For offline SIM ring detection on Android, compile the Capacitor native service in <code className="font-mono text-[11px] px-1 py-0.5 rounded bg-slate-100 dark:bg-[#06132b]">/native/android/</code> into an APK.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setShowAdvancedTelephony((s) => !s)}
          className="pt-1 text-xs font-medium text-sky-600 dark:text-sky-400 inline-flex items-center gap-1 hover:underline"
        >
          <span>Advanced: Carrier Stream & Endpoint Details</span>
          {showAdvancedTelephony ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {showAdvancedTelephony && telephony && (
          <dl className="pt-3 border-t border-slate-100 dark:border-blue-400/15 space-y-2 text-xs">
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
      <div className="p-5 sm:p-6 rounded-3xl tb-glass-card border-red-200 dark:border-red-500/30 space-y-4">
        <div className="flex items-start gap-3">
          <ShieldCheck className="w-5 h-5 text-red-500 dark:text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Delete My Account & Data
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Permanently erase your saved voice profile, contacts, and call history.
            </p>
          </div>
        </div>

        {!confirmDeleteAccount ? (
          <button
            type="button"
            onClick={() => setConfirmDeleteAccount(true)}
            className="min-h-[44px] px-5 py-2 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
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
              className="min-h-[44px] px-5 py-2 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-semibold"
            >
              {deleting ? 'Deleting...' : 'Yes, Delete Everything'}
            </button>
            <button
              type="button"
              onClick={() => setConfirmDeleteAccount(false)}
              className="min-h-[44px] px-5 py-2 rounded-full border border-slate-200 dark:border-blue-400/25 text-xs font-medium"
            >
              Keep My Account
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
