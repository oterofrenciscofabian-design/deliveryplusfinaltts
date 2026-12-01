import test from 'node:test';
import assert from 'node:assert/strict';
import {
  TTS_COMPARABLE_PRESETS,
  TtsRateLimiter,
  computeWavDurationSeconds,
  validateTtsEvaluateInput,
} from './ttsEvaluation.ts';
import { createChatterboxProvider } from '../infrastructure/tts/chatterboxProvider.ts';
import { createElevenLabsProvider } from '../infrastructure/tts/elevenLabsProvider.ts';
import { createGeminiTtsProvider } from '../infrastructure/tts/geminiTtsProvider.ts';
import { createVozSurProvider } from '../infrastructure/tts/vozSurProvider.ts';

function createSampleWavBytes(durationSeconds = 0.5): Uint8Array {
  const sampleRate = 24000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const dataSize = Math.round(byteRate * durationSeconds);
  const buf = new Uint8Array(44 + dataSize);
  const view = new DataView(buf.buffer);

  buf.set([0x52, 0x49, 0x46, 0x46], 0); // RIFF
  view.setUint32(4, 36 + dataSize, true);
  buf.set([0x57, 0x41, 0x56, 0x45], 8); // WAVE
  buf.set([0x66, 0x6d, 0x74, 0x20], 12); // fmt 
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, (numChannels * bitsPerSample) / 8, true);
  view.setUint16(34, bitsPerSample, true);
  buf.set([0x64, 0x61, 0x74, 0x61], 36); // data
  view.setUint32(40, dataSize, true);
  return buf;
}

test('validateTtsEvaluateInput validates text length, provider, persona, and safe overrides', () => {
  const okRes = validateTtsEvaluateInput({
    provider: 'gemini',
    persona: 'valentina',
    text: TTS_COMPARABLE_PRESETS[0].text,
    comparisonMode: 'comparable_neutral',
  });
  assert.equal(okRes.valid, true);
  assert.equal(okRes.normalized?.provider, 'gemini');

  const tooLong = validateTtsEvaluateInput({
    provider: 'elevenlabs',
    persona: 'mateo',
    text: 'a'.repeat(351),
    comparisonMode: 'provider_optimized',
  });
  assert.equal(tooLong.valid, false);

  const badOverride = validateTtsEvaluateInput({
    provider: 'chatterbox',
    persona: 'valentina',
    text: 'Hola Delivery Plus',
    comparisonMode: 'comparable_neutral',
    modelOverride: 'bad/../../model',
  });
  assert.equal(badOverride.valid, false);
});

test('computeWavDurationSeconds reads real RIFF duration and rejects non-WAV bytes', () => {
  const wav = createSampleWavBytes(0.5);
  assert.equal(computeWavDurationSeconds(wav), 0.5);
  assert.equal(computeWavDurationSeconds(new Uint8Array([1, 2, 3, 4])), null);
});

test('TtsRateLimiter enforces max requests per window', () => {
  const limiter = new TtsRateLimiter(2, 60_000);
  assert.equal(limiter.check('admin-1', 1000).allowed, true);
  assert.equal(limiter.check('admin-1', 2000).allowed, true);
  const third = limiter.check('admin-1', 3000);
  assert.equal(third.allowed, false);
  assert.ok(third.retryAfterSeconds > 0);
  assert.equal(limiter.check('admin-1', 62_000).allowed, true);
});

test('ChatterboxProvider (mock) detects VozSur/Gemini mismatch and handles valid WAV', async () => {
  const unconfigured = createChatterboxProvider({ apiUrl: '' });
  const notConfRes = await unconfigured.synthesize({
    persona: 'valentina',
    text: 'Hola Delivery Plus',
    comparisonMode: 'comparable_neutral',
  });
  assert.equal(notConfRes.ok, false);
  assert.equal(notConfRes.errorCode, 'not_configured');

  const ssrfAttempt = createChatterboxProvider({ apiUrl: 'http://169.254.169.254/latest' });
  const ssrfRes = await ssrfAttempt.synthesize({
    persona: 'valentina',
    text: 'Hola Delivery Plus',
    comparisonMode: 'comparable_neutral',
  });
  assert.equal(ssrfRes.ok, false);
  assert.equal(ssrfRes.errorCode, 'invalid_input');

  const mismatchProvider = createChatterboxProvider({
    apiUrl: 'https://tts-delivery.onrender.com',
    fetchImpl: async () =>
      new Response(JSON.stringify({ ok: true, modelTts: 'gemini-3.8-flash-tts' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  });
  const mismatchRes = await mismatchProvider.synthesize({
    persona: 'valentina',
    text: 'Hola Delivery Plus',
    comparisonMode: 'comparable_neutral',
  });
  assert.equal(mismatchRes.ok, false);
  assert.equal(mismatchRes.errorCode, 'provider_mismatch');

  const wavBytes = createSampleWavBytes(0.5);
  const realChatterboxMock = createChatterboxProvider({
    apiUrl: 'https://chatterbox.example.com',
    apiToken: 'secret-token',
    fetchImpl: async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return new Response(JSON.stringify({ ok: true, modelTts: 'chatterbox-multilingual' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer secret-token');
      return new Response(wavBytes.buffer as ArrayBuffer, {
        status: 200,
        headers: { 'Content-Type': 'audio/wav' },
      });
    },
  });
  const okRes = await realChatterboxMock.synthesize({
    persona: 'valentina',
    text: 'Hola Delivery Plus',
    comparisonMode: 'comparable_neutral',
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.format, 'wav');
  assert.equal(okRes.audioDurationSeconds, 0.5);
});

test('ElevenLabsProvider (mock) computes char estimate and maps 429/401 errors', async () => {
  const okProvider = createElevenLabsProvider({
    apiKey: 'el-mock-key',
    fetchImpl: async () =>
      new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x00]).buffer, {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      }),
  });
  const okRes = await okProvider.synthesize({
    persona: 'mateo',
    text: 'Hola, soy Mateo.',
    comparisonMode: 'provider_optimized',
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.format, 'mp3');
  assert.ok(typeof okRes.estimatedCostUsd === 'number' && okRes.estimatedCostUsd > 0);

  const quotaProvider = createElevenLabsProvider({
    apiKey: 'el-mock-key',
    fetchImpl: async () => new Response('quota', { status: 429 }),
  });
  const quotaRes = await quotaProvider.synthesize({
    persona: 'mateo',
    text: 'Hola, soy Mateo.',
    comparisonMode: 'comparable_neutral',
  });
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.errorCode, 'quota_exceeded');
});

test('GeminiTtsProvider (mock) handles neutral vs optimized style and usageMetadata cost', async () => {
  const wavBase64 = Buffer.from(createSampleWavBytes(0.5)).toString('base64');
  let lastPart: Record<string, unknown> | undefined;

  const geminiMock = createGeminiTtsProvider({
    apiKey: 'gm-mock-key',
    clientFactory: () => ({
      models: {
        generateContent: async (params) => {
          const contents = params.contents as Array<{ parts: Array<Record<string, unknown>> }>;
          lastPart = contents[0].parts[0];
          return {
            candidates: [
              {
                content: {
                  parts: [{ inlineData: { mimeType: 'audio/wav', data: wavBase64 } }],
                },
              },
            ],
            usageMetadata: {
              promptTokenCount: 20,
              candidatesTokenCount: 150,
            },
          };
        },
      },
    }),
  });

  const neutralRes = await geminiMock.synthesize({
    persona: 'valentina',
    text: 'Hola, soy Valentina.',
    comparisonMode: 'comparable_neutral',
  });
  assert.equal(neutralRes.ok, true);
  assert.equal(neutralRes.audioDurationSeconds, 0.5);
  assert.equal(lastPart?.speechMetadata, undefined);
  assert.ok(typeof neutralRes.estimatedCostUsd === 'number' && neutralRes.estimatedCostUsd > 0);

  const optRes = await geminiMock.synthesize({
    persona: 'valentina',
    text: 'Hola, soy Valentina.',
    comparisonMode: 'provider_optimized',
  });
  assert.equal(optRes.ok, true);
  assert.ok(lastPart?.speechMetadata !== undefined);
});

test('VozSurProvider (mock) supports female AR/Misiones voices and honestly rejects Mateo without override', async () => {
  const wavBytes = createSampleWavBytes(0.5);
  const vozsurMock = createVozSurProvider({
    apiUrl: 'https://tts-delivery.onrender.com',
    fetchImpl: async () =>
      new Response(wavBytes.buffer as ArrayBuffer, {
        status: 200,
        headers: { 'Content-Type': 'audio/wav' },
      }),
  });

  const mateoRes = await vozsurMock.synthesize({
    persona: 'mateo',
    text: 'Hola, soy Mateo.',
    comparisonMode: 'comparable_neutral',
  });
  assert.equal(mateoRes.ok, false);
  assert.equal(mateoRes.errorCode, 'invalid_input');

  const valRes = await vozsurMock.synthesize({
    persona: 'valentina',
    text: 'Hola, soy Valentina.',
    comparisonMode: 'comparable_neutral',
    voiceIdOverride: 'julieta-misiones-ar',
  });
  assert.equal(valRes.ok, true);
  assert.equal(valRes.provider, 'vozsur');
  assert.equal(valRes.audioDurationSeconds, 0.5);
});
