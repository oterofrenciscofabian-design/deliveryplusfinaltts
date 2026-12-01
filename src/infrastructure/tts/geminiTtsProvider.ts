import { GoogleGenAI } from '@google/genai';
import {
  computeWavDurationSeconds,
  type TtsEvaluationResult,
  type TtsProviderConfigStatus,
  type VoicePersonaId,
} from '../../domain/ttsEvaluation.ts';
import {
  buildFailedTtsResult,
  isAbortOrTimeoutError,
  sanitizeProviderErrorMessage,
  type VoiceProvider,
  type VoiceSynthesizeParams,
} from './types.ts';

export interface GeminiClientLike {
  models: {
    generateContent: (params: Record<string, unknown>) => Promise<{
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: {
              data?: string;
              mimeType?: string;
            };
          }>;
        };
      }>;
      usageMetadata?: {
        promptTokenCount?: number;
        candidatesTokenCount?: number;
      };
    }>;
  };
}

export interface GeminiTtsProviderOptions {
  apiKey?: string;
  timeoutMs?: number;
  clientFactory?: (apiKey: string) => GeminiClientLike;
}

const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_MODEL = 'gemini-3.8-flash-lite-tts';

const MODEL_PRICING_PER_1M: Record<
  string,
  { inputTextUsd: number; outputAudioUsd: number; note: string }
> = {
  'gemini-3.8-flash-lite-tts': {
    inputTextUsd: 0.5,
    outputAudioUsd: 6.0,
    note: 'Estimación teórica de lista (pendiente de comprobar en facturación real): USD 0,50 / 1M tokens input texto y USD 6,00 / 1M tokens audio salida.',
  },
  'gemini-3.8-flash-tts': {
    inputTextUsd: 0.5,
    outputAudioUsd: 9.0,
    note: 'Estimación teórica de lista (pendiente de comprobar en facturación real): USD 0,50 / 1M tokens input texto y USD 9,00 / 1M tokens audio salida.',
  },
};

const PERSONA_VOICES: TtsProviderConfigStatus['personaVoices'] = {
  valentina: {
    voiceId: 'Kore',
    voiceLabel: 'Kore (voz femenina prebuilt)',
    equivalenceNotice:
      'Voz prebuilt femenina de Gemini; no trae selector nativo de acento argentino, aunque el modo optimizado sugiere tono rioplatense.',
  },
  mateo: {
    voiceId: 'Charon',
    voiceLabel: 'Charon (voz masculina prebuilt)',
    equivalenceNotice:
      'Voz prebuilt masculina de Gemini; no trae selector nativo de acento argentino, aunque el modo optimizado sugiere tono rioplatense.',
  },
};

const OPTIMIZED_STYLES: Record<VoicePersonaId, string> = {
  valentina:
    'Voz femenina cálida, cercana y empática en español argentino rioplatense (Posadas, Misiones), ritmo natural y pronunciación clara.',
  mateo:
    'Voz masculina amable, serena y resolutiva en español argentino, ritmo claro para coordinación operativa.',
};

function defaultClientFactory(apiKey: string): GeminiClientLike {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
      timeout: DEFAULT_TIMEOUT_MS,
    },
  }) as unknown as GeminiClientLike;
}

export function createGeminiTtsProvider(options: GeminiTtsProviderOptions = {}): VoiceProvider {
  const getApiKey = () => (options.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const clientFactory = options.clientFactory ?? defaultClientFactory;

  return {
    id: 'gemini',
    label: 'Gemini TTS (@google/genai)',

    getConfigStatus(): TtsProviderConfigStatus {
      const key = getApiKey();
      return {
        provider: 'gemini',
        label: 'Gemini TTS (@google/genai)',
        configured: key.length > 0,
        missingEnvVars: key ? [] : ['GEMINI_API_KEY'],
        defaultModel: DEFAULT_MODEL,
        supportedModels: [
          {
            id: 'gemini-3.8-flash-lite-tts',
            label: 'Gemini 3.8 Flash-Lite TTS (recomendado costo/latencia)',
            costNote: 'Estimación teórica: USD 0,50/1M in + USD 6,00/1M out audio (a validar en factura).',
          },
          {
            id: 'gemini-3.8-flash-tts',
            label: 'Gemini 3.8 Flash TTS (expresivo / voice design)',
            costNote: 'Estimación teórica: USD 0,50/1M in + USD 9,00/1M out audio (a validar en factura).',
          },
        ],
        personaVoices: PERSONA_VOICES,
        commercialNotice:
          'Genera WAV 24kHz mono completo en llamada unaria. Conviene evaluar si las voces prebuilt suenan suficientemente argentinas para Villa Cabello.',
      };
    },

    async synthesize(params: VoiceSynthesizeParams, externalSignal?: AbortSignal): Promise<TtsEvaluationResult> {
      const startedAt = Date.now();
      const personaVoice = PERSONA_VOICES[params.persona];
      const model = params.modelOverride || DEFAULT_MODEL;
      const voiceId = params.voiceIdOverride || personaVoice.voiceId;
      const pricing = MODEL_PRICING_PER_1M[model] ?? {
        inputTextUsd: 0,
        outputAudioUsd: 0,
        note: `Sin tarifa fija mapeada para ${model}.`,
      };

      const fail = (errorCode: TtsEvaluationResult['errorCode'], errorMessage: string): TtsEvaluationResult =>
        buildFailedTtsResult({
          provider: 'gemini',
          providerLabel: 'Gemini TTS (@google/genai)',
          persona: params.persona,
          comparisonMode: params.comparisonMode,
          model,
          voiceId,
          voiceLabel: params.voiceIdOverride
            ? `Voz prebuilt (${params.voiceIdOverride})`
            : personaVoice.voiceLabel,
          voiceEquivalenceNotice: personaVoice.equivalenceNotice,
          latencyMs: Date.now() - startedAt,
          costBasisNote: pricing.note,
          errorCode: errorCode ?? 'service_unavailable',
          errorMessage,
        });

      const apiKey = getApiKey();
      if (!apiKey) {
        return fail(
          'not_configured',
          'Falta configurar GEMINI_API_KEY en el servidor para evaluar Gemini TTS.'
        );
      }

      if (externalSignal?.aborted) {
        return fail('timeout', 'La solicitud a Gemini TTS fue cancelada.');
      }

      let timeoutId: ReturnType<typeof setTimeout> | undefined;
      let onAbort: (() => void) | undefined;

      try {
        const ai = clientFactory(apiKey);
        const part: Record<string, unknown> = {
          text: params.text,
        };
        if (params.comparisonMode === 'provider_optimized') {
          part.speechMetadata = {
            style: OPTIMIZED_STYLES[params.persona],
          };
        }

        const requestPromise = ai.models.generateContent({
          model,
          contents: [
            {
              role: 'user',
              parts: [part],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: voiceId,
                },
              },
            },
          },
        });

        const guardPromise = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            reject(new DOMException('Timeout al consultar Gemini TTS', 'TimeoutError'));
          }, timeoutMs);
          if (externalSignal) {
            onAbort = () => reject(new DOMException('Cancelado', 'AbortError'));
            externalSignal.addEventListener('abort', onAbort, { once: true });
          }
        });

        const response = await Promise.race([requestPromise, guardPromise]);

        const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        const base64Audio = inlineData?.data;
        if (!base64Audio || typeof base64Audio !== 'string') {
          return fail(
            'service_unavailable',
            'Gemini TTS no devolvió datos de audio en candidates[0].content.parts[0].inlineData.'
          );
        }

        const bytes = new Uint8Array(Buffer.from(base64Audio, 'base64'));
        if (bytes.byteLength === 0) {
          return fail('service_unavailable', 'Gemini TTS devolvió un buffer de audio vacío.');
        }

        const audioDurationSeconds = computeWavDurationSeconds(bytes);
        const mimeType = inlineData?.mimeType || 'audio/wav';
        const promptTokens = response.usageMetadata?.promptTokenCount;
        const outputTokens = response.usageMetadata?.candidatesTokenCount;

        let estimatedCostUsd: number | null = null;
        if (
          typeof promptTokens === 'number' &&
          typeof outputTokens === 'number' &&
          pricing.outputAudioUsd > 0
        ) {
          estimatedCostUsd = Number(
            (
              (promptTokens / 1_000_000) * pricing.inputTextUsd +
              (outputTokens / 1_000_000) * pricing.outputAudioUsd
            ).toFixed(6)
          );
        }

        return {
          ok: true,
          provider: 'gemini',
          providerLabel: 'Gemini TTS (@google/genai)',
          persona: params.persona,
          comparisonMode: params.comparisonMode,
          model,
          voiceId,
          voiceLabel: params.voiceIdOverride
            ? `Voz prebuilt (${params.voiceIdOverride})`
            : personaVoice.voiceLabel,
          voiceEquivalenceNotice: personaVoice.equivalenceNotice,
          audioBase64: base64Audio,
          mimeType,
          format: mimeType.includes('wav') ? 'wav' : 'audio',
          sizeBytes: bytes.byteLength,
          audioDurationSeconds,
          latencyMs: Date.now() - startedAt,
          estimatedCostUsd,
          costBasisNote:
            estimatedCostUsd !== null
              ? `${pricing.note} (Calculado con usageMetadata real: ${promptTokens} in / ${outputTokens} out tokens).`
              : `${pricing.note} (La respuesta no incluyó conteo de tokens; costo exacto pendiente de usageMetadata).`,
          evaluatedAt: new Date().toISOString(),
        };
      } catch (err) {
        if (isAbortOrTimeoutError(err)) {
          return fail(
            'timeout',
            `Gemini TTS superó el límite de ${Math.round(timeoutMs / 1000)}s o fue cancelado.`
          );
        }
        const safeMsg = sanitizeProviderErrorMessage(err);
        if (/401|403|api key|permission|unauthenticated/i.test(safeMsg)) {
          return fail('auth_failed', `Gemini TTS rechazó la clave o permisos: ${safeMsg}`);
        }
        if (/429|quota|resource_exhausted/i.test(safeMsg)) {
          return fail('quota_exceeded', `Gemini TTS alcanzó límite de cuota: ${safeMsg}`);
        }
        if (/400|invalid/i.test(safeMsg)) {
          return fail('invalid_input', `Gemini TTS rechazó parámetros: ${safeMsg}`);
        }
        return fail('service_unavailable', safeMsg);
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
        if (externalSignal && onAbort) {
          externalSignal.removeEventListener('abort', onAbort);
        }
      }
    },
  };
}
