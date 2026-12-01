import {
  computeWavDurationSeconds,
  type TtsEvaluationResult,
  type TtsProviderConfigStatus,
} from '../../domain/ttsEvaluation.ts';
import {
  buildFailedTtsResult,
  isAbortOrTimeoutError,
  sanitizeProviderErrorMessage,
  validateExternalTtsUrl,
  type VoiceProvider,
  type VoiceSynthesizeParams,
} from './types.ts';

export interface VozSurProviderOptions {
  apiUrl?: string;
  apiToken?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 25_000;

const PERSONA_VOICES: TtsProviderConfigStatus['personaVoices'] = {
  valentina: {
    voiceId: 'valentina-ar',
    voiceLabel: 'Valentina Gómez (o Julieta Acosta · Posadas)',
    equivalenceNotice:
      'Referencia externa VozSur (usa internamente Gemini 3.8 Flash TTS). Podés alternar entre valentina-ar (Buenos Aires) y julieta-misiones-ar (Posadas, Misiones).',
  },
  mateo: {
    voiceId: 'unavailable_male_voice',
    voiceLabel: 'Sin voz masculina en VozSur',
    equivalenceNotice:
      'Inspección real de /api/voices en VozSur: sus 7 voces actuales son femeninas; no cuenta con equivalente masculino para Mateo.',
  },
};

function combineAbortSignals(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Timeout al consultar VozSur', 'TimeoutError'));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new DOMException('Cancelado', 'AbortError'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
    },
  };
}

export function createVozSurProvider(options: VozSurProviderOptions = {}): VoiceProvider {
  const getApiUrl = () => (options.apiUrl ?? process.env.VOZSUR_API_URL ?? '').trim();
  const getApiToken = () => (options.apiToken ?? process.env.VOZSUR_API_TOKEN ?? '').trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    id: 'vozsur',
    label: 'VozSur (Referencia aparte)',

    getConfigStatus(): TtsProviderConfigStatus {
      const rawUrl = getApiUrl();
      const validation = rawUrl ? validateExternalTtsUrl(rawUrl) : { valid: false };
      return {
        provider: 'vozsur',
        label: 'VozSur (Referencia aparte)',
        configured: Boolean(rawUrl && validation.valid),
        missingEnvVars: rawUrl ? [] : ['VOZSUR_API_URL'],
        defaultModel: 'tts-1',
        supportedModels: [
          {
            id: 'tts-1',
            label: 'VozSur /v1/audio/speech (motor Gemini 3.8 Flash TTS)',
            costNote:
              'Estimación indirecta según credenciales configuradas en el servidor VozSur (pendiente de comprobar en facturación real).',
          },
        ],
        personaVoices: PERSONA_VOICES,
        commercialNotice:
          'Referencia aparte (no es Chatterbox ni un tercer motor independiente): VozSur envuelve Gemini 3.8 Flash TTS / ElevenLabs con prompts rioplatenses y NEA. Sirve para comparar tu servicio actual frente a las APIs directas.',
      };
    },

    async synthesize(
      params: VoiceSynthesizeParams,
      externalSignal?: AbortSignal
    ): Promise<TtsEvaluationResult> {
      const startedAt = Date.now();
      const personaVoice = PERSONA_VOICES[params.persona];
      const model = params.modelOverride || 'tts-1';
      const voiceId = params.voiceIdOverride || personaVoice.voiceId;
      const costBasisNote =
        'Estimación no verificada: el consumo se imputa a las API keys configuradas dentro del servidor VozSur (Gemini/ElevenLabs).';

      const fail = (
        errorCode: TtsEvaluationResult['errorCode'],
        errorMessage: string
      ): TtsEvaluationResult =>
        buildFailedTtsResult({
          provider: 'vozsur',
          providerLabel: 'VozSur (Referencia aparte)',
          persona: params.persona,
          comparisonMode: params.comparisonMode,
          model,
          voiceId,
          voiceLabel: params.voiceIdOverride
            ? `VozSur (${params.voiceIdOverride})`
            : personaVoice.voiceLabel,
          voiceEquivalenceNotice: personaVoice.equivalenceNotice,
          latencyMs: Date.now() - startedAt,
          costBasisNote,
          errorCode: errorCode ?? 'service_unavailable',
          errorMessage,
        });

      const rawUrl = getApiUrl();
      if (!rawUrl) {
        return fail(
          'not_configured',
          'Falta configurar VOZSUR_API_URL en el servidor para consultar VozSur como referencia.'
        );
      }

      const urlCheck = validateExternalTtsUrl(rawUrl);
      if (!urlCheck.valid || !urlCheck.normalizedUrl) {
        return fail('invalid_input', urlCheck.reason ?? 'VOZSUR_API_URL inválida.');
      }

      if (params.persona === 'mateo' && !params.voiceIdOverride) {
        return fail(
          'invalid_input',
          'VozSur solo expone 7 voces femeninas en su catálogo actual; no tiene voz masculina equivalente para Mateo.'
        );
      }

      const baseUrl = urlCheck.normalizedUrl;
      const token = getApiToken();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (token) {
        headers.Authorization = `Bearer ${token}`;
      }

      const { signal, cleanup } = combineAbortSignals(timeoutMs, externalSignal);

      try {
        const res = await fetchImpl(`${baseUrl}/v1/audio/speech`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model,
            input: params.text,
            voice: voiceId,
            response_format: 'wav',
          }),
          signal,
        });

        if (res.status === 401 || res.status === 403) {
          return fail(
            'auth_failed',
            `VozSur rechazó la autenticación (${res.status}). Revisá VOZSUR_API_TOKEN.`
          );
        }
        if (res.status === 429) {
          return fail('quota_exceeded', 'VozSur devolvió límite de tasa (429).');
        }
        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          return fail(
            res.status >= 500 ? 'service_unavailable' : 'invalid_input',
            `VozSur respondió ${res.status}: ${sanitizeProviderErrorMessage(errText || res.statusText)}`
          );
        }

        const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
        const arrayBuf = await res.arrayBuffer();
        const bytes = new Uint8Array(arrayBuf);
        const looksLikeWav =
          bytes.byteLength >= 12 &&
          String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF' &&
          String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WAVE';

        if (!contentType.startsWith('audio/') && !looksLikeWav) {
          return fail(
            'unsupported_format',
            `VozSur no devolvió audio válido (Content-Type: ${contentType || 'desconocido'}).`
          );
        }
        if (bytes.byteLength === 0) {
          return fail('service_unavailable', 'VozSur devolvió un archivo de audio vacío.');
        }

        const mimeType = contentType.startsWith('audio/')
          ? contentType.split(';')[0]
          : 'audio/wav';
        const format =
          mimeType.includes('mpeg') || mimeType.includes('mp3')
            ? 'mp3'
            : mimeType.includes('ogg')
              ? 'ogg'
              : 'wav';
        const audioDurationSeconds = looksLikeWav ? computeWavDurationSeconds(bytes) : null;

        return {
          ok: true,
          provider: 'vozsur',
          providerLabel: 'VozSur (Referencia aparte)',
          persona: params.persona,
          comparisonMode: params.comparisonMode,
          model,
          voiceId,
          voiceLabel: params.voiceIdOverride
            ? `VozSur (${params.voiceIdOverride})`
            : personaVoice.voiceLabel,
          voiceEquivalenceNotice: personaVoice.equivalenceNotice,
          audioBase64: Buffer.from(bytes).toString('base64'),
          mimeType,
          format,
          sizeBytes: bytes.byteLength,
          audioDurationSeconds,
          latencyMs: Date.now() - startedAt,
          estimatedCostUsd: null,
          costBasisNote,
          evaluatedAt: new Date().toISOString(),
        };
      } catch (err) {
        if (isAbortOrTimeoutError(err)) {
          return fail(
            'timeout',
            `VozSur superó el límite de ${Math.round(timeoutMs / 1000)}s (posible cold start en Render) o fue cancelado.`
          );
        }
        return fail('service_unavailable', sanitizeProviderErrorMessage(err));
      } finally {
        cleanup();
      }
    },
  };
}
