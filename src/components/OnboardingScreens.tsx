import { useState } from 'react';
import { ArrowRight, Check, Globe, Mic, ShieldCheck, Volume2 } from 'lucide-react';
import { SUPPORTED_LANGUAGES, getLanguageByCode } from '../shared/languages.ts';

interface SplashScreenProps {
  onContinue: () => void;
  isAuthenticated: boolean;
}

export function SplashScreen({ onContinue, isAuthenticated }: SplashScreenProps) {
  const [heroError, setHeroError] = useState(false);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      <header className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-4 sm:py-5 flex items-center justify-between gap-4 sm:gap-8 border-b border-slate-200 dark:border-slate-800">
        <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
          TalkBridge AI
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-400">
          <a href="#how-it-works" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            How It Works
          </a>
          <a href="#your-voice" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Your Voice
          </a>
          <a href="#privacy" className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
            Privacy
          </a>
        </nav>
        <button
          type="button"
          onClick={onContinue}
          className="min-h-[44px] px-4 sm:px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium transition-colors whitespace-nowrap shrink-0"
        >
          {isAuthenticated ? 'Open App' : 'Sign In'}
        </button>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 lg:py-20 grid lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
        <div className="lg:col-span-6 flex flex-col justify-between space-y-6 sm:space-y-8">
          <div className="space-y-4 sm:space-y-5">
            <p className="text-xs font-medium text-blue-600 dark:text-blue-400">
              Tamil ↔ English & 16 Languages · Phone & Internet Calls
            </p>
            <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white [text-wrap:balance] leading-[1.1]">
              Speak in your language. They hear it in theirs.
            </h1>
            <p className="text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
              Have natural phone conversations across different languages. You speak Tamil, your friend hears English in a voice that sounds like you—and you hear their reply in Tamil with live subtitles.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={onContinue}
              className="min-h-[48px] px-6 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-medium text-sm inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <span>{isAuthenticated ? 'Go to Home' : 'Start Free with Google'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div id="how-it-works" className="pt-6 border-t border-slate-200 dark:border-slate-800 grid sm:grid-cols-3 gap-6">
            <div>
              <p className="text-sm font-semibold text-slate-900 dark:text-white">1. Works on Any Call</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Use with normal speakerphone calls, shared call links, or in-person chats.
              </p>
            </div>
            <div id="your-voice">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">2. Sounds Like You</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Preserves your natural tone and warmth with your permission only.
              </p>
            </div>
            <div id="privacy">
              <p className="text-sm font-semibold text-slate-900 dark:text-white">3. Private by Default</p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Calls are not recorded unless you choose to save written subtitles.
              </p>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 flex">
          <div className="relative w-full min-h-[300px] sm:min-h-[340px] rounded-2xl overflow-hidden border border-slate-200 dark:border-slate-800 bg-slate-200 dark:bg-slate-900">
            {!heroError ? (
              <img
                src="/src/assets/images/splash_acoustic_hero_1797959326039.jpg"
                alt="Friendly voice translation studio microphone"
                referrerPolicy="no-referrer"
                onError={() => setHeroError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center p-8 text-center">
                <Volume2 className="w-10 h-10 text-blue-600 mb-3" />
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                  Instant Voice Translation Calls
                </p>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 p-5 sm:p-6 bg-gradient-to-t from-slate-950/90 via-slate-950/55 to-transparent text-white">
              <p className="text-xs text-slate-300">Live Conversation Example</p>
              <p className="text-sm font-medium mt-1">
                You say: “வணக்கம், இப்போது பேசலாமா?” → They hear: “Hello, can we talk now?”
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

interface AuthScreenProps {
  onSignIn: () => Promise<void>;
  onBack: () => void;
  authError: string | null;
  loading: boolean;
}

export function AuthScreen({ onSignIn, onBack, authError, loading }: AuthScreenProps) {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col justify-center px-4 sm:px-6 py-10">
      <div className="max-w-md w-full mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="space-y-2">
          <button
            type="button"
            onClick={onBack}
            className="text-xs font-medium text-slate-500 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
          >
            ← Back
          </button>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Sign in to TalkBridge AI
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Save your preferred languages, contacts, voice setup, and call subtitles across devices.
          </p>
        </div>

        <div className="space-y-3 py-3 border-y border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>Your calls are private and never audio-recorded without permission.</span>
          </div>
          <div className="flex items-start gap-2.5">
            <Mic className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <span>You can delete your voice sample or account anytime with one tap.</span>
          </div>
        </div>

        {authError && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300"
          >
            {authError}
          </div>
        )}

        <button
          type="button"
          onClick={onSignIn}
          disabled={loading}
          className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium transition-colors flex items-center justify-center gap-2"
        >
          <span>{loading ? 'Signing in...' : 'Continue with Google'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

interface LanguageSelectionScreenProps {
  nativeLanguage: string;
  targetLanguage: string;
  autoDetectSource: boolean;
  onSave: (nativeLang: string, targetLang: string, autoDetect: boolean) => Promise<void>;
  saving: boolean;
}

export function LanguageSelectionScreen({
  nativeLanguage,
  targetLanguage,
  autoDetectSource,
  onSave,
  saving,
}: LanguageSelectionScreenProps) {
  const [selectedNative, setSelectedNative] = useState(nativeLanguage);
  const [selectedTarget, setSelectedTarget] = useState(targetLanguage);
  const [autoDetect, setAutoDetect] = useState(autoDetectSource);
  const [mode, setMode] = useState<'native' | 'target'>('native');

  const nativeObj = getLanguageByCode(selectedNative);
  const targetObj = getLanguageByCode(selectedTarget);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            Choose Your Languages
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Tap “I Speak” or “They Speak” below, then pick the languages you want to translate between.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setSelectedNative('ta');
            setSelectedTarget('en');
          }}
          className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
        >
          Quick Set: Tamil ↔ English
        </button>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => setMode('native')}
          className={`text-left p-5 rounded-2xl border transition-colors ${
            mode === 'native'
              ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/20'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>1. I Speak (My Language)</span>
            <Globe className="w-4 h-4" />
          </div>
          <p className="text-lg font-semibold text-slate-900 dark:text-white mt-2">
            {nativeObj.name} · {nativeObj.nativeName}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{nativeObj.region}</p>
        </button>

        <button
          type="button"
          onClick={() => setMode('target')}
          className={`text-left p-5 rounded-2xl border transition-colors ${
            mode === 'target'
              ? 'border-blue-600 bg-blue-50/40 dark:bg-blue-950/20'
              : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span>2. They Speak (Partner’s Language)</span>
            <Globe className="w-4 h-4" />
          </div>
          <p className="text-lg font-semibold text-slate-900 dark:text-white mt-2">
            {targetObj.name} · {targetObj.nativeName}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{targetObj.region}</p>
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
        <div>
          <p className="text-sm font-medium text-slate-900 dark:text-white">
            Detect Spoken Language Automatically
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Helpful if you sometimes mix words from both languages during a call.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={autoDetect}
          onClick={() => setAutoDetect((v) => !v)}
          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
            autoDetect
              ? 'bg-blue-600 text-white'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          {autoDetect ? 'Auto On' : 'Manual Only'}
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {SUPPORTED_LANGUAGES.map((lang) => {
          const active = mode === 'native' ? selectedNative === lang.code : selectedTarget === lang.code;
          return (
            <button
              key={lang.code}
              type="button"
              onClick={() => {
                if (mode === 'native') setSelectedNative(lang.code);
                else setSelectedTarget(lang.code);
              }}
              className={`min-h-[72px] p-3.5 rounded-xl border text-left transition-colors flex flex-col justify-between ${
                active
                  ? 'border-blue-600 bg-blue-50/50 dark:bg-blue-950/30'
                  : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {lang.name}
                </span>
                {active && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {lang.nativeName}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex justify-end pt-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => onSave(selectedNative, selectedTarget, autoDetect)}
          className="w-full sm:w-auto min-h-[48px] px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-sm font-medium transition-colors whitespace-nowrap"
        >
          {saving ? 'Saving...' : 'Save Languages'}
        </button>
      </div>
    </div>
  );
}
