import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../../server.ts';
import type { VoiceProvider } from '../infrastructure/tts/types.ts';

async function withTtsTestServer(
  ttsProviders: Partial<
    Record<'chatterbox' | 'elevenlabs' | 'gemini' | 'vozsur', VoiceProvider>
  >,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-tts-'));
  const storePath = path.join(tempDir, 'pilot-store.json');
  const app = await createAppServer({
    storePath,
    enableVite: false,
    ttsProviders,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

function makeMockProvider(
  id: 'chatterbox' | 'elevenlabs' | 'gemini' | 'vozsur',
  shouldFail = false
): VoiceProvider {
  return {
    id,
    label: `Mock ${id}`,
    getConfigStatus: () => ({
      provider: id,
      label: `Mock ${id}`,
      configured: !shouldFail,
      missingEnvVars: shouldFail ? [`${id.toUpperCase()}_KEY`] : [],
      defaultModel: `${id}-model`,
      supportedModels: [{ id: `${id}-model`, label: `${id}-model`, costNote: 'mock' }],
      personaVoices: {
        valentina: { voiceId: 'v1', voiceLabel: 'V1', equivalenceNotice: 'mock' },
        mateo: { voiceId: 'm1', voiceLabel: 'M1', equivalenceNotice: 'mock' },
      },
      commercialNotice: 'mock',
    }),
    synthesize: async (params) => {
      if (shouldFail) {
        return {
          ok: false,
          provider: id,
          providerLabel: `Mock ${id}`,
          persona: params.persona,
          comparisonMode: params.comparisonMode,
          model: `${id}-model`,
          voiceId: 'v1',
          voiceLabel: 'V1',
          voiceEquivalenceNotice: 'mock',
          audioBase64: null,
          mimeType: null,
          format: null,
          sizeBytes: null,
          audioDurationSeconds: null,
          latencyMs: 12,
          estimatedCostUsd: null,
          costBasisNote: 'mock',
          errorCode: 'service_unavailable',
          errorMessage: `Fallo simulado de ${id}`,
          evaluatedAt: new Date().toISOString(),
        };
      }
      return {
        ok: true,
        provider: id,
        providerLabel: `Mock ${id}`,
        persona: params.persona,
        comparisonMode: params.comparisonMode,
        model: `${id}-model`,
        voiceId: 'v1',
        voiceLabel: 'V1',
        voiceEquivalenceNotice: 'mock',
        audioBase64: Buffer.from('mock-audio').toString('base64'),
        mimeType: 'audio/wav',
        format: 'wav',
        sizeBytes: 10,
        audioDurationSeconds: 0.4,
        latencyMs: 25,
        estimatedCostUsd: 0.0001,
        costBasisNote: 'mock',
        evaluatedAt: new Date().toISOString(),
      };
    },
  };
}

test('TTS endpoints restrict access to admin, validate input, do not silent-fallback, and enforce rate limit', async () => {
  await withTtsTestServer(
    {
      chatterbox: makeMockProvider('chatterbox', true),
      elevenlabs: makeMockProvider('elevenlabs', false),
      gemini: makeMockProvider('gemini', false),
      vozsur: makeMockProvider('vozsur', false),
    },
    async (baseUrl) => {
      // 1. Non-admin roles blocked (403)
      for (const role of ['comercio', 'emprendedor', 'repartidor']) {
        const statusBlocked = await fetch(`${baseUrl}/api/tts/status?role=${role}`, {
          headers: { 'x-pilot-role': role },
        });
        assert.equal(statusBlocked.status, 403);

        const evalBlocked = await fetch(`${baseUrl}/api/tts/evaluate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-pilot-role': role },
          body: JSON.stringify({
            provider: 'gemini',
            persona: 'valentina',
            text: 'Hola Delivery Plus',
            comparisonMode: 'comparable_neutral',
            actorRole: role,
          }),
        });
        assert.equal(evalBlocked.status, 403);
      }

      // 2. Admin can read status
      const adminStatus = await fetch(`${baseUrl}/api/tts/status?role=admin`, {
        headers: { 'x-pilot-role': 'admin' },
      });
      assert.equal(adminStatus.status, 200);
      const statusJson = (await adminStatus.json()) as {
        providers: unknown[];
        externalProbeNotice: string;
      };
      assert.equal(statusJson.providers.length, 4);
      assert.ok(statusJson.externalProbeNotice.includes('tts-delivery.onrender.com'));

      // 3. Invalid text rejected (400)
      const invalidRes = await fetch(`${baseUrl}/api/tts/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-pilot-role': 'admin' },
        body: JSON.stringify({
          provider: 'gemini',
          persona: 'valentina',
          text: 'abc',
          comparisonMode: 'comparable_neutral',
          actorRole: 'admin',
        }),
      });
      assert.equal(invalidRes.status, 400);

      // 4. Failing provider returns explicit error with NO silent fallback to Gemini/ElevenLabs
      const failRes = await fetch(`${baseUrl}/api/tts/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-pilot-role': 'admin' },
        body: JSON.stringify({
          provider: 'chatterbox',
          persona: 'valentina',
          text: 'Prueba sin fallback silencioso',
          comparisonMode: 'comparable_neutral',
          actorRole: 'admin',
        }),
      });
      assert.equal(failRes.status, 200);
      const failJson = (await failRes.json()) as {
        result: { ok: boolean; provider: string; errorCode: string };
      };
      assert.equal(failJson.result.ok, false);
      assert.equal(failJson.result.provider, 'chatterbox');
      assert.equal(failJson.result.errorCode, 'service_unavailable');

      // 5. Successful evaluation + sanitized metrics check (no text or audio stored)
      const okRes = await fetch(`${baseUrl}/api/tts/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-pilot-role': 'admin' },
        body: JSON.stringify({
          provider: 'gemini',
          persona: 'mateo',
          text: 'Texto privado de prueba 123',
          comparisonMode: 'comparable_neutral',
          actorRole: 'admin',
        }),
      });
      assert.equal(okRes.status, 200);

      const statusAfter = (await (
        await fetch(`${baseUrl}/api/tts/status?role=admin`, {
          headers: { 'x-pilot-role': 'admin' },
        })
      ).json()) as { metrics: Record<string, unknown>[] };
      assert.equal(statusAfter.metrics.length, 2);
      const serialized = JSON.stringify(statusAfter.metrics);
      assert.equal(serialized.includes('Texto privado de prueba 123'), false);
      assert.equal(serialized.includes('audioBase64'), false);

      // 6. Rate limiter triggers 429 on 16th request (already used 2 above -> 13 more allowed, 16th = 429)
      for (let i = 0; i < 13; i += 1) {
        const res = await fetch(`${baseUrl}/api/tts/evaluate`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-pilot-role': 'admin' },
          body: JSON.stringify({
            provider: 'elevenlabs',
            persona: 'valentina',
            text: 'Prueba limite de tasa',
            comparisonMode: 'comparable_neutral',
            actorRole: 'admin',
          }),
        });
        assert.equal(res.status, 200);
      }
      const rateLimited = await fetch(`${baseUrl}/api/tts/evaluate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-pilot-role': 'admin' },
        body: JSON.stringify({
          provider: 'elevenlabs',
          persona: 'valentina',
          text: 'Prueba limite excedido',
          comparisonMode: 'comparable_neutral',
          actorRole: 'admin',
        }),
      });
      assert.equal(rateLimited.status, 429);
    }
  );
});
