import 'dotenv/config';
import http from 'http';
import path from 'path';
import fs from 'fs';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { GoogleGenAI, Modality, type LiveServerMessage } from '@google/genai';
import { requireAuth, type AuthRequest } from './src/middleware/auth.ts';
import { verifyFirebaseToken } from './src/lib/firebase-admin.ts';
import { SUPPORTED_LANGUAGES, getLanguageByCode } from './src/shared/languages.ts';

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

// G.711 mu-law <-> Linear PCM helpers for PSTN / Twilio Media Streams (8kHz -> 16kHz / 24kHz -> 8kHz)
const MULAW_BIAS = 0x84;
function mulawByteToPcm16(uVal: number): number {
  let u = ~uVal & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let sample = ((mantissa << 3) + MULAW_BIAS) << exponent;
  sample -= MULAW_BIAS;
  return sign ? -sample : sample;
}

function pcm16ToMulawByte(sample: number): number {
  const sign = sample < 0 ? 0x80 : 0x00;
  let s = Math.min(32635, Math.abs(sample));
  s += MULAW_BIAS;
  let exponent = 7;
  for (let expMask = 0x4000; (s & expMask) === 0 && exponent > 0; exponent--, expMask >>= 1) {
    // find highest set bit
  }
  const mantissa = (s >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

function mulaw8kToPcm16kBase64(mulawBase64: string): string {
  const inBuf = Buffer.from(mulawBase64, 'base64');
  const out = Buffer.alloc(inBuf.length * 4); // 2x upsample * 2 bytes
  for (let i = 0; i < inBuf.length; i++) {
    const cur = mulawByteToPcm16(inBuf[i]);
    const next = i + 1 < inBuf.length ? mulawByteToPcm16(inBuf[i + 1]) : cur;
    const mid = (cur + next) >> 1;
    out.writeInt16LE(cur, i * 4);
    out.writeInt16LE(mid, i * 4 + 2);
  }
  return out.toString('base64');
}

function pcm24kToMulaw8kBase64(pcmBase64: string): string {
  const inBuf = Buffer.from(pcmBase64, 'base64');
  const totalSamples = Math.floor(inBuf.length / 2);
  const outSamples = Math.floor(totalSamples / 3); // 24kHz -> 8kHz (3:1)
  const out = Buffer.alloc(outSamples);
  for (let i = 0; i < outSamples; i++) {
    const sample = inBuf.readInt16LE(i * 6);
    out[i] = pcm16ToMulawByte(sample);
  }
  return out.toString('base64');
}

function computePcm16Base64Rms(base64: string): number {
  const buf = Buffer.from(base64, 'base64');
  const samples = Math.floor(buf.length / 2);
  if (samples === 0) return 0;
  let sum = 0;
  const step = samples > 2000 ? 2 : 1;
  let count = 0;
  for (let i = 0; i < samples; i += step) {
    const v = buf.readInt16LE(i * 2) / 32768;
    sum += v * v;
    count++;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

// Dedicated module-scope Gemini clients (v1beta required for Live API & Audio TTS/Transcribe)
const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const textAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const SUPPORTED_CODE_SET = new Set(SUPPORTED_LANGUAGES.map((l) => l.code));

function normalizeIsoLangCode(raw?: string | null): string | null {
  if (!raw) return null;
  const base = raw.trim().toLowerCase().split(/[-_]/)[0];
  if (!base || base === 'auto' || base === 'und') return null;
  return SUPPORTED_CODE_SET.has(base) ? base : base.slice(0, 8);
}

function quickScriptLangDetect(text: string): string | null {
  const clean = text.trim();
  if (!clean) return null;
  if (/[\u0B80-\u0BFF]/.test(clean)) return 'ta';
  if (/[\u0900-\u097F]/.test(clean)) return 'hi';
  if (/[\u0C00-\u0C7F]/.test(clean)) return 'te';
  if (/[\u0D00-\u0D7F]/.test(clean)) return 'ml';
  if (/[\u0C80-\u0CFF]/.test(clean)) return 'kn';
  if (/[\u0980-\u09FF]/.test(clean)) return 'bn';
  if (/[\u0600-\u06FF]/.test(clean)) return 'ar';
  if (/[\u3040-\u30FF]/.test(clean)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(clean)) return 'ko';
  if (/[\u4E00-\u9FFF]/.test(clean)) return 'zh';
  if (/[\u0400-\u04FF]/.test(clean)) return 'ru';
  return null;
}

async function detectLanguageCodeFromText(text: string): Promise<string | null> {
  const clean = text.trim();
  if (clean.length < 3) return null;

  const quick = quickScriptLangDetect(clean);
  if (quick) return quick;

  if (!process.env.GEMINI_API_KEY) return null;
  try {
    const interaction = await textAi.interactions.create({
      model: 'gemini-helium',
      input: `Identify the ISO 639-1 language code of this spoken transcript: "${clean.slice(0, 240)}"`,
      system_instruction:
        'Return only the two-letter ISO 639-1 language code (e.g. en, fr, de, es, pt, hi, ta).',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            languageCode: { type: 'string' },
          },
          required: ['languageCode'],
        },
      },
    });
    const parsed = JSON.parse(interaction.output_text || '{}') as { languageCode?: string };
    const code = String(parsed.languageCode || '').toLowerCase().slice(0, 2);
    return SUPPORTED_CODE_SET.has(code) ? code : null;
  } catch {
    return null;
  }
}

// Simple sliding-window rate limiter per IP
const rateBuckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(maxPerMinute: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + 60_000 });
      next();
      return;
    }
    if (bucket.count >= maxPerMinute) {
      res.status(429).json({ error: 'Too many requests. Please slow down.' });
      return;
    }
    bucket.count += 1;
    next();
  };
}

// Cache prebuilt Gemini voices for 10 minutes
interface CachedVoice {
  id: string;
  displayName: string;
  description: string;
  gender: string;
  languageCode: string;
  accent: string;
  pitch: string;
}
let cachedVoices: CachedVoice[] = [];
let voicesFetchedAt = 0;

async function fetchGeminiVoices(): Promise<CachedVoice[]> {
  if (cachedVoices.length > 0 && Date.now() - voicesFetchedAt < 600_000) {
    return cachedVoices;
  }
  if (!process.env.GEMINI_API_KEY) {
    return [];
  }
  try {
    const result = await liveAi.voices.list({
      type: ['prebuilt'],
      page_size: 100,
    });
    const list: CachedVoice[] = (result.voices ?? []).map((v: Record<string, unknown>) => ({
      id: String(v.id ?? ''),
      displayName: String(v.display_name ?? v.id ?? ''),
      description: String(v.description ?? ''),
      gender: String(v.gender ?? 'neutral'),
      languageCode: String(v.language_code ?? 'multilingual'),
      accent: String(v.accent ?? ''),
      pitch: String(v.pitch ?? 'medium'),
    })).filter((v: CachedVoice) => Boolean(v.id));

    if (list.length > 0) {
      cachedVoices = list;
      voicesFetchedAt = Date.now();
    }
    return cachedVoices;
  } catch (err) {
    console.error('Failed to list Gemini prebuilt voices:', err);
    return cachedVoices;
  }
}

function matchBestPresetVoice(
  voices: CachedVoice[],
  pitchHz: number,
  timbre: string,
): { id: string; name: string } {
  if (voices.length === 0) {
    const fallback = pitchHz >= 175 ? 'Zephyr' : pitchHz <= 125 ? 'Charon' : 'Puck';
    return { id: fallback, name: fallback };
  }
  const desiredPitch = pitchHz >= 185 ? 'high' : pitchHz <= 130 ? 'low' : 'medium';
  const scored = voices.map((v) => {
    let score = 0;
    const p = v.pitch.toLowerCase();
    const d = v.description.toLowerCase();
    if (p.includes(desiredPitch)) score += 3;
    if (timbre === 'warm' && (d.includes('warm') || d.includes('calm') || d.includes('smooth'))) score += 2;
    if (timbre === 'bright' && (d.includes('bright') || d.includes('clear') || d.includes('upbeat'))) score += 2;
    if (timbre === 'deep' && (d.includes('deep') || d.includes('resonant') || d.includes('firm'))) score += 2;
    if (v.languageCode.toLowerCase().startsWith('en')) score += 1;
    return { voice: v, score };
  });
  scored.sort((a, b) => b.score - a.score);
  const top = scored[0].voice;
  return { id: top.id, name: top.displayName || top.id };
}

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: false }));

// Health & Capabilities inspection
app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
    timestamp: Date.now(),
  });
});

// PSTN / Carrier Telephony Webhook & Status (Twilio Media Streams compatible)
app.get('/api/telephony/status', (req, res) => {
  const host = req.get('host') || 'localhost:3000';
  const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
  const wsProto = proto === 'https' ? 'wss' : 'ws';
  res.json({
    pstnBridgeReady: Boolean(process.env.GEMINI_API_KEY),
    twimlWebhookUrl: `${proto}://${host}/api/telephony/twiml`,
    mediaStreamWsUrl: `${wsProto}://${host}/ws/pstn`,
    carrierGatewayConfigured: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN),
  });
});

app.post('/api/telephony/twiml', (req, res) => {
  const host = req.get('host') || 'localhost:3000';
  const targetLang = String(req.query.targetLang || 'auto').replace(/[^a-zA-Z\-]/g, '');
  const sourceLang = String(req.query.sourceLang || 'ta').replace(/[^a-zA-Z\-]/g, '');
  const uid = String(req.query.uid || '').replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 128);
  const body = (req.body || {}) as Record<string, unknown>;
  const callerNumber = String(body.From || body.Caller || req.query.from || 'Unknown Caller').slice(0, 32);
  const callerCity = String(body.FromCity || body.FromState || body.FromCountry || req.query.region || '').slice(0, 64);
  const callSid = String(body.CallSid || req.query.callSid || `pstn_${Date.now()}`).slice(0, 64);

  notifyIncomingSimCall(uid || null, {
    callSid,
    callerNumber,
    callerRegion: callerCity,
    sourceLang,
    targetLang,
  });

  const twiml = `<?xml version="1.0" encoding="UTF-8"?>
<Response>
  <Say>TalkBridge live interpreter connected.</Say>
  <Connect>
    <Stream url="wss://${host}/ws/pstn">
      <Parameter name="sourceLang" value="${sourceLang}" />
      <Parameter name="targetLang" value="${targetLang}" />
      <Parameter name="uid" value="${uid}" />
      <Parameter name="callSid" value="${callSid}" />
      <Parameter name="callerNumber" value="${callerNumber}" />
    </Stream>
  </Connect>
</Response>`;
  res.type('text/xml').send(twiml);
});

app.post('/api/telephony/incoming-alert', requireAuth, rateLimit(30), (req: AuthRequest, res) => {
  const uid = req.user?.uid;
  if (!uid) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const { callerNumber, callerRegion, sourceLang, targetLang } = req.body as {
    callerNumber?: string;
    callerRegion?: string;
    sourceLang?: string;
    targetLang?: string;
  };
  const callSid = `sim_${Date.now()}`;
  const notified = notifyIncomingSimCall(uid, {
    callSid,
    callerNumber: String(callerNumber || 'Mobile Caller').slice(0, 32),
    callerRegion: String(callerRegion || '').slice(0, 64),
    sourceLang: String(sourceLang || 'ta').slice(0, 16),
    targetLang: String(targetLang || 'auto').slice(0, 16),
  });
  res.json({ ok: true, callSid, notifiedDevices: notified });
});

app.get('/api/capabilities', async (_req, res) => {
  const voices = await fetchGeminiVoices();
  res.json({
    liveTranslation: {
      model: 'gemini-4-live-translate',
      inputAudioFormat: 'audio/pcm;rate=16000',
      outputAudioFormat: 'audio/pcm;rate=24000',
      autoSourceLanguageDetection: true,
      voiceMirroringSupported: true,
      presetVoiceFallbackSupported: true,
    },
    liveTranscription: {
      model: 'gemini-3.5-transcribe-live',
      interimResults: true,
    },
    ttsFallback: {
      model: 'gemini-3.8-flash-lite-tts',
      outputFormat: 'audio/wav',
    },
    customVoiceReplication: {
      tier3CustomVoiceApiAvailable: false,
      reason: 'Tier-3 custom voicekey replication requires restricted enterprise enrollment provisioning; using Gemini Live speaker mirroring and closest prebuilt voice fallback.',
    },
    supportedLanguagesCount: SUPPORTED_LANGUAGES.length,
    prebuiltVoicesCount: voices.length,
  });
});

app.get('/api/voices', requireAuth, rateLimit(30), async (_req: AuthRequest, res) => {
  const voices = await fetchGeminiVoices();
  if (voices.length === 0) {
    res.json({
      voices: [
        { id: 'Zephyr', displayName: 'Zephyr', description: 'Warm, articulate multilingual preset', gender: 'female', languageCode: 'en-US', accent: 'Neutral', pitch: 'medium' },
        { id: 'Puck', displayName: 'Puck', description: 'Clear, responsive conversational preset', gender: 'male', languageCode: 'en-US', accent: 'Neutral', pitch: 'medium' },
        { id: 'Kore', displayName: 'Kore', description: 'Balanced, crisp studio preset', gender: 'female', languageCode: 'en-US', accent: 'Neutral', pitch: 'high' },
        { id: 'Charon', displayName: 'Charon', description: 'Deep, calm resonant preset', gender: 'male', languageCode: 'en-US', accent: 'Neutral', pitch: 'low' },
        { id: 'Fenrir', displayName: 'Fenrir', description: 'Expressive, steady baritone preset', gender: 'male', languageCode: 'en-US', accent: 'Neutral', pitch: 'low' },
      ],
      source: 'default_catalog',
    });
    return;
  }
  res.json({ voices: voices.slice(0, 60), source: 'gemini_live_voices' });
});

app.post('/api/voice-profile/analyze', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
    return;
  }
  const { audioBase64, mimeType, detectedPitchHz, vocalTimbre } = req.body as {
    audioBase64?: string;
    mimeType?: string;
    detectedPitchHz?: number;
    vocalTimbre?: string;
  };
  if (!audioBase64 || typeof audioBase64 !== 'string') {
    res.status(400).json({ error: 'Voice recording audio data is required.' });
    return;
  }
  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: audioBase64,
          mime_type: mimeType || 'audio/webm',
        },
        {
          type: 'text',
          text: 'Transcribe this short voice enrollment sample accurately and preserve the spoken language.',
        },
      ],
      store: false,
    });
    const transcript = interaction.output_text?.trim() || '';
    const voices = await fetchGeminiVoices();
    const pitch = typeof detectedPitchHz === 'number' && Number.isFinite(detectedPitchHz) ? detectedPitchHz : 155;
    const timbre = typeof vocalTimbre === 'string' ? vocalTimbre : 'balanced';
    const matched = matchBestPresetVoice(voices, pitch, timbre);

    res.json({
      transcript,
      matchedVoiceId: matched.id,
      matchedVoiceName: matched.name,
      replicationTier: 'gemini_mirror_and_preset_fallback',
      voiceMirroringNote: 'Authorized voice mirroring active via Gemini Live Translate; matched preset voice assigned as fallback.',
    });
  } catch (err) {
    console.error('Voice sample analysis failed:', err);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Failed to analyze voice sample with Gemini.',
    });
  }
});

app.post('/api/tts/preview', requireAuth, rateLimit(20), async (req: AuthRequest, res) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
    return;
  }
  const { text, voiceName, languageCode } = req.body as {
    text?: string;
    voiceName?: string;
    languageCode?: string;
  };
  if (!text || text.trim().length === 0) {
    res.status(400).json({ error: 'Preview text is required.' });
    return;
  }
  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: text.slice(0, 400),
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Natural, conversational telephone clarity',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: languageCode || 'en-US',
            voice: voiceName || 'Zephyr',
          },
        ],
      },
      store: false,
    });
    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'No audio returned from TTS preview.' });
      return;
    }
    res.json({
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
    });
  } catch (err) {
    console.error('TTS preview failed:', err);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'TTS preview request failed.',
    });
  }
});

app.post('/api/translate-text', requireAuth, rateLimit(40), async (req: AuthRequest, res) => {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({ error: 'Gemini API key is not configured on the server.' });
    return;
  }
  const { text, sourceLang, targetLang } = req.body as {
    text?: string;
    sourceLang?: string;
    targetLang?: string;
  };
  const cleanText = String(text || '').trim().slice(0, 800);
  if (!cleanText) {
    res.status(400).json({ error: 'Message text is required.' });
    return;
  }
  const tgtCode = normalizeIsoLangCode(targetLang) || 'en';
  const srcCode = normalizeIsoLangCode(sourceLang);
  const srcLabel = srcCode ? getLanguageByCode(srcCode).name : 'Auto-Detected Language';
  const tgtLabel = getLanguageByCode(tgtCode).name;

  try {
    const interaction = await textAi.interactions.create({
      model: 'gemini-helium',
      input: `Translate this spoken/chat message from ${srcLabel} to ${tgtLabel} naturally for a live phone conversation: "${cleanText}"`,
      system_instruction:
        'You are a natural real-time conversational translator. Translate accurately, concisely, and naturally into the requested target language. Return JSON with translatedText and detectedSourceLang (two-letter ISO 639-1 code).',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            translatedText: { type: 'string' },
            detectedSourceLang: { type: 'string' },
          },
          required: ['translatedText', 'detectedSourceLang'],
        },
      },
    });
    const parsed = JSON.parse(interaction.output_text || '{}') as {
      translatedText?: string;
      detectedSourceLang?: string;
    };
    const translatedText = String(parsed.translatedText || '').trim() || cleanText;
    const detectedSourceLang =
      normalizeIsoLangCode(parsed.detectedSourceLang) || srcCode || 'auto';

    res.json({
      translatedText,
      detectedSourceLang,
      targetLang: tgtCode,
    });
  } catch (err) {
    console.error('Text translation failed:', err);
    res.status(502).json({
      error: err instanceof Error ? err.message : 'Unable to translate message right now.',
    });
  }
});

// Create HTTP server so Express and WebSocket share port 3000
const server = http.createServer(app);

// WebSocket server for WebRTC signaling + Real-Time Gemini Live Translate streaming
interface ConnectedPeer {
  clientId: string;
  uid: string;
  displayName: string;
  nativeLanguage: string;
  targetLanguage: string;
  avatarUrl: string;
  ws: WebSocket;
  activeRoomId: string | null;
  liveSessions: Map<string, LiveTranslationBridge>;
}

interface LiveTranslationBridge {
  channelKey: string;
  targetLang: string;
  sourceLang: string;
  forwardToClientId: string | null;
  session: Awaited<ReturnType<typeof liveAi.live.connect>> | null;
  pendingAudio: string[];
  lastAudioAt: number;
  closed: boolean;
  cleanup?: () => void;
}

interface CompanionTurnState {
  userLang: string;
  activePartnerLang: string;
  owner: 'user' | 'receiver' | null;
  ownerExpiresAt: number;
  switchingPartnerLang: boolean;
}

const peers = new Map<string, ConnectedPeer>();

interface ActivePstnCall {
  callSid: string;
  uid: string | null;
  callerNumber: string;
  sourceLang: string;
  targetLang: string;
  session: Awaited<ReturnType<typeof liveAi.live.connect>> | null;
}
const activePstnCalls = new Map<string, ActivePstnCall>();

function sendJson(ws: WebSocket, payload: unknown) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function notifyIncomingSimCall(
  targetUid: string | null,
  info: {
    callSid: string;
    callerNumber: string;
    callerRegion: string;
    sourceLang: string;
    targetLang: string;
  },
): number {
  let notified = 0;
  for (const peer of peers.values()) {
    if (!targetUid || peer.uid === targetUid) {
      sendJson(peer.ws, {
        type: 'sim:incoming_call',
        roomId: `sim_${info.callSid}`,
        callType: 'voice',
        fromClientId: `pstn_${info.callSid}`,
        fromUid: targetUid || 'carrier_pstn',
        fromName: info.callerRegion
          ? `${info.callerNumber} (${info.callerRegion})`
          : info.callerNumber,
        fromAvatar: '',
        fromNativeLanguage: info.targetLang || 'auto',
        fromTargetLanguage: info.sourceLang || 'ta',
        isSimCall: true,
        simSource: 'carrier_pstn',
        callerPhoneNumber: info.callerNumber,
        callerRegion: info.callerRegion,
        callSid: info.callSid,
      });
      notified += 1;
    }
  }
  return notified;
}

function broadcastPresence() {
  const onlineList = Array.from(peers.values()).map((p) => ({
    clientId: p.clientId,
    uid: p.uid,
    displayName: p.displayName,
    nativeLanguage: p.nativeLanguage,
    targetLanguage: p.targetLanguage,
    avatarUrl: p.avatarUrl,
    inCall: Boolean(p.activeRoomId),
  }));
  for (const peer of peers.values()) {
    sendJson(peer.ws, { type: 'presence:list', peers: onlineList });
  }
}

function closePeerChannelBridges(peer: ConnectedPeer, baseChannelKey: string) {
  for (const [key, bridge] of peer.liveSessions.entries()) {
    if (key === baseChannelKey || key.startsWith(`${baseChannelKey}:`)) {
      bridge.closed = true;
      bridge.pendingAudio = [];
      try {
        bridge.cleanup?.();
      } catch {
        // ignore
      }
      try {
        bridge.session?.close();
      } catch {
        // ignore close errors
      }
      bridge.session = null;
      peer.liveSessions.delete(key);
    }
  }
}

async function connectSingleTranslateBridge(
  peer: ConnectedPeer,
  params: {
    storageKey: string;
    emitChannelKey: string;
    sourceLang: string;
    targetLang: string;
    speakerRole: 'user' | 'receiver';
    voiceMode: 'mirror' | 'preset_fallback';
    presetVoiceName?: string;
    forwardToClientId?: string | null;
    notifyReady?: boolean;
    turnState?: CompanionTurnState;
    onPartnerLangDetected?: (detectedCode: string) => void;
    onInputTranscriptFinal?: (text: string, detectedLang: string | null) => void;
  },
) {
  const concreteTargetLang =
    !params.targetLang || params.targetLang === 'auto'
      ? params.sourceLang === 'en'
        ? 'ta'
        : 'en'
      : params.targetLang;

  // CRITICAL: Omitting speechConfig lets gemini-4-live-translate natively mirror each speaker's OG voice
  const config: Record<string, unknown> = {
    responseModalities: [Modality.AUDIO],
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    translationConfig: {
      targetLanguageCode: concreteTargetLang,
      echoTargetLanguage: false,
    },
  };

  if (params.voiceMode === 'preset_fallback' && params.presetVoiceName) {
    config.speechConfig = {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: params.presetVoiceName,
        },
      },
    };
  }

  let finalizeTimer: ReturnType<typeof setTimeout> | null = null;

  const bridge: LiveTranslationBridge = {
    channelKey: params.emitChannelKey,
    targetLang: concreteTargetLang,
    sourceLang: params.sourceLang,
    forwardToClientId: params.forwardToClientId ?? null,
    session: null,
    pendingAudio: [],
    lastAudioAt: Date.now(),
    closed: false,
    cleanup: () => {
      if (finalizeTimer) {
        clearTimeout(finalizeTimer);
        finalizeTimer = null;
      }
    },
  };

  peer.liveSessions.set(params.storageKey, bridge);

  let currentInputBuffer = '';
  let currentOutputBuffer = '';
  let detectedTurnLang: string | null = null;
  let suppressedTurn = false;
  let bufferedOutAudio: Array<{ data: string; latencyMs: number }> = [];

  const getRecipient = () =>
    bridge.forwardToClientId ? peers.get(bridge.forwardToClientId) : peer;

  const speakerLabel =
    params.speakerRole === 'receiver'
      ? 'Receiver (OG Voice)'
      : `${peer.displayName} (OG Voice)`;

  const emitAudioChunk = (data: string, latencyMs: number) => {
    const recipient = getRecipient();
    if (!recipient || suppressedTurn || bridge.closed) return;
    sendJson(recipient.ws, {
      type: 'translate:audio_out',
      channelKey: params.emitChannelKey,
      speakerRole: params.speakerRole,
      audio: data,
      latencyMs,
      targetLang: bridge.targetLang,
      speakerName: speakerLabel,
    });
  };

  const flushCompletedTurn = () => {
    if (finalizeTimer) {
      clearTimeout(finalizeTimer);
      finalizeTimer = null;
    }
    const finalInput = currentInputBuffer.trim();
    const finalOutput = currentOutputBuffer.trim();
    const finalDetected = detectedTurnLang;
    const wasSuppressed = suppressedTurn;

    currentInputBuffer = '';
    currentOutputBuffer = '';
    detectedTurnLang = null;
    suppressedTurn = false;
    bufferedOutAudio = [];

    if (params.turnState && params.turnState.owner === params.speakerRole) {
      params.turnState.owner = null;
      params.turnState.ownerExpiresAt = 0;
    }

    if (wasSuppressed || (!finalInput && !finalOutput)) return;

    if (finalInput && params.onInputTranscriptFinal) {
      params.onInputTranscriptFinal(finalInput, finalDetected);
    }

    const recipient = getRecipient();
    const finalized = {
      type: 'translate:turn_complete',
      channelKey: params.emitChannelKey,
      speakerRole: params.speakerRole,
      originalText: finalInput,
      translatedText: finalOutput,
      sourceLang: finalDetected || bridge.sourceLang,
      targetLang: bridge.targetLang,
      speakerUid: params.speakerRole === 'receiver' ? 'receiver_og' : peer.uid,
      speakerName: speakerLabel,
      latencyMs: Math.max(120, Math.min(4500, Date.now() - bridge.lastAudioAt)),
    };
    sendJson(peer.ws, finalized);
    if (recipient && recipient.clientId !== peer.clientId) {
      sendJson(recipient.ws, finalized);
    }
  };

  const scheduleIdleFinalize = (delayMs = 700) => {
    if (finalizeTimer) clearTimeout(finalizeTimer);
    finalizeTimer = setTimeout(() => {
      if (!bridge.closed && (currentInputBuffer.trim() || currentOutputBuffer.trim())) {
        flushCompletedTurn();
      }
    }, delayMs);
  };

  try {
    const session = await liveAi.live.connect({
      model: 'gemini-4-live-translate',
      config,
      callbacks: {
        onopen: () => {
          if (params.notifyReady !== false) {
            sendJson(peer.ws, {
              type: 'translate:ready',
              channelKey: params.emitChannelKey,
              targetLang: concreteTargetLang,
              voiceMode: params.voiceMode,
              ogVoiceMirroring: params.voiceMode === 'mirror',
            });
          }
        },
        onmessage: (message: LiveServerMessage) => {
          if (bridge.closed) return;
          const content = message.serverContent as
            | (NonNullable<LiveServerMessage['serverContent']> & {
                generationComplete?: boolean;
                inputTranscription?: { text?: string; languageCode?: string };
                outputTranscription?: { text?: string; languageCode?: string };
              })
            | undefined;
          if (!content) return;

          const now = Date.now();
          const latencyMs = Math.max(120, Math.min(4500, now - bridge.lastAudioAt));
          const recipient = getRecipient();
          const turnState = params.turnState;

          // Clear expired companion lock cleanly
          if (turnState && turnState.owner && now > turnState.ownerExpiresAt) {
            turnState.owner = null;
          }

          if (content.inputTranscription) {
            const rawLang = normalizeIsoLangCode(content.inputTranscription.languageCode);
            const deltaText = content.inputTranscription.text || '';
            if (deltaText) {
              currentInputBuffer += deltaText;
            }
            // Prefer unambiguous script block on the fresh delta over stale session languageCode tags
            const scriptLang = quickScriptLangDetect(deltaText);
            const langGuess = scriptLang || rawLang || quickScriptLangDetect(currentInputBuffer);
            if (langGuess) {
              detectedTurnLang = langGuess;
            }

            // Companion Mode Mutual-Exclusion Arbitrator:
            // :to_user emits ONLY non-userLang (partner) speech; :to_receiver emits ONLY userLang speech.
            if (turnState) {
              if (params.speakerRole === 'receiver') {
                if (detectedTurnLang === turnState.userLang) {
                  suppressedTurn = true;
                  bufferedOutAudio = [];
                } else if (detectedTurnLang) {
                  if (suppressedTurn) {
                    currentInputBuffer = deltaText;
                    currentOutputBuffer = '';
                  }
                  suppressedTurn = false;
                  turnState.owner = 'receiver';
                  turnState.ownerExpiresAt = now + 700;
                  if (detectedTurnLang !== turnState.activePartnerLang) {
                    params.onPartnerLangDetected?.(detectedTurnLang);
                  }
                  if (bufferedOutAudio.length > 0) {
                    const queued = bufferedOutAudio;
                    bufferedOutAudio = [];
                    queued.forEach((c) => emitAudioChunk(c.data, c.latencyMs));
                  }
                }
              } else {
                // :to_receiver stream: ONLY emit when the speaker is speaking userLang
                if (detectedTurnLang === turnState.userLang) {
                  if (suppressedTurn) {
                    currentInputBuffer = deltaText;
                    currentOutputBuffer = '';
                  }
                  suppressedTurn = false;
                  turnState.owner = 'user';
                  turnState.ownerExpiresAt = now + 700;
                  if (bufferedOutAudio.length > 0) {
                    const queued = bufferedOutAudio;
                    bufferedOutAudio = [];
                    queued.forEach((c) => emitAudioChunk(c.data, c.latencyMs));
                  }
                } else if (detectedTurnLang && detectedTurnLang !== turnState.userLang) {
                  suppressedTurn = true;
                  bufferedOutAudio = [];
                } else if (turnState.owner === 'receiver') {
                  // Unclassified audio while partner is actively speaking on :to_user
                  bufferedOutAudio = [];
                }
              }
            }

            if (deltaText && !suppressedTurn) {
              scheduleIdleFinalize(currentOutputBuffer.trim() ? 1100 : 2200);
              const payload = {
                type: 'translate:subtitle',
                channelKey: params.emitChannelKey,
                kind: 'input',
                speakerRole: params.speakerRole,
                text: currentInputBuffer,
                delta: deltaText,
                sourceLang: detectedTurnLang || bridge.sourceLang,
                targetLang: bridge.targetLang,
                speakerUid: params.speakerRole === 'receiver' ? 'receiver_og' : peer.uid,
                speakerName: speakerLabel,
                latencyMs,
              };
              sendJson(peer.ws, payload);
              if (recipient && recipient.clientId !== peer.clientId) {
                sendJson(recipient.ws, payload);
              }
            }
          }

          if (content.outputTranscription) {
            const deltaText = content.outputTranscription.text || '';
            if (deltaText) {
              currentOutputBuffer += deltaText;
            }

            if (
              turnState &&
              params.speakerRole === 'user' &&
              detectedTurnLang &&
              detectedTurnLang !== turnState.userLang
            ) {
              suppressedTurn = true;
              bufferedOutAudio = [];
            }

            if (deltaText && !suppressedTurn) {
              scheduleIdleFinalize(1100);
              const payload = {
                type: 'translate:subtitle',
                channelKey: params.emitChannelKey,
                kind: 'output',
                speakerRole: params.speakerRole,
                text: currentOutputBuffer,
                delta: deltaText,
                sourceLang: detectedTurnLang || bridge.sourceLang,
                targetLang: bridge.targetLang,
                speakerUid: params.speakerRole === 'receiver' ? 'receiver_og' : peer.uid,
                speakerName: speakerLabel,
                latencyMs,
              };
              sendJson(peer.ws, payload);
              if (recipient && recipient.clientId !== peer.clientId) {
                sendJson(recipient.ws, payload);
              }
            }
          }

          for (const part of content.modelTurn?.parts ?? []) {
            if (part.inlineData?.data && recipient) {
              const outRms = computePcm16Base64Rms(part.inlineData.data);
              // gemini-4-live-translate streams continuous 250ms silent comfort frames (rms < 0.0015) after speech.
              // Drop dead silence so turn_complete & mic echo-gate unlock immediately when speech ends.
              if (outRms < 0.0015) {
                continue;
              }

              if (turnState) {
                if (params.speakerRole === 'user') {
                  if (
                    (detectedTurnLang && detectedTurnLang !== turnState.userLang) ||
                    (!detectedTurnLang && turnState.owner === 'receiver')
                  ) {
                    suppressedTurn = true;
                    bufferedOutAudio = [];
                    continue;
                  }
                } else {
                  if (
                    detectedTurnLang === turnState.userLang ||
                    (!detectedTurnLang && turnState.owner === 'user')
                  ) {
                    suppressedTurn = true;
                    bufferedOutAudio = [];
                    continue;
                  }
                  if (!suppressedTurn && detectedTurnLang && detectedTurnLang !== turnState.userLang) {
                    turnState.owner = 'receiver';
                    turnState.ownerExpiresAt = now + 500;
                  }
                }
              }

              if (!suppressedTurn) {
                scheduleIdleFinalize(1100);
                // Hold initial chunks briefly on :to_receiver until userLang confirms, or on :to_user while unclassified
                const shouldHoldBuffer =
                  turnState &&
                  ((params.speakerRole === 'user' &&
                    detectedTurnLang !== turnState.userLang &&
                    bufferedOutAudio.length < 8) ||
                    (params.speakerRole === 'receiver' && !detectedTurnLang && bufferedOutAudio.length < 4));

                if (shouldHoldBuffer) {
                  bufferedOutAudio.push({ data: part.inlineData.data, latencyMs });
                } else {
                  if (bufferedOutAudio.length > 0) {
                    const queued = bufferedOutAudio;
                    bufferedOutAudio = [];
                    queued.forEach((c) => emitAudioChunk(c.data, c.latencyMs));
                  }
                  emitAudioChunk(part.inlineData.data, latencyMs);
                }
              }
            }
          }

          if (content.interrupted && recipient) {
            if (finalizeTimer) {
              clearTimeout(finalizeTimer);
              finalizeTimer = null;
            }
            if (!suppressedTurn) {
              sendJson(recipient.ws, {
                type: 'translate:interrupted',
                channelKey: params.emitChannelKey,
              });
            }
            currentInputBuffer = '';
            currentOutputBuffer = '';
            detectedTurnLang = null;
            suppressedTurn = false;
            bufferedOutAudio = [];
          }

          // Finalize when turnComplete / generationComplete fires, OR shortly after outputTranscription closes
          // once trailing modelTurn PCM audio chunks settle.
          if (content.turnComplete || content.generationComplete) {
            flushCompletedTurn();
          } else if (
            content.outputTranscription &&
            !content.outputTranscription.text &&
            currentOutputBuffer.trim().length > 0
          ) {
            scheduleIdleFinalize(900);
          }
        },
        onerror: (err) => {
          console.error('Gemini Live Translate error:', err);
          bridge.closed = true;
          bridge.session = null;
          bridge.cleanup?.();
          if (peer.liveSessions.get(params.storageKey) === bridge) {
            peer.liveSessions.delete(params.storageKey);
          }
          sendJson(peer.ws, {
            type: 'translate:error',
            channelKey: params.emitChannelKey,
            error: 'Live translation stream reconnecting...',
          });
        },
        onclose: () => {
          const wasOpen = !bridge.closed;
          bridge.closed = true;
          bridge.session = null;
          bridge.cleanup?.();
          if (peer.liveSessions.get(params.storageKey) === bridge) {
            peer.liveSessions.delete(params.storageKey);
          }
          if (wasOpen && params.notifyReady !== false) {
            sendJson(peer.ws, {
              type: 'translate:closed',
              channelKey: params.emitChannelKey,
            });
          }
        },
      },
    });

    if (bridge.closed) {
      try {
        session.close();
      } catch {
        // ignore
      }
      return;
    }

    bridge.session = session;
    while (bridge.pendingAudio.length > 0) {
      const chunk = bridge.pendingAudio.shift()!;
      try {
        session.sendRealtimeInput({
          audio: { data: chunk, mimeType: 'audio/pcm;rate=16000' },
        });
      } catch {
        break;
      }
    }
  } catch (err) {
    bridge.closed = true;
    bridge.cleanup?.();
    peer.liveSessions.delete(params.storageKey);
    console.error('Failed to connect Gemini Live Translate:', err);
    sendJson(peer.ws, {
      type: 'translate:error',
      channelKey: params.emitChannelKey,
      error: err instanceof Error ? err.message : 'Unable to start live translation session.',
    });
  }
}

async function startLiveSessionForPeer(
  peer: ConnectedPeer,
  params: {
    channelKey: string;
    sourceLang: string;
    targetLang: string;
    mode?: 'translate' | 'companion';
    voiceMode: 'mirror' | 'preset_fallback';
    presetVoiceName?: string;
    forwardToClientId?: string | null;
  },
) {
  closePeerChannelBridges(peer, params.channelKey);

  if (!process.env.GEMINI_API_KEY) {
    sendJson(peer.ws, {
      type: 'translate:error',
      channelKey: params.channelKey,
      error: 'GEMINI_API_KEY is missing on the server.',
    });
    return;
  }

  if (params.mode !== 'companion') {
    await connectSingleTranslateBridge(peer, {
      storageKey: params.channelKey,
      emitChannelKey: params.channelKey,
      sourceLang: params.sourceLang,
      targetLang: params.targetLang,
      speakerRole: 'user',
      voiceMode: params.voiceMode,
      presetVoiceName: params.presetVoiceName,
      forwardToClientId: params.forwardToClientId,
      notifyReady: true,
    });
    return;
  }

  // Dual OG Voice Mirroring Companion Mode with Turn Arbitrator:
  // Stream 1 (:to_user): translates Receiver speech -> userLang in Receiver's OG Voice
  // Stream 2 (:to_receiver): translates userLang speech -> Partner's detected language in User's OG Voice
  const userLang = normalizeIsoLangCode(params.sourceLang) || 'ta';
  const initialPartnerLang =
    !params.targetLang || params.targetLang === 'auto'
      ? userLang === 'en'
        ? 'ta'
        : 'en'
      : normalizeIsoLangCode(params.targetLang) || 'en';

  const turnState: CompanionTurnState = {
    userLang,
    activePartnerLang: initialPartnerLang,
    owner: null,
    ownerExpiresAt: 0,
    switchingPartnerLang: false,
  };

  const startToReceiverStream = (partnerCode: string) =>
    connectSingleTranslateBridge(peer, {
      storageKey: `${params.channelKey}:to_receiver`,
      emitChannelKey: params.channelKey,
      sourceLang: userLang,
      targetLang: partnerCode,
      speakerRole: 'user',
      voiceMode: params.voiceMode,
      presetVoiceName: params.presetVoiceName,
      forwardToClientId: null,
      notifyReady: false,
      turnState,
    });

  const switchPartnerLanguage = async (detected: string) => {
    if (
      turnState.switchingPartnerLang ||
      !detected ||
      detected === turnState.userLang ||
      detected === turnState.activePartnerLang
    ) {
      return;
    }
    turnState.switchingPartnerLang = true;
    turnState.activePartnerLang = detected;
    const old = peer.liveSessions.get(`${params.channelKey}:to_receiver`);
    if (old) {
      old.closed = true;
      old.cleanup?.();
      try {
        old.session?.close();
      } catch {
        // ignore
      }
      old.session = null;
      peer.liveSessions.delete(`${params.channelKey}:to_receiver`);
    }
    sendJson(peer.ws, {
      type: 'translate:partner_lang_detected',
      channelKey: params.channelKey,
      languageCode: detected,
    });
    await startToReceiverStream(detected);
    turnState.switchingPartnerLang = false;
  };

  await Promise.all([
    connectSingleTranslateBridge(peer, {
      storageKey: `${params.channelKey}:to_user`,
      emitChannelKey: params.channelKey,
      sourceLang: turnState.activePartnerLang,
      targetLang: userLang,
      speakerRole: 'receiver',
      voiceMode: params.voiceMode,
      presetVoiceName: params.presetVoiceName,
      forwardToClientId: null,
      notifyReady: true,
      turnState,
      onPartnerLangDetected: (langCode) => {
        void switchPartnerLanguage(langCode);
      },
      onInputTranscriptFinal: async (receiverTranscript, alreadyDetected) => {
        const detected = alreadyDetected || (await detectLanguageCodeFromText(receiverTranscript));
        if (detected) {
          void switchPartnerLanguage(detected);
        }
      },
    }),
    startToReceiverStream(turnState.activePartnerLang),
  ]);
}

const wss = new WebSocketServer({ noServer: true });

setInterval(() => {
  wss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.ping();
    }
  });
}, 20_000);

wss.on('connection', (ws) => {
  const clientId = `peer_${Math.random().toString(36).slice(2, 10)}`;
  let currentPeer: ConnectedPeer | null = null;

  ws.on('message', async (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = String(msg.type || '');

    if (type === 'auth:register') {
      const token = typeof msg.token === 'string' ? msg.token : '';
      const decoded = token ? await verifyFirebaseToken(token) : null;
      const uid = decoded?.uid || String(msg.uid || clientId);
      const displayName = String(msg.displayName || decoded?.name || 'TalkBridge User').slice(0, 80);
      const nativeLanguage = String(msg.nativeLanguage || 'ta').slice(0, 16);
      const targetLanguage = String(msg.targetLanguage || 'en').slice(0, 16);
      const avatarUrl = String(msg.avatarUrl || '').slice(0, 512);

      currentPeer = {
        clientId,
        uid,
        displayName,
        nativeLanguage,
        targetLanguage,
        avatarUrl,
        ws,
        activeRoomId: null,
        liveSessions: new Map(),
      };
      peers.set(clientId, currentPeer);
      sendJson(ws, { type: 'auth:registered', clientId, uid, verified: Boolean(decoded) });
      broadcastPresence();
      return;
    }

    if (!currentPeer) return;

    if (type === 'presence:update') {
      if (typeof msg.nativeLanguage === 'string') currentPeer.nativeLanguage = msg.nativeLanguage.slice(0, 16);
      if (typeof msg.targetLanguage === 'string') currentPeer.targetLanguage = msg.targetLanguage.slice(0, 16);
      if (typeof msg.displayName === 'string') currentPeer.displayName = msg.displayName.slice(0, 80);
      broadcastPresence();
      return;
    }

    // WebRTC Call Signaling
    if (type === 'call:invite') {
      const toClientId = String(msg.toClientId || '');
      const target = peers.get(toClientId);
      if (!target) {
        sendJson(ws, { type: 'call:unavailable', toClientId });
        return;
      }
      const roomId = String(msg.roomId || `room_${Date.now()}`);
      currentPeer.activeRoomId = roomId;
      sendJson(target.ws, {
        type: 'call:incoming',
        roomId,
        callType: msg.callType === 'video' ? 'video' : 'voice',
        fromClientId: currentPeer.clientId,
        fromUid: currentPeer.uid,
        fromName: currentPeer.displayName,
        fromAvatar: currentPeer.avatarUrl,
        fromNativeLanguage: currentPeer.nativeLanguage,
        fromTargetLanguage: currentPeer.targetLanguage,
      });
      broadcastPresence();
      return;
    }

    if (type === 'call:accept' || type === 'call:reject' || type === 'call:end' || type === 'call:toggle-translation') {
      const toClientId = String(msg.toClientId || '');
      const target = peers.get(toClientId);
      if (type === 'call:accept') {
        currentPeer.activeRoomId = String(msg.roomId || '');
      }
      if (type === 'call:end' || type === 'call:reject') {
        currentPeer.activeRoomId = null;
        if (target) target.activeRoomId = null;
      }
      if (target) {
        sendJson(target.ws, {
          ...msg,
          fromClientId: currentPeer.clientId,
          fromName: currentPeer.displayName,
          fromNativeLanguage: currentPeer.nativeLanguage,
        });
      }
      broadcastPresence();
      return;
    }

    if (type === 'webrtc:offer' || type === 'webrtc:answer' || type === 'webrtc:ice-candidate') {
      const toClientId = String(msg.toClientId || '');
      const target = peers.get(toClientId);
      if (target) {
        sendJson(target.ws, {
          ...msg,
          fromClientId: currentPeer.clientId,
        });
      }
      return;
    }

    // Shareable Room Link Join
    if (type === 'room:join') {
      const roomId = String(msg.roomId || '').slice(0, 80);
      if (!roomId) return;
      currentPeer.activeRoomId = roomId;
      for (const other of peers.values()) {
        if (other.clientId !== currentPeer.clientId && other.activeRoomId === roomId) {
          sendJson(other.ws, {
            type: 'room:peer_joined',
            roomId,
            peer: {
              clientId: currentPeer.clientId,
              uid: currentPeer.uid,
              displayName: currentPeer.displayName,
              nativeLanguage: currentPeer.nativeLanguage,
              targetLanguage: currentPeer.targetLanguage,
              avatarUrl: currentPeer.avatarUrl,
              inCall: true,
            },
          });
        }
      }
      broadcastPresence();
      return;
    }

    // Live Gemini Translation Streaming
    if (type === 'translate:start') {
      const channelKey = String(msg.channelKey || 'default');
      const sourceLang = String(msg.sourceLang || currentPeer.nativeLanguage);
      const targetLang = String(msg.targetLang || currentPeer.targetLanguage);
      const mode = msg.mode === 'companion' ? 'companion' : 'translate';
      const voiceMode = msg.voiceMode === 'preset_fallback' ? 'preset_fallback' : 'mirror';
      const presetVoiceName = typeof msg.presetVoiceName === 'string' ? msg.presetVoiceName : undefined;
      const forwardToClientId = typeof msg.forwardToClientId === 'string' ? msg.forwardToClientId : null;

      await startLiveSessionForPeer(currentPeer, {
        channelKey,
        sourceLang,
        targetLang,
        mode,
        voiceMode,
        presetVoiceName,
        forwardToClientId,
      });
      return;
    }

    if (type === 'translate:audio') {
      const channelKey = String(msg.channelKey || 'default');
      const audio = typeof msg.audio === 'string' ? msg.audio : '';
      if (!audio) return;
      for (const [key, bridge] of currentPeer.liveSessions.entries()) {
        if ((key === channelKey || key.startsWith(`${channelKey}:`)) && !bridge.closed) {
          bridge.lastAudioAt = Date.now();
          if (bridge.session) {
            try {
              bridge.session.sendRealtimeInput({
                audio: { data: audio, mimeType: 'audio/pcm;rate=16000' },
              });
            } catch (err) {
              console.error('sendRealtimeInput error:', err);
            }
          } else if (bridge.pendingAudio.length < 30) {
            bridge.pendingAudio.push(audio);
          }
        }
      }
      return;
    }

    if (type === 'translate:stop') {
      const channelKey = String(msg.channelKey || 'default');
      closePeerChannelBridges(currentPeer, channelKey);
      return;
    }

    if (type === 'pstn:audio') {
      const callSid = String(msg.callSid || '');
      const audio = typeof msg.audio === 'string' ? msg.audio : '';
      const pstnCall = activePstnCalls.get(callSid);
      if (pstnCall?.session && audio) {
        try {
          pstnCall.session.sendRealtimeInput({
            audio: { data: audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } catch {
          // ignore
        }
      }
      return;
    }
  });

  ws.on('close', () => {
    if (currentPeer) {
      for (const bridge of currentPeer.liveSessions.values()) {
        bridge.closed = true;
        bridge.pendingAudio = [];
        try {
          bridge.cleanup?.();
        } catch {
          // ignore
        }
        try {
          bridge.session?.close();
        } catch {
          // ignore
        }
        bridge.session = null;
      }
      currentPeer.liveSessions.clear();
      peers.delete(currentPeer.clientId);
      broadcastPresence();
    }
  });
});

// Twilio / SIP PSTN Media Streams WebSocket Bridge (/ws/pstn)
const pstnWss = new WebSocketServer({ noServer: true });

server.on('upgrade', (request, socket, head) => {
  const pathname = new URL(request.url || '/', 'http://localhost').pathname;
  if (pathname === '/ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else if (pathname === '/ws/pstn') {
    pstnWss.handleUpgrade(request, socket, head, (ws) => {
      pstnWss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

pstnWss.on('connection', (twilioWs) => {
  let streamSid = '';
  let callSid = '';
  let targetUid: string | null = null;
  let callerLabel = 'Mobile Caller';
  let sourceLang = 'ta';
  let targetLang = 'auto';
  let toUserSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
  let toCallerSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
  let activeCallerLang = 'en';
  let closed = false;
  let callerInputBuf = '';
  let callerOutputBuf = '';
  let userInputBuf = '';
  let userOutputBuf = '';
  let lastAudioAt = Date.now();

  const relayToUserPeers = (payload: unknown) => {
    for (const peer of peers.values()) {
      if (!targetUid || peer.uid === targetUid) {
        sendJson(peer.ws, payload);
      }
    }
  };

  const connectCallerToUserMirror = async (userLang: string) => {
    // Omitting speechConfig lets gemini-4-live-translate mirror the Caller's OG voice into User's language
    toUserSession = await liveAi.live.connect({
      model: 'gemini-4-live-translate',
      config: {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        translationConfig: {
          targetLanguageCode: userLang,
          echoTargetLanguage: false,
        },
      },
      callbacks: {
        onopen: () => {
          relayToUserPeers({
            type: 'translate:ready',
            channelKey: 'call_main',
            targetLang: activeCallerLang,
            voiceMode: 'mirror',
            ogVoiceMirroring: true,
          });
        },
        onmessage: async (message: LiveServerMessage) => {
          if (closed || !streamSid) return;
          const content = message.serverContent as
            | (NonNullable<LiveServerMessage['serverContent']> & {
                generationComplete?: boolean;
                inputTranscription?: { text?: string; languageCode?: string };
                outputTranscription?: { text?: string; languageCode?: string };
              })
            | undefined;
          if (!content) return;
          const latencyMs = Math.max(120, Math.min(4500, Date.now() - lastAudioAt));

          if (content.inputTranscription?.languageCode) {
            const det = normalizeIsoLangCode(content.inputTranscription.languageCode);
            if (det && det !== userLang && det !== activeCallerLang) {
              activeCallerLang = det;
              try {
                toCallerSession?.close();
              } catch {
                // ignore
              }
              await connectUserToCallerMirror(det);
              relayToUserPeers({
                type: 'translate:partner_lang_detected',
                channelKey: 'call_main',
                languageCode: det,
              });
            }
          }

          if (content.inputTranscription?.text) {
            callerInputBuf += content.inputTranscription.text;
            relayToUserPeers({
              type: 'translate:subtitle',
              channelKey: 'call_main',
              kind: 'input',
              speakerRole: 'receiver',
              speakerName: `${callerLabel} (OG Voice)`,
              text: callerInputBuf,
              latencyMs,
            });
          }

          if (content.outputTranscription?.text) {
            callerOutputBuf += content.outputTranscription.text;
            relayToUserPeers({
              type: 'translate:subtitle',
              channelKey: 'call_main',
              kind: 'output',
              speakerRole: 'receiver',
              speakerName: `${callerLabel} (OG Voice)`,
              text: callerOutputBuf,
              latencyMs,
            });
          }

          for (const part of content.modelTurn?.parts ?? []) {
            if (part.inlineData?.data && computePcm16Base64Rms(part.inlineData.data) >= 0.0015) {
              relayToUserPeers({
                type: 'translate:audio_out',
                channelKey: 'call_main',
                speakerRole: 'receiver',
                audio: part.inlineData.data,
                latencyMs,
                targetLang: userLang,
                speakerName: `${callerLabel} (OG Voice)`,
              });
            }
          }

          const callerOutEnded =
            Boolean(content.outputTranscription) &&
            !content.outputTranscription?.text &&
            callerOutputBuf.trim().length > 0;

          if (content.turnComplete || content.generationComplete || callerOutEnded) {
            const orig = callerInputBuf.trim();
            const trans = callerOutputBuf.trim();
            callerInputBuf = '';
            callerOutputBuf = '';

            if (orig && trans) {
              const detected = await detectLanguageCodeFromText(orig);
              if (detected && detected !== userLang && detected !== activeCallerLang) {
                activeCallerLang = detected;
                try {
                  toCallerSession?.close();
                } catch {
                  // ignore
                }
                await connectUserToCallerMirror(detected);
                relayToUserPeers({
                  type: 'translate:partner_lang_detected',
                  channelKey: 'call_main',
                  languageCode: detected,
                });
              }
            }

            relayToUserPeers({
              type: 'translate:turn_complete',
              channelKey: 'call_main',
              speakerRole: 'receiver',
              originalText: orig,
              translatedText: trans,
              sourceLang: activeCallerLang,
              targetLang: userLang,
              speakerUid: 'carrier_pstn',
              speakerName: `${callerLabel} (OG Voice)`,
              latencyMs,
            });
          }
        },
      },
    });
  };

  const connectUserToCallerMirror = async (callerLang: string) => {
    // Omitting speechConfig lets gemini-4-live-translate mirror the User's OG voice directly to the phone caller
    toCallerSession = await liveAi.live.connect({
      model: 'gemini-4-live-translate',
      config: {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        translationConfig: {
          targetLanguageCode: callerLang,
          echoTargetLanguage: false,
        },
      },
      callbacks: {
        onmessage: (message: LiveServerMessage) => {
          if (closed || !streamSid) return;
          const content = message.serverContent as
            | (NonNullable<LiveServerMessage['serverContent']> & {
                generationComplete?: boolean;
                inputTranscription?: { text?: string; languageCode?: string };
                outputTranscription?: { text?: string; languageCode?: string };
              })
            | undefined;
          if (!content) return;
          const latencyMs = Math.max(120, Math.min(4500, Date.now() - lastAudioAt));

          if (content.inputTranscription?.text) {
            userInputBuf += content.inputTranscription.text;
            relayToUserPeers({
              type: 'translate:subtitle',
              channelKey: 'call_main',
              kind: 'input',
              speakerRole: 'user',
              speakerName: 'You (OG Voice)',
              text: userInputBuf,
              latencyMs,
            });
          }

          if (content.outputTranscription?.text) {
            userOutputBuf += content.outputTranscription.text;
            relayToUserPeers({
              type: 'translate:subtitle',
              channelKey: 'call_main',
              kind: 'output',
              speakerRole: 'user',
              speakerName: 'You (OG Voice)',
              text: userOutputBuf,
              latencyMs,
            });
          }

          for (const part of content.modelTurn?.parts ?? []) {
            if (
              part.inlineData?.data &&
              twilioWs.readyState === WebSocket.OPEN &&
              computePcm16Base64Rms(part.inlineData.data) >= 0.0015
            ) {
              const payload = pcm24kToMulaw8kBase64(part.inlineData.data);
              twilioWs.send(
                JSON.stringify({
                  event: 'media',
                  streamSid,
                  media: { payload },
                }),
              );
            }
          }

          const userOutEnded =
            Boolean(content.outputTranscription) &&
            !content.outputTranscription?.text &&
            userOutputBuf.trim().length > 0;

          if (content.turnComplete || content.generationComplete || userOutEnded) {
            relayToUserPeers({
              type: 'translate:turn_complete',
              channelKey: 'call_main',
              speakerRole: 'user',
              originalText: userInputBuf.trim(),
              translatedText: userOutputBuf.trim(),
              sourceLang,
              targetLang: callerLang,
              speakerUid: targetUid || 'user',
              speakerName: 'You (OG Voice)',
              latencyMs,
            });
            userInputBuf = '';
            userOutputBuf = '';
          }
        },
      },
    });
    const entry = activePstnCalls.get(callSid);
    if (entry) {
      entry.session = toCallerSession;
    }
  };

  twilioWs.on('message', async (raw) => {
    let data: Record<string, unknown>;
    try {
      data = JSON.parse(raw.toString()) as Record<string, unknown>;
    } catch {
      return;
    }

    if (data.event === 'start') {
      const startObj = (data.start || {}) as Record<string, unknown>;
      streamSid = String(startObj.streamSid || '');
      const customParams = (startObj.customParameters || {}) as Record<string, string>;
      sourceLang = customParams.sourceLang || 'ta';
      targetLang = customParams.targetLang || 'auto';
      targetUid = customParams.uid || null;
      callSid = customParams.callSid || streamSid || `pstn_${Date.now()}`;
      callerLabel = customParams.callerNumber || 'Mobile Caller';
      activeCallerLang =
        targetLang === 'auto' ? (sourceLang === 'en' ? 'ta' : 'en') : targetLang;

      const pstnEntry: ActivePstnCall = {
        callSid,
        uid: targetUid,
        callerNumber: callerLabel,
        sourceLang,
        targetLang: activeCallerLang,
        session: null,
      };
      activePstnCalls.set(callSid, pstnEntry);

      if (process.env.GEMINI_API_KEY) {
        try {
          await Promise.all([
            connectCallerToUserMirror(sourceLang),
            connectUserToCallerMirror(activeCallerLang),
          ]);
        } catch (err) {
          console.error('PSTN Gemini Live connect error:', err);
        }
      }
    } else if (data.event === 'media' && toUserSession) {
      lastAudioAt = Date.now();
      const media = (data.media || {}) as Record<string, unknown>;
      const payload = String(media.payload || '');
      if (payload) {
        try {
          toUserSession.sendRealtimeInput({
            audio: {
              data: mulaw8kToPcm16kBase64(payload),
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } catch {
          // ignore
        }
      }
    } else if (data.event === 'stop') {
      closed = true;
      if (callSid) activePstnCalls.delete(callSid);
      try {
        toUserSession?.close();
        toCallerSession?.close();
      } catch {
        // ignore
      }
    }
  });

  twilioWs.on('close', () => {
    closed = true;
    if (callSid) activePstnCalls.delete(callSid);
    try {
      toUserSession?.close();
      toCallerSession?.close();
    } catch {
      // ignore
    }
  });
});

// Mount Vite in development or serve static dist/ in production
async function attachFrontend() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Production build not found. Run npm run build.');
      }
    });
  }
}

attachFrontend().then(() => {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`TalkBridge AI server running on http://0.0.0.0:${PORT}`);
  });
});
