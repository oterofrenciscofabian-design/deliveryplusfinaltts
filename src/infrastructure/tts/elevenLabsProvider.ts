import {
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

export interface ElevenLabsProviderOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** URL del servicio propio (tts-delivery) usado como relay cuando no hay API key directa. */
  relayUrl?: string;
}

export interface ElevenLabsVoiceSummary {
  id: string;
  name: string;
  category: string;
  accent: string | null;
  gender: string | null;
}

const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_MODEL = 'eleven_multilingual_v2';

// Tarifas de referencia documentadas por ElevenLabs para estimación transparente por carácter
const MODEL_COST_PER_CHAR_USD: Record<string, { rate: number; note: string }> = {
  eleven_multilingual_v2: {
    rate: 80 / 1_000_000,
    note: 'Estimación teórica ~USD 80 / 1M chars (sujeto a verificar en facturación real de tu plan ElevenLabs; Free es no comercial).',
  },
  eleven_flash_v2_5: {
    rate: 40 / 1_000_000,
    note: 'Estimación teórica ~USD 40 / 1M chars (sujeto a verificar en facturación real de tu plan ElevenLabs; Free es no comercial).',
  },
};

// Voces Infinity oficiales (reemplazan a Sarah/George legacy que vencen el 31/12/2026 y faltan en cuentas nuevas)
const PERSONA_VOICES: TtsProviderConfigStatus['personaVoices'] = {
  valentina: {
    voiceId: 'OZ0L6eISlOejga3XjDFt',
    voiceLabel: 'Talia - Warm Soft Guide (Infinity)',
    equivalenceNotice:
      'Voz femenina cálida oficial de catálogo Infinity (no es acento argentino nativo; podés elegir otra de tu cuenta).',
  },
  mateo: {
    voiceId: '6WwXjDDEMyNmFG95zycZ',
    voiceLabel: 'Eldrin - Crisp Baritone (Infinity)',
    equivalenceNotice:
      'Voz masculina oficial de catálogo Infinity (no es acento argentino nativo; podés elegir otra de tu cuenta).',
  },
};

function combineAbortSignals(timeoutMs: number, externalSignal?: AbortSignal): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new DOMException('Timeout al consultar ElevenLabs', 'TimeoutError'));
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

export async function fetchElevenLabsAccountVoices(
  apiKey: string,
  externalSignal?: AbortSignal,
  fetchImpl: typeof fetch = fetch
): Promise<ElevenLabsVoiceSummary[]> {
  const key = apiKey.trim();
  // Sin key directa: pedir el catálogo al servicio propio.
  if (!key) {
    const relay = (process.env.TTS_RELAY_URL ?? process.env.VOZSUR_API_URL ?? '')
      .trim()
      .replace(/\/+$/, '');
    if (!relay) {
      throw new Error('ELEVENLABS_API_KEY no está configurada en el servidor.');
    }
    const { signal, cleanup } = combineAbortSignals(15_000, externalSignal);
    try {
      const res = await fetchImpl(`${relay}/api/elevenlabs/voices`, { method: 'GET', signal });
      if (!res.ok) {
        throw new Error(`El relay no pudo listar voces de ElevenLabs (${res.status}).`);
      }
      const data = (await res.json()) as {
        voices?: Array<Record<string, unknown>>;
        configured?: boolean;
      };
      if (data.configured === false) {
        throw new Error('El relay no tiene credencial de ElevenLabs configurada.');
      }
      return (Array.isArray(data.voices) ? data.voices : []).map((v) => ({
        id: String(v.voiceId ?? v.voice_id ?? ''),
        name: String(v.name ?? 'Sin nombre'),
        category: String(v.category ?? 'premade'),
        accent: typeof v.accent === 'string' ? v.accent : null,
        gender: typeof v.gender === 'string' ? v.gender : null,
      })).filter((v) => v.id.length > 0);
    } finally {
      cleanup();
    }
  }

  const { signal, cleanup } = combineAbortSignals(15_000, externalSignal);
  try {
    const res = await fetchImpl('https://api.elevenlabs.io/v1/voices', {
      method: 'GET',
      headers: {
        'xi-api-key': key,
      },
      signal,
    });

    if (res.status === 401 || res.status === 403) {
      throw new Error(`ElevenLabs rechazó la API key (${res.status}).`);
    }
    if (!res.ok) {
      throw new Error(`No se pudieron listar voces de ElevenLabs (${res.status}).`);
    }

    const data = (await res.json()) as { voices?: Array<Record<string, unknown>> };
    const voices = Array.isArray(data.voices) ? data.voices : [];
    return voices
      .map((v) => {
        const labels = (v.labels && typeof v.labels === 'object' ? v.labels : {}) as Record<
          string,
          unknown
        >;
        return {
          id: String(v.voice_id ?? ''),
          name: String(v.name ?? 'Sin nombre'),
          category: String(v.category ?? 'premade'),
          accent: typeof labels.accent === 'string' ? labels.accent : null,
          gender: typeof labels.gender === 'string' ? labels.gender : null,
        };
      })
      .filter((v) => v.id.length > 0);
  } finally {
    cleanup();
  }
}

export function createElevenLabsProvider(options: ElevenLabsProviderOptions = {}): VoiceProvider {
  const getApiKey = () => (options.apiKey ?? process.env.ELEVENLABS_API_KEY ?? '').trim();
  // Sin key directa, se usa el servicio propio como relay (mantiene ElevenLabs como motor).
  const getRelayUrl = () =>
    (options.relayUrl ?? process.env.TTS_RELAY_URL ?? process.env.VOZSUR_API_URL ?? '')
      .trim()
      .replace(/\/+$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    id: 'elevenlabs',
    label: 'ElevenLabs',

    getConfigStatus(): TtsProviderConfigStatus {
      const key = getApiKey();
      const relay = getRelayUrl();
      const viaRelay = !key && relay.length > 0;
      return {
        provider: 'elevenlabs',
        label: 'ElevenLabs',
        configured: key.length > 0 || viaRelay,
        missingEnvVars: key || viaRelay ? [] : ['ELEVENLABS_API_KEY'],
        defaultModel: DEFAULT_MODEL,
        supportedModels: [
          {
            id: 'eleven_multilingual_v2',
            label: 'Eleven Multilingual v2 (alta expresividad)',
            costNote: 'Estimación teórica ~USD 80 / 1M chars (a comprobar en facturación real).',
          },
          {
            id: 'eleven_flash_v2_5',
            label: 'Eleven Flash v2.5 (baja latencia ~75ms)',
            costNote: 'Estimación teórica ~USD 40 / 1M chars (a comprobar en facturación real).',
          },
        ],
        personaVoices: PERSONA_VOICES,
        commercialNotice: viaRelay
          ? `Sin ELEVENLABS_API_KEY directa: la síntesis se hace vía el servicio propio (${relay}) con provider=elevenlabs. Mismo motor, credencial gestionada allá.`
          : 'Atención piloto: el plan Free de ElevenLabs (10.000 créditos/mes) prohíbe uso comercial y restringe voces de la librería. Para producción se requiere plan pago (Starter/Creator+).',
      };
    },

    async synthesize(params: VoiceSynthesizeParams, externalSignal?: AbortSignal): Promise<TtsEvaluationResult> {
      const startedAt = Date.now();
      const personaVoice = PERSONA_VOICES[params.persona];
      const model = params.modelOverride || DEFAULT_MODEL;
      const voiceId = params.voiceIdOverride || personaVoice.voiceId;
      const pricing = MODEL_COST_PER_CHAR_USD[model] ?? {
        rate: 0,
        note: `Sin tarifa fija mapeada para ${model}; revisá consumo en créditos de tu plan ElevenLabs.`,
      };
      const estimatedCostUsd =
        pricing.rate > 0 ? Number((params.text.length * pricing.rate).toFixed(6)) : null;

      const fail = (errorCode: TtsEvaluationResult['errorCode'], errorMessage: string): TtsEvaluationResult =>
        buildFailedTtsResult({
          provider: 'elevenlabs',
          providerLabel: 'ElevenLabs',
          persona: params.persona,
          comparisonMode: params.comparisonMode,
          model,
          voiceId,
          voiceLabel: params.voiceIdOverride
            ? `Voz personalizada (${params.voiceIdOverride})`
            : personaVoice.voiceLabel,
          voiceEquivalenceNotice: personaVoice.equivalenceNotice,
          latencyMs: Date.now() - startedAt,
          costBasisNote: pricing.note,
          errorCode: errorCode ?? 'service_unavailable',
          errorMessage,
        });

      const apiKey = getApiKey();
      const relayUrl = getRelayUrl();
      if (!apiKey && !relayUrl) {
        return fail(
          'not_configured',
          'Falta ELEVENLABS_API_KEY (o TTS_RELAY_URL/VOZSUR_API_URL para usar el servicio propio).'
        );
      }

      // --- Camino relay: mismo motor ElevenLabs, credencial del servicio propio ---
      if (!apiKey && relayUrl) {
        const { signal: rSignal, cleanup: rCleanup } = combineAbortSignals(timeoutMs, externalSignal);
        try {
          const rRes = await fetchImpl(`${relayUrl}/v1/audio/speech`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              input: params.text,
              voice: voiceId,
              provider: 'elevenlabs',
              model,
              response_format: 'wav',
            }),
            signal: rSignal,
          });
          if (rRes.status === 401 || rRes.status === 403) {
            return fail('auth_failed', `El relay rechazó la credencial de ElevenLabs (${rRes.status}).`);
          }
          if (rRes.status === 429) {
            return fail('quota_exceeded', 'El relay informó límite de tasa (429).');
          }
          if (!rRes.ok) {
            const errRaw = await rRes.text().catch(() => '');
            return fail(
              rRes.status >= 500 ? 'service_unavailable' : 'invalid_input',
              `Relay ElevenLabs devolvió ${rRes.status}: ${sanitizeProviderErrorMessage(errRaw || rRes.statusText)}`
            );
          }
          const rType = (rRes.headers.get('content-type') ?? '').toLowerCase();
          const rBuf = new Uint8Array(await rRes.arrayBuffer());
          if (rBuf.byteLength === 0) {
            return fail('service_unavailable', 'El relay devolvió audio vacío.');
          }
          const isWav =
            rBuf.byteLength >= 12 &&
            String.fromCharCode(rBuf[0], rBuf[1], rBuf[2], rBuf[3]) === 'RIFF' &&
            String.fromCharCode(rBuf[8], rBuf[9], rBuf[10], rBuf[11]) === 'WAVE';
          const isMp3 =
            String.fromCharCode(rBuf[0], rBuf[1], rBuf[2]) === 'ID3' ||
            (rBuf[0] === 0xff && (rBuf[1] & 0xe0) === 0xe0);
          if (!rType.startsWith('audio/') && !isWav && !isMp3) {
            return fail('unsupported_format', `El relay no devolvió audio (${rType || 'sin content-type'}).`);
          }
          const mime = isWav ? 'audio/wav' : isMp3 ? 'audio/mpeg' : rType.split(';')[0] || 'audio/mpeg';
          return {
            ok: true,
            provider: 'elevenlabs',
            providerLabel: 'ElevenLabs (vía servicio propio)',
            persona: params.persona,
            comparisonMode: params.comparisonMode,
            model,
            voiceId,
            voiceLabel: params.voiceIdOverride
              ? `Voz seleccionada (${params.voiceIdOverride})`
              : personaVoice.voiceLabel,
            voiceEquivalenceNotice: personaVoice.equivalenceNotice,
            audioBase64: Buffer.from(rBuf).toString('base64'),
            mimeType: mime,
            format: isWav ? 'wav' : 'mp3',
            sizeBytes: rBuf.byteLength,
            audioDurationSeconds: null,
            latencyMs: Date.now() - startedAt,
            estimatedCostUsd,
            costBasisNote: `${pricing.note} (síntesis vía servicio propio)`,
            evaluatedAt: new Date().toISOString(),
          };
        } catch (err) {
          if (isAbortOrTimeoutError(err)) {
            return fail('timeout', `El relay superó ${Math.round(timeoutMs / 1000)}s o fue cancelado.`);
          }
          return fail('service_unavailable', sanitizeProviderErrorMessage(err));
        } finally {
          rCleanup();
        }
      }

      const bodyPayload: Record<string, unknown> = {
        text: params.text,
        model_id: model,
      };
      if (params.comparisonMode === 'provider_optimized') {
        bodyPayload.voice_settings = {
          stability: 0.45,
          similarity_boost: 0.78,
          style: params.persona === 'valentina' ? 0.35 : 0.2,
          use_speaker_boost: true,
        };
      }

      const { signal, cleanup } = combineAbortSignals(timeoutMs, externalSignal);

      try {
        const res = await fetchImpl(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=mp3_44100_128`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'xi-api-key': apiKey,
            },
            body: JSON.stringify(bodyPayload),
            signal,
          }
        );

        if (res.status === 401 || res.status === 403) {
          return fail(
            'auth_failed',
            `ElevenLabs rechazó la autenticación (${res.status}). Verificá ELEVENLABS_API_KEY o si la voz requiere plan pago.`
          );
        }
        if (res.status === 429) {
          return fail('quota_exceeded', 'ElevenLabs informó cuota agotada o límite de tasa (429).');
        }
        if (!res.ok) {
          const errRaw = await res.text().catch(() => '');
          return fail(
            res.status >= 500 ? 'service_unavailable' : 'invalid_input',
            `ElevenLabs devolvió ${res.status}: ${sanitizeProviderErrorMessage(errRaw || res.statusText)}`
          );
        }

        const contentType = (res.headers.get('content-type') ?? 'audio/mpeg').toLowerCase();
        const arrayBuf = await res.arrayBuffer();
        const bytes = new Uint8Array(arrayBuf);
        if (bytes.byteLength === 0) {
          return fail('service_unavailable', 'ElevenLabs devolvió una respuesta de audio vacía.');
        }

        if (!contentType.startsWith('audio/')) {
          return fail(
            'unsupported_format',
            `ElevenLabs devolvió un tipo de contenido inesperado (${contentType}).`
          );
        }

        return {
          ok: true,
          provider: 'elevenlabs',
          providerLabel: 'ElevenLabs',
          persona: params.persona,
          comparisonMode: params.comparisonMode,
          model,
          voiceId,
          voiceLabel: params.voiceIdOverride
            ? `Voz seleccionada (${params.voiceIdOverride})`
            : personaVoice.voiceLabel,
          voiceEquivalenceNotice: personaVoice.equivalenceNotice,
          audioBase64: Buffer.from(bytes).toString('base64'),
          mimeType: contentType.split(';')[0] || 'audio/mpeg',
          format: 'mp3',
          sizeBytes: bytes.byteLength,
          audioDurationSeconds: null, // MP3 CBR sin cabecera RIFF; lo mide el reproductor del navegador al cargar
          latencyMs: Date.now() - startedAt,
          estimatedCostUsd,
          costBasisNote: pricing.note,
          evaluatedAt: new Date().toISOString(),
        };
      } catch (err) {
        if (isAbortOrTimeoutError(err)) {
          return fail(
            'timeout',
            `ElevenLabs superó el límite de ${Math.round(timeoutMs / 1000)}s o fue cancelado.`
          );
        }
        return fail('service_unavailable', sanitizeProviderErrorMessage(err));
      } finally {
        cleanup();
      }
    },
  };
}
