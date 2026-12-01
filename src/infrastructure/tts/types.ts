import type {
  TtsComparisonMode,
  TtsErrorCode,
  TtsEvaluationResult,
  TtsProviderConfigStatus,
  TtsProviderId,
  VoicePersonaId,
} from '../../domain/ttsEvaluation.ts';

export interface VoiceSynthesizeParams {
  persona: VoicePersonaId;
  text: string;
  comparisonMode: TtsComparisonMode;
  modelOverride?: string;
  voiceIdOverride?: string;
}

export interface VoiceProvider {
  readonly id: TtsProviderId;
  readonly label: string;
  getConfigStatus(): TtsProviderConfigStatus;
  synthesize(params: VoiceSynthesizeParams, signal?: AbortSignal): Promise<TtsEvaluationResult>;
}

const PRIVATE_IP_PATTERNS = [
  /^10\.\d+\.\d+\.\d+$/,
  /^192\.168\.\d+\.\d+$/,
  /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/,
  /^169\.254\.\d+\.\d+$/,
  /^0\.0\.0\.0$/,
];

export function validateExternalTtsUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl?: string;
  reason?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, reason: 'URL vacía.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'La URL configurada no tiene un formato válido.' };
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(isLoopback && parsed.protocol === 'http:')) {
    return {
      valid: false,
      reason: 'Solo se admiten URLs https:// (o http://localhost únicamente en desarrollo local).',
    };
  }

  if (PRIVATE_IP_PATTERNS.some((pattern) => pattern.test(host))) {
    return {
      valid: false,
      reason: 'No se permite apuntar a direcciones IP privadas o de metadatos internos.',
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.toString().replace(/\/+$/, ''),
  };
}

export function sanitizeProviderErrorMessage(raw: unknown): string {
  const msg = raw instanceof Error ? raw.message : String(raw ?? 'Error desconocido');
  return msg
    .replace(/(xi-api-key|authorization|bearer|appid|key|token)\s*[:=]\s*[^\s&"']+/gi, '$1=[OCULTO]')
    .replace(/sk-[a-zA-Z0-9_-]{10,}/g, '[OCULTO]')
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[OCULTO]')
    .slice(0, 320);
}

export function buildFailedTtsResult(params: {
  provider: TtsProviderId;
  providerLabel: string;
  persona: VoicePersonaId;
  comparisonMode: TtsComparisonMode;
  model: string;
  voiceId: string;
  voiceLabel: string;
  voiceEquivalenceNotice: string;
  latencyMs: number;
  costBasisNote: string;
  errorCode: TtsErrorCode;
  errorMessage: string;
}): TtsEvaluationResult {
  return {
    ok: false,
    provider: params.provider,
    providerLabel: params.providerLabel,
    persona: params.persona,
    comparisonMode: params.comparisonMode,
    model: params.model,
    voiceId: params.voiceId,
    voiceLabel: params.voiceLabel,
    voiceEquivalenceNotice: params.voiceEquivalenceNotice,
    audioBase64: null,
    mimeType: null,
    format: null,
    sizeBytes: null,
    audioDurationSeconds: null,
    latencyMs: params.latencyMs,
    estimatedCostUsd: null,
    costBasisNote: params.costBasisNote,
    errorCode: params.errorCode,
    errorMessage: sanitizeProviderErrorMessage(params.errorMessage),
    evaluatedAt: new Date().toISOString(),
  };
}

export function isAbortOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name ?? '';
  const msg = (err as { message?: string }).message ?? '';
  return name === 'AbortError' || name === 'TimeoutError' || /aborted|timeout/i.test(msg);
}
