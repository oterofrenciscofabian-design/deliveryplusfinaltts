import crypto from 'node:crypto';
import type {
  TtsEvaluationResult,
  TtsMetricRecord,
  TtsProviderId,
} from '../../domain/ttsEvaluation.ts';
import { createChatterboxProvider } from './chatterboxProvider.ts';
import { createElevenLabsProvider } from './elevenLabsProvider.ts';
import { createGeminiTtsProvider } from './geminiTtsProvider.ts';
import { createVozSurProvider } from './vozSurProvider.ts';
import type { VoiceProvider } from './types.ts';

export interface TtsProviderRegistry {
  listProviders(): VoiceProvider[];
  getProvider(id: TtsProviderId): VoiceProvider | undefined;
  recordMetric(result: TtsEvaluationResult): TtsMetricRecord;
  getMetrics(): TtsMetricRecord[];
}

const MAX_METRICS = 30;

export function createTtsProviderRegistry(
  customProviders?: Partial<Record<TtsProviderId, VoiceProvider>>
): TtsProviderRegistry {
  const providers: Record<TtsProviderId, VoiceProvider> = {
    gemini: customProviders?.gemini ?? createGeminiTtsProvider(),
    elevenlabs: customProviders?.elevenlabs ?? createElevenLabsProvider(),
    vozsur: customProviders?.vozsur ?? createVozSurProvider(),
    chatterbox: customProviders?.chatterbox ?? createChatterboxProvider(),
  };

  const metrics: TtsMetricRecord[] = [];

  return {
    listProviders() {
      return [providers.gemini, providers.elevenlabs, providers.vozsur, providers.chatterbox];
    },

    getProvider(id: TtsProviderId) {
      return providers[id];
    },

    recordMetric(result: TtsEvaluationResult): TtsMetricRecord {
      const record: TtsMetricRecord = {
        id: `tts-${crypto.randomUUID().slice(0, 8)}`,
        provider: result.provider,
        model: result.model,
        persona: result.persona,
        comparisonMode: result.comparisonMode,
        ok: result.ok,
        latencyMs: result.latencyMs,
        format: result.format,
        sizeBytes: result.sizeBytes,
        audioDurationSeconds: result.audioDurationSeconds,
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
        evaluatedAt: result.evaluatedAt,
      };
      metrics.unshift(record);
      if (metrics.length > MAX_METRICS) {
        metrics.length = MAX_METRICS;
      }
      return record;
    },

    getMetrics() {
      return [...metrics];
    },
  };
}
