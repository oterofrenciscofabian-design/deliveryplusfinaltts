export type TtsProviderId = 'chatterbox' | 'elevenlabs' | 'gemini' | 'vozsur';

export type VoicePersonaId = 'valentina' | 'mateo';

export type TtsComparisonMode = 'comparable_neutral' | 'provider_optimized';

export type TtsErrorCode =
  | 'not_configured'
  | 'auth_failed'
  | 'quota_exceeded'
  | 'timeout'
  | 'unsupported_format'
  | 'service_unavailable'
  | 'invalid_input'
  | 'provider_mismatch';

export interface TtsPresetText {
  id: 'comercial' | 'operativo' | 'numeros_direcciones';
  label: string;
  defaultPersona: VoicePersonaId;
  text: string;
}

export const MAX_TTS_EVAL_TEXT_LENGTH = 350;
export const MIN_TTS_EVAL_TEXT_LENGTH = 5;

export const TTS_COMPARABLE_PRESETS: TtsPresetText[] = [
  {
    id: 'comercial',
    label: 'A. Comercial (Valentina)',
    defaultPersona: 'valentina',
    text: 'Hola, soy Valentina de Delivery Plus. ¿Desde qué dirección sale el pedido y a qué dirección lo llevamos?',
  },
  {
    id: 'operativo',
    label: 'B. Operativo (Mateo)',
    defaultPersona: 'mateo',
    text: 'Hola, soy Mateo. Tu envío está en camino. Si cambia el destino o necesitás avisar una demora, contame ahora.',
  },
  {
    id: 'numeros_direcciones',
    label: 'C. Números y direcciones',
    defaultPersona: 'valentina',
    text: 'El pedido DP-0042 sale a las 14:30 desde Villa Cabello y llega a Posadas. Confirmá que los datos estén correctos.',
  },
];

export interface TtsRubricCriterion {
  id:
    | 'naturalidad_ar'
    | 'pronunciacion'
    | 'claridad'
    | 'adecuacion_tono'
    | 'latencia_percibida'
    | 'estabilidad'
    | 'costo_estimado';
  label: string;
  hint: string;
}

export const TTS_RUBRIC_CRITERIA: TtsRubricCriterion[] = [
  {
    id: 'naturalidad_ar',
    label: 'Naturalidad en español argentino',
    hint: 'Voseo, cadencia rioplatense/NEA y ausencia de acento robótico.',
  },
  {
    id: 'pronunciacion',
    label: 'Direcciones, horas, códigos y números',
    hint: 'Lectura clara de "DP-0042", "14:30", "Villa Cabello" y "Posadas".',
  },
  {
    id: 'claridad',
    label: 'Claridad e inteligibilidad',
    hint: 'Comprensión cómoda en parlante de celular o entorno con ruido.',
  },
  {
    id: 'adecuacion_tono',
    label: 'Adecuación a Valentina o Mateo',
    hint: 'Calidez empática (Valentina) o firmeza amable (Mateo).',
  },
  {
    id: 'latencia_percibida',
    label: 'Latencia percibida',
    hint: 'Tiempo real hasta empezar a escuchar sin cortes.',
  },
  {
    id: 'estabilidad',
    label: 'Estabilidad y fallos',
    hint: 'Consistencia entre intentos sin errores de cuota o timeout.',
  },
  {
    id: 'costo_estimado',
    label: 'Costo estimado para el piloto',
    hint: 'Relación calidad/precio verificada según tarifas reales.',
  },
];

export interface TtsProviderConfigStatus {
  provider: TtsProviderId;
  label: string;
  configured: boolean;
  missingEnvVars: string[];
  defaultModel: string;
  supportedModels: { id: string; label: string; costNote: string }[];
  personaVoices: Record<
    VoicePersonaId,
    {
      voiceId: string;
      voiceLabel: string;
      equivalenceNotice: string;
    }
  >;
  commercialNotice: string;
}

export interface TtsEvaluateInput {
  provider: TtsProviderId;
  persona: VoicePersonaId;
  text: string;
  comparisonMode: TtsComparisonMode;
  modelOverride?: string;
  voiceIdOverride?: string;
}

export interface TtsEvaluationResult {
  ok: boolean;
  provider: TtsProviderId;
  providerLabel: string;
  persona: VoicePersonaId;
  comparisonMode: TtsComparisonMode;
  model: string;
  voiceId: string;
  voiceLabel: string;
  voiceEquivalenceNotice: string;
  audioBase64: string | null;
  mimeType: string | null;
  format: string | null;
  sizeBytes: number | null;
  audioDurationSeconds: number | null;
  latencyMs: number;
  estimatedCostUsd: number | null;
  costBasisNote: string;
  errorCode?: TtsErrorCode;
  errorMessage?: string;
  evaluatedAt: string;
}

export interface TtsMetricRecord {
  id: string;
  provider: TtsProviderId;
  model: string;
  persona: VoicePersonaId;
  comparisonMode: TtsComparisonMode;
  ok: boolean;
  latencyMs: number;
  format: string | null;
  sizeBytes: number | null;
  audioDurationSeconds: number | null;
  errorCode?: TtsErrorCode;
  errorMessage?: string;
  evaluatedAt: string;
}

const SAFE_OVERRIDE_PATTERN = /^[a-zA-Z0-9._:-]{1,80}$/;

export function validateTtsEvaluateInput(raw: unknown): {
  valid: boolean;
  errors: string[];
  normalized?: TtsEvaluateInput;
} {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const errors: string[] = [];

  const provider =
    body.provider === 'chatterbox' ||
    body.provider === 'elevenlabs' ||
    body.provider === 'gemini' ||
    body.provider === 'vozsur'
      ? body.provider
      : null;
  if (!provider) {
    errors.push('Proveedor inválido. Elegí gemini, elevenlabs, vozsur o chatterbox.');
  }

  const persona =
    body.persona === 'valentina' || body.persona === 'mateo' ? body.persona : null;
  if (!persona) {
    errors.push('Escenario de voz inválido. Elegí valentina o mateo.');
  }

  const comparisonMode: TtsComparisonMode =
    body.comparisonMode === 'provider_optimized'
      ? 'provider_optimized'
      : 'comparable_neutral';

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (text.length < MIN_TTS_EVAL_TEXT_LENGTH) {
    errors.push(`El texto de prueba debe tener al menos ${MIN_TTS_EVAL_TEXT_LENGTH} caracteres.`);
  } else if (text.length > MAX_TTS_EVAL_TEXT_LENGTH) {
    errors.push(
      `El texto de prueba no puede superar ${MAX_TTS_EVAL_TEXT_LENGTH} caracteres para cuidar costos de evaluación.`
    );
  }

  let modelOverride: string | undefined;
  if (body.modelOverride !== undefined && body.modelOverride !== null && body.modelOverride !== '') {
    if (typeof body.modelOverride !== 'string' || !SAFE_OVERRIDE_PATTERN.test(body.modelOverride.trim())) {
      errors.push('El identificador de modelo contiene caracteres inválidos o supera 80 caracteres.');
    } else {
      modelOverride = body.modelOverride.trim();
    }
  }

  let voiceIdOverride: string | undefined;
  if (
    body.voiceIdOverride !== undefined &&
    body.voiceIdOverride !== null &&
    body.voiceIdOverride !== ''
  ) {
    if (
      typeof body.voiceIdOverride !== 'string' ||
      !SAFE_OVERRIDE_PATTERN.test(body.voiceIdOverride.trim())
    ) {
      errors.push('El identificador de voz contiene caracteres inválidos o supera 80 caracteres.');
    } else {
      voiceIdOverride = body.voiceIdOverride.trim();
    }
  }

  if (errors.length > 0 || !provider || !persona) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    normalized: {
      provider,
      persona,
      text,
      comparisonMode,
      modelOverride,
      voiceIdOverride,
    },
  };
}

/**
 * Calcula duración real desde cabecera RIFF/WAVE sin adivinar.
 * Devuelve null si el buffer no es un WAV PCM válido.
 */
export function computeWavDurationSeconds(buf: Uint8Array): number | null {
  if (buf.byteLength < 44) return null;
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const riff = String.fromCharCode(buf[0], buf[1], buf[2], buf[3]);
  const wave = String.fromCharCode(buf[8], buf[9], buf[10], buf[11]);
  if (riff !== 'RIFF' || wave !== 'WAVE') return null;

  let offset = 12;
  let byteRate = 0;
  let dataSize = 0;

  while (offset + 8 <= buf.byteLength) {
    const chunkId = String.fromCharCode(
      buf[offset],
      buf[offset + 1],
      buf[offset + 2],
      buf[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 'fmt ' && offset + 8 + 12 <= buf.byteLength) {
      byteRate = view.getUint32(offset + 8 + 8, true);
    } else if (chunkId === 'data') {
      dataSize = Math.min(chunkSize, buf.byteLength - (offset + 8));
      break;
    }
    offset += 8 + chunkSize + (chunkSize % 2);
  }

  if (byteRate <= 0 || dataSize <= 0) return null;
  return Number((dataSize / byteRate).toFixed(2));
}

export class TtsRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly hits = new Map<string, number[]>();

  constructor(maxRequests = 15, windowMs = 10 * 60 * 1000) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
  }

  check(key: string, nowMs = Date.now()): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    const cutoff = nowMs - this.windowMs;
    const prev = (this.hits.get(key) ?? []).filter((ts) => ts > cutoff);
    if (prev.length >= this.maxRequests) {
      const oldest = prev[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      this.hits.set(key, prev);
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }
    prev.push(nowMs);
    this.hits.set(key, prev);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - prev.length),
      retryAfterSeconds: 0,
    };
  }
}
