export interface SupportedLanguage {
  code: string;
  bcp47: string;
  name: string;
  nativeName: string;
  region: string;
  sampleEnrollmentPhrase: string;
}

export const SUPPORTED_LANGUAGES: SupportedLanguage[] = [
  {
    code: 'ta',
    bcp47: 'ta-IN',
    name: 'Tamil',
    nativeName: 'தமிழ்',
    region: 'India / Sri Lanka / Singapore',
    sampleEnrollmentPhrase: 'வணக்கம், நான் டாக் பிரிட்ஜ் மூலம் இயல்பாகப் பேசுகிறேன். எனது குரல் அடையாளத்தை பதிவு செய்ய அனுமதிக்கிறேன்.',
  },
  {
    code: 'en',
    bcp47: 'en-US',
    name: 'English',
    nativeName: 'English',
    region: 'Global',
    sampleEnrollmentPhrase: 'Hello, I am speaking naturally on TalkBridge AI and I consent to creating my authorized voice profile.',
  },
  {
    code: 'hi',
    bcp47: 'hi-IN',
    name: 'Hindi',
    nativeName: 'हिन्दी',
    region: 'India',
    sampleEnrollmentPhrase: 'नमस्ते, मैं टॉकब्रिज पर स्वाभाविक रूप से बात कर रहा हूँ और अपनी आवाज़ प्रोफ़ाइल बनाने की अनुमति देता हूँ।',
  },
  {
    code: 'te',
    bcp47: 'te-IN',
    name: 'Telugu',
    nativeName: 'తెలుగు',
    region: 'India',
    sampleEnrollmentPhrase: 'నమస్కారం, నేను టాక్‌బ్రిడ్జ్ ద్వారా సహజంగా మాట్లాడుతున్నాను మరియు నా వాయిస్ ప్రొఫైల్ కోసం అనుమతి ఇస్తున్నాను.',
  },
  {
    code: 'ml',
    bcp47: 'ml-IN',
    name: 'Malayalam',
    nativeName: 'മലയാളം',
    region: 'India',
    sampleEnrollmentPhrase: 'നമസ്കാരം, ഞാൻ ടോക്ക്ബ്രിഡ്ജിലൂടെ സ്വാഭാവികമായി സംസാരിക്കുന്നു, എന്റെ ശബ്ദ പ്രൊഫൈലിന് അനുമതി നൽകുന്നു.',
  },
  {
    code: 'kn',
    bcp47: 'kn-IN',
    name: 'Kannada',
    nativeName: 'ಕನ್ನಡ',
    region: 'India',
    sampleEnrollmentPhrase: 'ನಮಸ್ಕಾರ, ನಾನು ಟಾಕ್‌ಬ್ರಿಡ್ಜ್ ಮೂಲಕ ಸಹಜವಾಗಿ ಮಾತನಾಡುತ್ತಿದ್ದೇನೆ ಮತ್ತು ನನ್ನ ಧ್ವನಿ ಪ್ರೊಫೈಲ್‌ಗೆ ಒಪ್ಪಿಗೆ ನೀಡುತ್ತೇನೆ.',
  },
  {
    code: 'bn',
    bcp47: 'bn-IN',
    name: 'Bengali',
    nativeName: 'বাংলা',
    region: 'India / Bangladesh',
    sampleEnrollmentPhrase: 'নমস্কার, আমি টকব্রিজে স্বাভাবিকভাবে কথা বলছি এবং আমার ভয়েস প্রোফাইল তৈরির অনুমতি দিচ্ছি।',
  },
  {
    code: 'ja',
    bcp47: 'ja-JP',
    name: 'Japanese',
    nativeName: '日本語',
    region: 'Japan',
    sampleEnrollmentPhrase: 'こんにちは。私はTalkBridgeで自然に話しており、音声プロファイルの作成に同意します。',
  },
  {
    code: 'zh',
    bcp47: 'zh-CN',
    name: 'Chinese',
    nativeName: '中文',
    region: 'China / Global',
    sampleEnrollmentPhrase: '你好，我正在使用 TalkBridge 自然地说话，并授权创建我的声音配置文件。',
  },
  {
    code: 'ar',
    bcp47: 'ar-SA',
    name: 'Arabic',
    nativeName: 'العربية',
    region: 'Middle East / North Africa',
    sampleEnrollmentPhrase: 'مرحباً، أتحدث بشكل طبيعي عبر توك بريدج وأوافق على إنشاء ملفي الصوتي المعتمد.',
  },
  {
    code: 'fr',
    bcp47: 'fr-FR',
    name: 'French',
    nativeName: 'Français',
    region: 'France / Canada',
    sampleEnrollmentPhrase: 'Bonjour, je parle naturellement sur TalkBridge et je consens à la création de mon profil vocal.',
  },
  {
    code: 'de',
    bcp47: 'de-DE',
    name: 'German',
    nativeName: 'Deutsch',
    region: 'Germany / Austria / Switzerland',
    sampleEnrollmentPhrase: 'Hallo, ich spreche natürlich über TalkBridge und stimme der Erstellung meines Stimmprofils zu.',
  },
  {
    code: 'es',
    bcp47: 'es-ES',
    name: 'Spanish',
    nativeName: 'Español',
    region: 'Spain / Latin America',
    sampleEnrollmentPhrase: 'Hola, hablo de forma natural en TalkBridge y autorizo la creación de mi perfil de voz.',
  },
  {
    code: 'pt',
    bcp47: 'pt-BR',
    name: 'Portuguese',
    nativeName: 'Português',
    region: 'Brazil / Portugal',
    sampleEnrollmentPhrase: 'Olá, estou falando naturalmente no TalkBridge e autorizo a criação do meu perfil de voz.',
  },
  {
    code: 'ru',
    bcp47: 'ru-RU',
    name: 'Russian',
    nativeName: 'Русский',
    region: 'Eastern Europe / Central Asia',
    sampleEnrollmentPhrase: 'Здравствуйте, я говорю естественно в TalkBridge и даю согласие на создание моего голосового профиля.',
  },
  {
    code: 'ko',
    bcp47: 'ko-KR',
    name: 'Korean',
    nativeName: '한국어',
    region: 'South Korea',
    sampleEnrollmentPhrase: '안녕하세요, 저는 TalkBridge에서 자연스럽게 말하고 있으며 음성 프로필 생성에 동의합니다.',
  },
];

export const AUTO_DETECT_LANGUAGE: SupportedLanguage = {
  code: 'auto',
  bcp47: 'en-US',
  name: 'Auto-Detect',
  nativeName: 'Replies in Their Language',
  region: 'Any Language',
  sampleEnrollmentPhrase:
    'Hello, I am speaking naturally on TalkBridge AI.',
};

export function getLanguageByCode(code: string): SupportedLanguage {
  if (code === 'auto') return AUTO_DETECT_LANGUAGE;
  return (
    SUPPORTED_LANGUAGES.find((l) => l.code === code) ?? SUPPORTED_LANGUAGES[0]
  );
}

const LANGUAGE_FLAGS: Record<string, string> = {
  ta: '🇮🇳',
  hi: '🇮🇳',
  te: '🇮🇳',
  ml: '🇮🇳',
  kn: '🇮🇳',
  bn: '🇮🇳',
  en: '🇺🇸',
  ja: '🇯🇵',
  zh: '🇨🇳',
  ar: '🇸🇦',
  fr: '🇫🇷',
  de: '🇩🇪',
  es: '🇪🇸',
  pt: '🇧🇷',
  ru: '🇷🇺',
  ko: '🇰🇷',
  auto: '🌐',
};

export function getLanguageFlag(code: string): string {
  return LANGUAGE_FLAGS[code] ?? '🌐';
}

