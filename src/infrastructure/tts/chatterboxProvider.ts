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
  validateExternalTtsUrl,
  type VoiceProvider,
  type VoiceSynthesizeParams,
} from './types.ts';

export interface ChatterboxProviderOptions {
  apiUrl?: string;
  apiToken?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 25_000;

const PERSONA_VOICES: TtsProviderConfigStatus['personaVoices'] = {
  valentina: {
    voiceId: 'valentina-ar',
    voiceLabel: 'Valentina (voz femenina AR)',
    equivalenceNotice:
      'Requiere que tu servidor Chatterbox real tenga cargada la referencia de voz femenina AR o acepte voice="valentina-ar".',
  },
  mateo: {
    voiceId: 'mateo-ar',
    voiceLabel: 'Mateo (voz masculina AR)',
    equivalenceNotice:
      'Requiere que tu servidor Chatterbox real tenga cargada la referencia de voz masculina AR o acepte voice="mateo-ar".',
  },
};

function combineAbortSignals(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Timeout al consultar Chatterbox', 'TimeoutError'));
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

export function createChatterboxProvider(options: ChatterboxProviderOptions = {}): VoiceProvider {
  const getApiUrl = () => (options.apiUrl ?? process.env.CHATTERBOX_API_URL ?? '').trim();
  const getApiToken = () => (options.apiToken ?? process.env.CHATTERBOX_API_TOKEN ?? '').trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    id: 'chatterbox',
    label: 'Chatterbox (Open Source)',

    getConfigStatus(): TtsProviderConfigStatus {
      const rawUrl = getApiUrl();
      const validation = rawUrl ? validateExternalTtsUrl(rawUrl) : { valid: false };
      return {
        provider: 'chatterbox',
        label: 'Chatterbox (Open Source)',
        configured: Boolean(rawUrl && validation.valid),
        missingEnvVars: rawUrl ? [] : ['CHATTERBOX_API_URL'],
        defaultModel: 'chatterbox',
        supportedModels: [
          {
            id: 'chatterbox',
            label: 'Chatterbox Multilingual / OpenAI-compatible',
            costNote: 'Sin tarifa por carácter (costo de servidor GPU/Render propio).',
          },
        ],
        personaVoices: PERSONA_VOICES,
        commercialNotice:
          'Modelo open-source autoalojado. Verificá que CHATTERBOX_API_URL apunte a una instancia real de Chatterbox (no a https://tts-delivery.onrender.com, que actualmente ejecuta VozSur Studio sobre Gemini TTS).',
      };
    },

    async synthesize(params: VoiceSynthesizeParams, externalSignal?: AbortSignal): Promise<TtsEvaluationResult> {
      const startedAt = Date.now();
      const personaVoice = PERSONA_VOICES[params.persona];
      const model = params.modelOverride || 'chatterbox';
      const voiceId = params.voiceIdOverride || personaVoice.voiceId;
      const costBasisNote =
        'Sin tarifa por carácter: el costo depende de la instancia propia donde corre Chatterbox (ej. GPU/Render).';

      const fail = (errorCode: TtsEvaluationResult['errorCode'], errorMessage: string): TtsEvaluationResult =>
        buildFailedTtsResult({
          provider: 'chatterbox',
          providerLabel: 'Chatterbox (Open Source)',
          persona: params.persona,
          comparisonMode: params.comparisonMode,
          model,
          voiceId,
          voiceLabel: personaVoice.voiceLabel,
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
          'Falta configurar CHATTERBOX_API_URL en el servidor para evaluar Chatterbox.'
        );
      }

      const urlCheck = validateExternalTtsUrl(rawUrl);
      if (!urlCheck.valid || !urlCheck.normalizedUrl) {
        return fail('invalid_input', urlCheck.reason ?? 'CHATTERBOX_API_URL inválida.');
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
        // Detección explícita de desajuste de proveedor (ej. si apuntan a VozSur/Gemini como tts-delivery.onrender.com)
        try {
          const healthRes = await fetchImpl(`${baseUrl}/api/health`, {
            method: 'GET',
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            signal,
          });
          if (healthRes.ok && (healthRes.headers.get('content-type') ?? '').includes('application/json')) {
            const healthJson = (await healthRes.json().catch(() => null)) as Record<string, unknown> | null;
            const modelTts = typeof healthJson?.modelTts === 'string' ? healthJson.modelTts : '';
            if (modelTts.toLowerCase().startsWith('gemini-')) {
              return fail(
                'provider_mismatch',
                `El servicio configurado en CHATTERBOX_API_URL (${new URL(baseUrl).hostname}) respondió modelTts="${modelTts}" (VozSur/Gemini), no Chatterbox.`
              );
            }
          }
        } catch (probeErr) {
          if (isAbortOrTimeoutError(probeErr)) {
            return fail(
              'timeout',
              'Se agotó el tiempo de espera verificando /api/health en Chatterbox (posible cold start).'
            );
          }
          // Si /api/health no existe en ese servidor Chatterbox, continuamos directo a /v1/audio/speech
        }

        const response = await fetchImpl(`${baseUrl}/v1/audio/speech`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model,
            input: params.text,
            voice: voiceId,
            response_format: 'wav',
            ...(params.comparisonMode === 'provider_optimized'
              ? { exaggeration: params.persona === 'valentina' ? 0.55 : 0.4 }
              : {}),
          }),
          signal,
        });

        if (response.status === 401 || response.status === 403) {
          return fail(
            'auth_failed',
            `Chatterbox rechazó la autenticación (${response.status}). Revisá CHATTERBOX_API_TOKEN.`
          );
        }
        if (response.status === 429) {
          return fail('quota_exceeded', 'Chatterbox devolvió límite de tasa (429).');
        }
        if (!response.ok) {
          const errText = await response.text().catch(() => '');
          return fail(
            response.status >= 500 ? 'service_unavailable' : 'invalid_input',
            `Chatterbox respondió ${response.status}: ${sanitizeProviderErrorMessage(errText || response.statusText)}`
          );
        }

        const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
        const arrayBuf = await response.arrayBuffer();
        const bytes = new Uint8Array(arrayBuf);
        const looksLikeWav =
          bytes.byteLength >= 12 &&
          String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === 'RIFF' &&
          String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) === 'WAVE';

        if (!contentType.startsWith('audio/') && !looksLikeWav) {
          return fail(
            'unsupported_format',
            `Chatterbox no devolvió audio válido (Content-Type: ${contentType || 'desconocido'}).`
          );
        }

        if (bytes.byteLength === 0) {
          return fail('service_unavailable', 'Chatterbox devolvió un archivo de audio vacío.');
        }

        const mimeType = contentType.startsWith('audio/')
          ? contentType.split(';')[0]
          : 'audio/wav';
        const format = mimeType.includes('mpeg') || mimeType.includes('mp3')
          ? 'mp3'
          : mimeType.includes('ogg')
            ? 'ogg'
            : 'wav';
        const audioDurationSeconds = looksLikeWav ? computeWavDurationSeconds(bytes) : null;

        return {
          ok: true,
          provider: 'chatterbox',
          providerLabel: 'Chatterbox (Open Source)',
          persona: params.persona,
          comparisonMode: params.comparisonMode,
          model,
          voiceId,
          voiceLabel: personaVoice.voiceLabel,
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
            `Chatterbox superó el límite de ${Math.round(timeoutMs / 1000)}s o fue cancelado.`
          );
        }
        return fail('service_unavailable', sanitizeProviderErrorMessage(err));
      } finally {
        cleanup();
      }
    },
  };
}
