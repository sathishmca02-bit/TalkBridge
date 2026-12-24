import { useState } from 'react';
import { ArrowRight, Check, Globe, Mic, ShieldCheck } from 'lucide-react';
import { AcousticOrb } from './AcousticOrb.tsx';
import { SUPPORTED_LANGUAGES, getLanguageByCode, getLanguageFlag } from '../shared/languages.ts';

interface SplashScreenProps {
  onContinue: () => void;
  isAuthenticated: boolean;
}

export function SplashScreen({ onContinue, isAuthenticated }: SplashScreenProps) {
  return (
    <div className="min-h-[100dvh] tb-app-bg text-slate-900 dark:text-white flex flex-col">
      {/* Compact 3-zone top bar */}
      <header className="max-w-6xl w-full mx-auto px-4 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-8 border-b border-slate-200/70 dark:border-blue-400/15">
        <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0 text-slate-900 dark:text-white">
          TalkBridge AI
        </span>
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
          <a href="#how-it-works" className="hover:text-sky-600 dark:hover:text-sky-300 transition-colors whitespace-nowrap shrink-0">
            Call Translator
          </a>
          <a href="#your-voice" className="hover:text-sky-600 dark:hover:text-sky-300 transition-colors whitespace-nowrap shrink-0">
            OG Voice
          </a>
          <a href="#privacy" className="hover:text-sky-600 dark:hover:text-sky-300 transition-colors whitespace-nowrap shrink-0">
            Privacy
          </a>
        </nav>
        <button
          type="button"
          onClick={onContinue}
          className="min-h-[40px] px-5 py-2 rounded-full tb-cobalt-btn text-white text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isAuthenticated ? 'Open App' : 'Log In'}
        </button>
      </header>

      {/* Hero matching Screen 1 (centered luminous orb + "Translate Calls & Voices Instantly" + Sign Up / Log In) */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-8 sm:py-12 lg:py-16 grid lg:grid-cols-12 gap-10 lg:gap-12 items-center">
        <div className="lg:col-span-6 flex flex-col items-center lg:items-start text-center lg:text-left space-y-7">
          <div className="pt-2">
            <AcousticOrb size="lg" active onClick={onContinue} ariaLabel="Launch voice call translator" />
          </div>

          <div className="space-y-4 max-w-md">
            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight [text-wrap:balance] leading-[1.12] text-slate-900 dark:text-white">
              <span className="text-sky-500 dark:text-sky-400">Translate</span>
              <br />
              Calls & Voices
              <br />
              Instantly
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
              Translate calls & voices instantly, anywhere and anytime with ease and confidence.
            </p>
          </div>

          {/* Primary Sign Up & Log In stacked rounded buttons matching reference UI */}
          <div className="w-full max-w-sm space-y-3 pt-1">
            <button
              type="button"
              onClick={onContinue}
              className="w-full min-h-[50px] px-6 py-3 rounded-full tb-cobalt-btn text-white font-semibold text-sm flex items-center justify-center gap-2 transition-all active:scale-[0.99] cursor-pointer"
            >
              <span>{isAuthenticated ? 'Open Call Translator' : 'Sign Up'}</span>
              <ArrowRight className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={onContinue}
              className="w-full min-h-[50px] px-6 py-3 rounded-full border border-slate-300 dark:border-blue-400/35 bg-white/80 dark:bg-[#071634]/75 hover:bg-slate-100 dark:hover:bg-[#0c214b]/85 text-slate-800 dark:text-slate-100 font-medium text-sm flex items-center justify-center transition-colors cursor-pointer"
            >
              <span>{isAuthenticated ? 'Switch Account' : 'Log In'}</span>
            </button>
          </div>
        </div>

        {/* Desktop Preview & Key Capabilities (keeps desktop viewport balanced & informative) */}
        <div className="lg:col-span-6 space-y-5">
          <div className="tb-glass-card rounded-3xl p-6 sm:p-7 space-y-5">
            <div className="flex items-center justify-between gap-4 border-b border-slate-200 dark:border-blue-400/15 pb-4">
              <div>
                <p className="text-xs text-sky-600 dark:text-sky-400 font-medium">Live Call Example</p>
                <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white mt-0.5">
                  Both Speakers Keep Their Natural Voice
                </h2>
              </div>
            </div>

            <div className="space-y-3">
              <div className="ml-auto max-w-[85%] rounded-2xl rounded-tr-sm bg-blue-600/10 dark:bg-[#102956]/85 border border-blue-300/40 dark:border-blue-400/25 px-4 py-3 text-sm text-slate-800 dark:text-slate-100">
                <p className="text-[11px] text-sky-600 dark:text-sky-300 mb-1">You (Tamil · OG Voice)</p>
                <p>வணக்கம், நான் இப்போது டெல்லிக்கு வருகிறேன். சரியான வழி எது?</p>
              </div>
              <div className="max-w-[90%] rounded-2xl bg-slate-100/80 dark:bg-[#07152f]/70 border border-slate-200 dark:border-blue-400/15 px-4 py-3 text-sm text-slate-800 dark:text-slate-100">
                <p className="text-[11px] text-emerald-600 dark:text-emerald-300 mb-1">Caller (Hindi · Receiver OG Voice)</p>
                <p>बिल्कुल, स्टेशन यहाँ से बस दो गली आगे है।</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Translated for you: “Sure, the station is just two blocks ahead.”
                </p>
              </div>
            </div>

            <div id="how-it-works" className="grid sm:grid-cols-3 gap-4 pt-3 border-t border-slate-200 dark:border-blue-400/15">
              <div>
                <p className="text-xs font-semibold text-slate-900 dark:text-white">Normal Phone Calls</p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                  Auto-popup on incoming calls or dial any number directly.
                </p>
              </div>
              <div id="your-voice">
                <p className="text-xs font-semibold text-slate-900 dark:text-white">OG Voice Mirror</p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                  Preserves both your vocal tone and the caller’s voice.
                </p>
              </div>
              <div id="privacy">
                <p className="text-xs font-semibold text-slate-900 dark:text-white">16+ Languages</p>
                <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1">
                  Auto-detects Hindi, Tamil, English, Spanish, French & more.
                </p>
              </div>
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
    <div className="min-h-[100dvh] tb-app-bg flex flex-col justify-center px-4 sm:px-6 py-10">
      <div className="max-w-md w-full mx-auto tb-glass-card rounded-3xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col items-center text-center space-y-4">
          <div className="w-full flex items-center justify-start">
            <button
              type="button"
              onClick={onBack}
              className="min-h-[36px] px-2 text-xs font-medium text-slate-500 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white transition-colors"
            >
              ← Back
            </button>
          </div>

          <AcousticOrb size="md" active />

          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              Sign in to TalkBridge AI
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Save your languages, phone contacts, OG voice sample, and live subtitles across devices.
            </p>
          </div>
        </div>

        <div className="space-y-3 py-4 border-y border-slate-200 dark:border-blue-400/15 text-xs text-slate-600 dark:text-slate-300">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-sky-500 dark:text-sky-400 shrink-0 mt-0.5" />
            <span>Your calls stay private and are never audio-recorded without permission.</span>
          </div>
          <div className="flex items-start gap-2.5">
            <Mic className="w-4 h-4 text-sky-500 dark:text-sky-400 shrink-0 mt-0.5" />
            <span>Delete your voice profile or account data anytime in one tap.</span>
          </div>
        </div>

        {authError && (
          <div
            role="alert"
            className="p-3 rounded-xl bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-500/30 text-xs text-red-700 dark:text-red-300"
          >
            {authError}
          </div>
        )}

        <button
          type="button"
          onClick={onSignIn}
          disabled={loading}
          className="w-full min-h-[50px] px-5 py-3 rounded-full tb-cobalt-btn disabled:opacity-60 text-white text-sm font-semibold transition-all flex items-center justify-center gap-2 cursor-pointer"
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
            Pick Your Call Languages
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            Choose what you speak and what they hear. Auto-Detect adapts instantly to any caller’s language.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setSelectedNative('ta');
            setSelectedTarget('auto');
            setAutoDetect(true);
          }}
          className="min-h-[44px] px-4 py-2 rounded-full border border-slate-200 dark:border-blue-400/25 bg-white dark:bg-[#091834]/80 hover:bg-slate-50 dark:hover:bg-[#0f2550] text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0"
        >
          Quick Set: Tamil ↔ Auto-Detect
        </button>
      </div>

      <div className="grid sm:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => setMode('native')}
          className={`text-left p-5 rounded-2xl border transition-colors ${
            mode === 'native'
              ? 'border-sky-500 bg-blue-50/60 dark:bg-[#0d2452]/90'
              : 'border-slate-200 dark:border-blue-400/20 bg-white dark:bg-[#091834]/75'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-300">
            <span>1. I Speak (My Language)</span>
            <Globe className="w-4 h-4 text-sky-400" />
          </div>
          <p className="text-lg font-semibold text-slate-900 dark:text-white mt-2">
            {getLanguageFlag(nativeObj.code)} {nativeObj.name} · {nativeObj.nativeName}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{nativeObj.region}</p>
        </button>

        <button
          type="button"
          onClick={() => setMode('target')}
          className={`text-left p-5 rounded-2xl border transition-colors ${
            mode === 'target'
              ? 'border-sky-500 bg-blue-50/60 dark:bg-[#0d2452]/90'
              : 'border-slate-200 dark:border-blue-400/20 bg-white dark:bg-[#091834]/75'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-300">
            <span>2. They Speak (Partner’s Language)</span>
            <Globe className="w-4 h-4 text-sky-400" />
          </div>
          <p className="text-lg font-semibold text-slate-900 dark:text-white mt-2">
            {getLanguageFlag(targetObj.code)} {targetObj.name} · {targetObj.nativeName}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{targetObj.region}</p>
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-2xl tb-glass-card">
        <div>
          <p className="text-sm font-medium text-slate-900 dark:text-white">
            Detect Spoken Language Automatically
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-300">
            Automatically detects Hindi, English, Spanish, or any language the caller speaks.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={autoDetect}
          onClick={() => setAutoDetect((v) => !v)}
          className={`min-h-[44px] px-5 py-2 rounded-full text-xs font-semibold transition-all whitespace-nowrap shrink-0 ${
            autoDetect
              ? 'tb-cobalt-btn text-white'
              : 'bg-slate-100 dark:bg-[#0c2046] text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-blue-400/20'
          }`}
        >
          {autoDetect ? 'Auto On' : 'Manual Only'}
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {mode === 'target' && (
          <button
            type="button"
            onClick={() => setSelectedTarget('auto')}
            className={`min-h-[72px] p-3.5 rounded-2xl border text-left transition-colors flex flex-col justify-between ${
              selectedTarget === 'auto'
                ? 'border-sky-500 bg-blue-50/70 dark:bg-[#0d2452]/90'
                : 'border-slate-200 dark:border-blue-400/20 bg-white dark:bg-[#091834]/75 hover:border-sky-400/50'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                🌐 Auto-Detect
              </span>
              {selectedTarget === 'auto' && <Check className="w-4 h-4 text-sky-400 shrink-0" />}
            </div>
            <span className="text-xs text-slate-500 dark:text-slate-300 truncate">
              Matches caller
            </span>
          </button>
        )}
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
              className={`min-h-[72px] p-3.5 rounded-2xl border text-left transition-colors flex flex-col justify-between ${
                active
                  ? 'border-sky-500 bg-blue-50/70 dark:bg-[#0d2452]/90'
                  : 'border-slate-200 dark:border-blue-400/20 bg-white dark:bg-[#091834]/75 hover:border-sky-400/50'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                  {getLanguageFlag(lang.code)} {lang.name}
                </span>
                {active && <Check className="w-4 h-4 text-sky-400 shrink-0" />}
              </div>
              <span className="text-xs text-slate-500 dark:text-slate-300 truncate">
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
          className="w-full sm:w-auto min-h-[48px] px-7 py-2.5 rounded-full tb-cobalt-btn disabled:opacity-60 text-white text-sm font-semibold transition-all whitespace-nowrap cursor-pointer"
        >
          {saving ? 'Saving...' : 'Save Languages'}
        </button>
      </div>
    </div>
  );
}
