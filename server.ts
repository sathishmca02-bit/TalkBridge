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
  const existingBridge = peer.liveSessions.get(params.channelKey);
  if (existingBridge) {
    existingBridge.closed = true;
    try {
      existingBridge.session?.close();
    } catch {
      // ignore close errors
    }
    peer.liveSessions.delete(params.channelKey);
  }

  if (!process.env.GEMINI_API_KEY) {
    sendJson(peer.ws, {
      type: 'translate:error',
      channelKey: params.channelKey,
      error: 'GEMINI_API_KEY is missing on the server.',
    });
    return;
  }

  const isCompanion = params.mode === 'companion';
  const langA = getLanguageByCode(params.sourceLang).name;
  const isAutoPartner = !params.targetLang || params.targetLang === 'auto';
  const concreteTargetLang = isAutoPartner
    ? params.sourceLang === 'en'
      ? 'ta'
      : 'en'
    : params.targetLang;
  const langB = getLanguageByCode(concreteTargetLang).name;

  const modelName = isCompanion ? 'gemini-4-live' : 'gemini-4-live-translate';
  const config: Record<string, unknown> = isCompanion
    ? {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        systemInstruction:
          `You are a live simultaneous phone-call interpreter for a user whose native language is ${langA}. ` +
          `Listen continuously and automatically track the other caller's language (${
            isAutoPartner
              ? `auto-detect whichever non-${langA} language they speak, such as English, Hindi, Telugu, Malayalam, Kannada, French, Arabic, Spanish, Japanese, etc.; assume ${langB} only if they haven't spoken yet`
              : `start with ${langB}, and if they speak a different non-${langA} language, automatically switch to that detected language`
          }). ` +
          `Rule 1: Whenever someone speaks ANY language other than ${langA}, remember that language as the other caller's language, and immediately speak ONLY the natural ${langA} translation. ` +
          `Rule 2: Whenever someone speaks ${langA}, immediately translate and speak ONLY in the other caller's detected language. ` +
          `Do not add greetings, explanations, or commentary—speak only the pure translation.`,
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: params.presetVoiceName || 'Zephyr',
            },
          },
        },
      }
    : {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        translationConfig: {
          targetLanguageCode: concreteTargetLang,
          echoTargetLanguage: false,
        },
      };

  if (!isCompanion && params.voiceMode === 'preset_fallback' && params.presetVoiceName) {
    config.speechConfig = {
      voiceConfig: {
        prebuiltVoiceConfig: {
          voiceName: params.presetVoiceName,
        },
      },
    };
  }

  const bridge: LiveTranslationBridge = {
    channelKey: params.channelKey,
    targetLang: params.targetLang,
    sourceLang: params.sourceLang,
    forwardToClientId: params.forwardToClientId ?? null,
    session: null,
    pendingAudio: [],
    lastAudioAt: Date.now(),
    closed: false,
  };

  // Register immediately so audio arriving during handshake is buffered instead of dropped
  peer.liveSessions.set(params.channelKey, bridge);

  let currentInputBuffer = '';
  let currentOutputBuffer = '';

  try {
    const session = await liveAi.live.connect({
      model: modelName,
      config,
      callbacks: {
        onopen: () => {
          sendJson(peer.ws, {
            type: 'translate:ready',
            channelKey: params.channelKey,
            targetLang: params.targetLang,
            voiceMode: params.voiceMode,
          });
        },
        onmessage: (message: LiveServerMessage) => {
          if (bridge.closed) return;
          const content = message.serverContent;
          const now = Date.now();
          const latencyMs = Math.max(120, Math.min(4500, now - bridge.lastAudioAt));

          const recipient = bridge.forwardToClientId
            ? peers.get(bridge.forwardToClientId)
            : peer;

          if (content?.inputTranscription?.text) {
            currentInputBuffer += content.inputTranscription.text;
            const payload = {
              type: 'translate:subtitle',
              channelKey: params.channelKey,
              kind: 'input',
              text: currentInputBuffer,
              delta: content.inputTranscription.text,
              sourceLang: bridge.sourceLang,
              targetLang: bridge.targetLang,
              speakerUid: peer.uid,
              speakerName: peer.displayName,
              latencyMs,
            };
            sendJson(peer.ws, payload);
            if (recipient && recipient.clientId !== peer.clientId) {
              sendJson(recipient.ws, payload);
            }
          }

          if (content?.outputTranscription?.text) {
            currentOutputBuffer += content.outputTranscription.text;
            const payload = {
              type: 'translate:subtitle',
              channelKey: params.channelKey,
              kind: 'output',
              text: currentOutputBuffer,
              delta: content.outputTranscription.text,
              sourceLang: bridge.sourceLang,
              targetLang: bridge.targetLang,
              speakerUid: peer.uid,
              speakerName: peer.displayName,
              latencyMs,
            };
            sendJson(peer.ws, payload);
            if (recipient && recipient.clientId !== peer.clientId) {
              sendJson(recipient.ws, payload);
            }
          }

          for (const part of content?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data && recipient) {
              sendJson(recipient.ws, {
                type: 'translate:audio_out',
                channelKey: params.channelKey,
                audio: part.inlineData.data,
                latencyMs,
                targetLang: bridge.targetLang,
                speakerName: peer.displayName,
              });
            }
          }

          if (content?.interrupted && recipient) {
            sendJson(recipient.ws, {
              type: 'translate:interrupted',
              channelKey: params.channelKey,
            });
            currentInputBuffer = '';
            currentOutputBuffer = '';
          }

          if (content?.turnComplete) {
            const finalized = {
              type: 'translate:turn_complete',
              channelKey: params.channelKey,
              originalText: currentInputBuffer.trim(),
              translatedText: currentOutputBuffer.trim(),
              sourceLang: bridge.sourceLang,
              targetLang: bridge.targetLang,
              speakerUid: peer.uid,
              speakerName: peer.displayName,
              latencyMs,
            };
            sendJson(peer.ws, finalized);
            if (recipient && recipient.clientId !== peer.clientId) {
              sendJson(recipient.ws, finalized);
            }
            currentInputBuffer = '';
            currentOutputBuffer = '';
          }
        },
        onerror: (err) => {
          console.error('Gemini Live Translate error:', err);
          sendJson(peer.ws, {
            type: 'translate:error',
            channelKey: params.channelKey,
            error: 'Live translation stream encountered an error.',
          });
        },
        onclose: () => {
          if (!bridge.closed) {
            sendJson(peer.ws, {
              type: 'translate:closed',
              channelKey: params.channelKey,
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
    peer.liveSessions.delete(params.channelKey);
    console.error('Failed to connect Gemini Live Translate:', err);
    sendJson(peer.ws, {
      type: 'translate:error',
      channelKey: params.channelKey,
      error: err instanceof Error ? err.message : 'Unable to start live translation session.',
    });
  }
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
      const bridge = currentPeer.liveSessions.get(channelKey);
      if (bridge && !bridge.closed && audio) {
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
      return;
    }

    if (type === 'translate:stop') {
      const channelKey = String(msg.channelKey || 'default');
      const bridge = currentPeer.liveSessions.get(channelKey);
      if (bridge) {
        bridge.closed = true;
        bridge.pendingAudio = [];
        try {
          bridge.session?.close();
        } catch {
          // ignore
        }
        currentPeer.liveSessions.delete(channelKey);
      }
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
          bridge.session?.close();
        } catch {
          // ignore
        }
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
  let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
  let closed = false;
  let currentInput = '';
  let currentOutput = '';
  let lastAudioAt = Date.now();

  const relayToUserPeers = (payload: unknown) => {
    for (const peer of peers.values()) {
      if (!targetUid || peer.uid === targetUid) {
        sendJson(peer.ws, payload);
      }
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
      const langA = getLanguageByCode(sourceLang).name;
      const isAutoPartner = targetLang === 'auto';
      const langB = isAutoPartner ? 'English' : getLanguageByCode(targetLang).name;

      const pstnEntry: ActivePstnCall = {
        callSid,
        uid: targetUid,
        callerNumber: callerLabel,
        sourceLang,
        targetLang,
        session: null,
      };
      activePstnCalls.set(callSid, pstnEntry);

      if (process.env.GEMINI_API_KEY) {
        try {
          session = await liveAi.live.connect({
            model: 'gemini-4-live',
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              systemInstruction:
                `Simultaneous phone interpreter for a native ${langA} speaker. ` +
                `${
                  isAutoPartner
                    ? `Auto-detect whatever non-${langA} language the other caller speaks (assume ${langB} until they speak). `
                    : `Start with ${langB} or switch automatically if the other caller speaks another non-${langA} language. `
                }` +
                `Translate any non-${langA} speech immediately into ${langA}. Translate any ${langA} speech immediately into the other caller's detected language. Speak only the translation.`,
            },
            callbacks: {
              onopen: () => {
                relayToUserPeers({
                  type: 'translate:ready',
                  channelKey: 'call_main',
                  targetLang,
                  voiceMode: 'preset_fallback',
                });
              },
              onmessage: (message: LiveServerMessage) => {
                if (closed || !streamSid) return;
                const content = message.serverContent;
                const latencyMs = Math.max(120, Math.min(4500, Date.now() - lastAudioAt));

                if (content?.inputTranscription?.text) {
                  currentInput += content.inputTranscription.text;
                  relayToUserPeers({
                    type: 'translate:subtitle',
                    channelKey: 'call_main',
                    kind: 'input',
                    text: currentInput,
                    latencyMs,
                  });
                }

                if (content?.outputTranscription?.text) {
                  currentOutput += content.outputTranscription.text;
                  relayToUserPeers({
                    type: 'translate:subtitle',
                    channelKey: 'call_main',
                    kind: 'output',
                    text: currentOutput,
                    latencyMs,
                  });
                }

                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    if (twilioWs.readyState === WebSocket.OPEN) {
                      const payload = pcm24kToMulaw8kBase64(part.inlineData.data);
                      twilioWs.send(
                        JSON.stringify({
                          event: 'media',
                          streamSid,
                          media: { payload },
                        }),
                      );
                    }
                    relayToUserPeers({
                      type: 'translate:audio_out',
                      channelKey: 'call_main',
                      audio: part.inlineData.data,
                      latencyMs,
                      targetLang,
                      speakerName: callerLabel,
                    });
                  }
                }

                if (content?.turnComplete) {
                  relayToUserPeers({
                    type: 'translate:turn_complete',
                    channelKey: 'call_main',
                    originalText: currentInput.trim(),
                    translatedText: currentOutput.trim(),
                    sourceLang: targetLang,
                    targetLang: sourceLang,
                    speakerUid: 'carrier_pstn',
                    speakerName: callerLabel,
                    latencyMs,
                  });
                  currentInput = '';
                  currentOutput = '';
                }
              },
            },
          });
          pstnEntry.session = session;
        } catch (err) {
          console.error('PSTN Gemini Live connect error:', err);
        }
      }
    } else if (data.event === 'media' && session) {
      lastAudioAt = Date.now();
      const media = (data.media || {}) as Record<string, unknown>;
      const payload = String(media.payload || '');
      if (payload) {
        try {
          session.sendRealtimeInput({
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
        session?.close();
      } catch {
        // ignore
      }
    }
  });

  twilioWs.on('close', () => {
    closed = true;
    if (callSid) activePstnCalls.delete(callSid);
    try {
      session?.close();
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
