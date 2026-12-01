import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Check,
  Copy,
  Play,
  RefreshCw,
  ShieldAlert,
  Square,
  Volume2,
} from 'lucide-react';
import type { UserRole } from '../domain/dispatch';
import {
  MAX_TTS_EVAL_TEXT_LENGTH,
  MIN_TTS_EVAL_TEXT_LENGTH,
  TTS_COMPARABLE_PRESETS,
  TTS_RUBRIC_CRITERIA,
  type TtsComparisonMode,
  type TtsEvaluationResult,
  type TtsMetricRecord,
  type TtsProviderConfigStatus,
  type TtsProviderId,
  type VoicePersonaId,
} from '../domain/ttsEvaluation';
import {
  evaluateTts,
  fetchElevenLabsVoices,
  fetchTtsStatus,
  type ElevenLabsVoiceOption,
} from '../services/pilotApi';

interface TtsEvaluationLabProps {
  activeRole: UserRole;
}

const PROVIDER_ORDER: TtsProviderId[] = ['gemini', 'elevenlabs', 'vozsur', 'chatterbox'];

const GEMINI_PREBUILT_VOICES = [
  { id: 'Kore', label: 'Kore (femenina)' },
  { id: 'Charon', label: 'Charon (masculina)' },
  { id: 'Puck', label: 'Puck (masculina)' },
  { id: 'Fenrir', label: 'Fenrir (masculina)' },
  { id: 'Zephyr', label: 'Zephyr (femenina)' },
];

const VOZSUR_VOICES = [
  { id: 'valentina-ar', label: 'valentina-ar (Valentina Gómez · Buenos Aires)' },
  { id: 'julieta-misiones-ar', label: 'julieta-misiones-ar (Julieta Acosta · Posadas, Misiones)' },
  { id: 'sofia-ar', label: 'sofia-ar (Sofía Benítez · Rosario)' },
];

type RubricScores = Record<TtsProviderId, Record<string, number>>;

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

function formatBytesKb(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—';
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function formatUsd(usd: number | null): string {
  if (usd === null || !Number.isFinite(usd)) return 'N/D';
  return `USD ${usd.toFixed(5)}`;
}

export function TtsEvaluationLab({ activeRole }: TtsEvaluationLabProps) {
  const [statuses, setStatuses] = useState<TtsProviderConfigStatus[]>([]);
  const [metrics, setMetrics] = useState<TtsMetricRecord[]>([]);
  const [externalProbeNotice, setExternalProbeNotice] = useState<string>('');
  const [statusLoading, setStatusLoading] = useState<boolean>(false);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [selectedPresetId, setSelectedPresetId] = useState<string>(TTS_COMPARABLE_PRESETS[0].id);
  const [persona, setPersona] = useState<VoicePersonaId>(TTS_COMPARABLE_PRESETS[0].defaultPersona);
  const [comparisonMode, setComparisonMode] = useState<TtsComparisonMode>('comparable_neutral');
  const [text, setText] = useState<string>(TTS_COMPARABLE_PRESETS[0].text);

  const [selectedProviders, setSelectedProviders] = useState<Record<TtsProviderId, boolean>>({
    gemini: true,
    elevenlabs: true,
    vozsur: true,
    chatterbox: false,
  });

  const [modelOverrides, setModelOverrides] = useState<Partial<Record<TtsProviderId, string>>>({});
  const [voiceOverrides, setVoiceOverrides] = useState<Partial<Record<TtsProviderId, string>>>({});

  const [elevenVoices, setElevenVoices] = useState<ElevenLabsVoiceOption[]>([]);
  const [elevenVoicesLoading, setElevenVoicesLoading] = useState<boolean>(false);
  const [elevenVoicesError, setElevenVoicesError] = useState<string | null>(null);

  const [confirmPending, setConfirmPending] = useState<boolean>(false);
  const [runningProviders, setRunningProviders] = useState<Record<TtsProviderId, boolean>>({
    gemini: false,
    elevenlabs: false,
    vozsur: false,
    chatterbox: false,
  });
  const [globalError, setGlobalError] = useState<string | null>(null);

  const [results, setResults] = useState<Partial<Record<TtsProviderId, TtsEvaluationResult>>>({});
  const [blobUrls, setBlobUrls] = useState<Partial<Record<TtsProviderId, string>>>({});
  const [measuredDurations, setMeasuredDurations] = useState<Partial<Record<TtsProviderId, number>>>({});

  const [rubricScores, setRubricScores] = useState<RubricScores>({
    gemini: {},
    elevenlabs: {},
    vozsur: {},
    chatterbox: {},
  });
  const [rubricNotes, setRubricNotes] = useState<Record<TtsProviderId, string>>({
    gemini: '',
    elevenlabs: '',
    vozsur: '',
    chatterbox: '',
  });
  const [copiedSummary, setCopiedSummary] = useState<boolean>(false);

  const abortControllersRef = useRef<Partial<Record<TtsProviderId, AbortController>>>({});
  const blobUrlsRef = useRef<Partial<Record<TtsProviderId, string>>>({});

  useEffect(() => {
    blobUrlsRef.current = blobUrls;
  }, [blobUrls]);

  useEffect(() => {
    return () => {
      Object.values(abortControllersRef.current).forEach((ctrl) => ctrl?.abort());
      Object.values(blobUrlsRef.current).forEach((url) => {
        if (url) URL.revokeObjectURL(url);
      });
    };
  }, []);

  const loadStatus = useCallback(async () => {
    if (activeRole !== 'admin') return;
    setStatusLoading(true);
    setStatusError(null);
    try {
      const data = await fetchTtsStatus(activeRole);
      setStatuses(data.providers);
      setMetrics(data.metrics);
      setExternalProbeNotice(data.externalProbeNotice);
    } catch (err) {
      setStatusError(
        err instanceof Error ? err.message : 'No se pudo consultar el estado del laboratorio TTS.'
      );
    } finally {
      setStatusLoading(false);
    }
  }, [activeRole]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const statusByProvider = useMemo(() => {
    const map: Partial<Record<TtsProviderId, TtsProviderConfigStatus>> = {};
    for (const s of statuses) {
      map[s.provider] = s;
    }
    return map;
  }, [statuses]);

  const trimmedText = text.trim();
  const textValid =
    trimmedText.length >= MIN_TTS_EVAL_TEXT_LENGTH &&
    trimmedText.length <= MAX_TTS_EVAL_TEXT_LENGTH;
  const anyRunning = Object.values(runningProviders).some(Boolean);
  const activeProvidersList = PROVIDER_ORDER.filter((id) => selectedProviders[id]);

  function handleSelectPreset(presetId: string) {
    const preset = TTS_COMPARABLE_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    setSelectedPresetId(preset.id);
    setPersona(preset.defaultPersona);
    setText(preset.text);
    setConfirmPending(false);
  }

  function toggleProviderSelection(providerId: TtsProviderId) {
    setSelectedProviders((prev) => ({ ...prev, [providerId]: !prev[providerId] }));
    setConfirmPending(false);
  }

  async function handleLoadElevenVoices() {
    setElevenVoicesLoading(true);
    setElevenVoicesError(null);
    try {
      const data = await fetchElevenLabsVoices(activeRole);
      setElevenVoices(data.voices);
      if (data.voices.length === 0) {
        setElevenVoicesError('Tu cuenta devolvió 0 voces disponibles.');
      }
    } catch (err) {
      setElevenVoicesError(
        err instanceof Error ? err.message : 'No se pudieron obtener voces de ElevenLabs.'
      );
    } finally {
      setElevenVoicesLoading(false);
    }
  }

  async function runSingleProvider(providerId: TtsProviderId) {
    if (!textValid) {
      setGlobalError(
        `El texto debe tener entre ${MIN_TTS_EVAL_TEXT_LENGTH} y ${MAX_TTS_EVAL_TEXT_LENGTH} caracteres.`
      );
      return;
    }

    abortControllersRef.current[providerId]?.abort();
    const controller = new AbortController();
    abortControllersRef.current[providerId] = controller;

    setRunningProviders((prev) => ({ ...prev, [providerId]: true }));
    setGlobalError(null);

    try {
      const { result } = await evaluateTts(
        {
          provider: providerId,
          persona,
          text: trimmedText,
          comparisonMode,
          modelOverride: modelOverrides[providerId] || undefined,
          voiceIdOverride: voiceOverrides[providerId] || undefined,
          actorRole: activeRole,
        },
        controller.signal
      );

      setResults((prev) => ({ ...prev, [providerId]: result }));
      setMeasuredDurations((prev) => {
        const next = { ...prev };
        delete next[providerId];
        return next;
      });

      setBlobUrls((prev) => {
        const oldUrl = prev[providerId];
        if (oldUrl) URL.revokeObjectURL(oldUrl);
        if (result.ok && result.audioBase64 && result.mimeType) {
          return {
            ...prev,
            [providerId]: base64ToBlobUrl(result.audioBase64, result.mimeType),
          };
        }
        const next = { ...prev };
        delete next[providerId];
        return next;
      });
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === 'AbortError';
      const fallbackMsg = aborted
        ? 'Solicitud cancelada manualmente antes de finalizar.'
        : err instanceof Error
          ? err.message
          : 'Error de red o servidor al evaluar el proveedor.';
      setResults((prev) => ({
        ...prev,
        [providerId]: {
          ok: false,
          provider: providerId,
          providerLabel: statusByProvider[providerId]?.label ?? providerId,
          persona,
          comparisonMode,
          model: modelOverrides[providerId] || statusByProvider[providerId]?.defaultModel || '—',
          voiceId: voiceOverrides[providerId] || '—',
          voiceLabel: '—',
          voiceEquivalenceNotice: '',
          audioBase64: null,
          mimeType: null,
          format: null,
          sizeBytes: null,
          audioDurationSeconds: null,
          latencyMs: 0,
          estimatedCostUsd: null,
          costBasisNote: '',
          errorCode: aborted ? 'timeout' : 'service_unavailable',
          errorMessage: fallbackMsg,
          evaluatedAt: new Date().toISOString(),
        },
      }));
    } finally {
      setRunningProviders((prev) => ({ ...prev, [providerId]: false }));
      delete abortControllersRef.current[providerId];
    }
  }

  async function handleConfirmAndRunSelected() {
    setConfirmPending(false);
    if (!textValid || activeProvidersList.length === 0) return;

    await Promise.all(activeProvidersList.map((id) => runSingleProvider(id)));
    await loadStatus();
  }

  function handleCancelAll() {
    Object.values(abortControllersRef.current).forEach((ctrl) => ctrl?.abort());
  }

  function handleSetScore(providerId: TtsProviderId, criterionId: string, score: number) {
    setRubricScores((prev) => ({
      ...prev,
      [providerId]: {
        ...prev[providerId],
        [criterionId]: score,
      },
    }));
  }

  const rubricTotals = useMemo(() => {
    const out: Record<TtsProviderId, { count: number; avg: string }> = {
      gemini: { count: 0, avg: '—' },
      elevenlabs: { count: 0, avg: '—' },
      vozsur: { count: 0, avg: '—' },
      chatterbox: { count: 0, avg: '—' },
    };
    for (const id of PROVIDER_ORDER) {
      const vals = Object.values(rubricScores[id]).filter((v) => v >= 1 && v <= 5);
      if (vals.length > 0) {
        const sum = vals.reduce((a, b) => a + b, 0);
        out[id] = { count: vals.length, avg: (sum / vals.length).toFixed(2) };
      }
    }
    return out;
  }, [rubricScores]);

  async function handleCopyMarkdownSummary() {
    const lines = [
      `# Evaluación TTS Delivery Plus (${new Date().toLocaleString('es-AR')})`,
      `Escenario: ${persona === 'valentina' ? 'Valentina (mujer AR)' : 'Mateo (hombre AR)'} | Modo: ${comparisonMode}`,
      `Texto (${trimmedText.length} chars): "${trimmedText}"`,
      '',
      '| Criterio | Gemini TTS | ElevenLabs | VozSur (ref.) | Chatterbox (Ronda 2) |',
      '| --- | --- | --- | --- | --- |',
      ...TTS_RUBRIC_CRITERIA.map(
        (c) =>
          `| ${c.label} | ${rubricScores.gemini[c.id] ?? '—'} | ${rubricScores.elevenlabs[c.id] ?? '—'} | ${rubricScores.vozsur[c.id] ?? '—'} | ${rubricScores.chatterbox[c.id] ?? '—'} |`
      ),
      `| Promedio manual | ${rubricTotals.gemini.avg} | ${rubricTotals.elevenlabs.avg} | ${rubricTotals.vozsur.avg} | ${rubricTotals.chatterbox.avg} |`,
      '',
      ...PROVIDER_ORDER.map(
        (id) => `- Notas ${id}: ${rubricNotes[id].trim() || '(sin notas)'}`
      ),
    ];

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSummary(true);
      setTimeout(() => setCopiedSummary(false), 2500);
    } catch {
      setGlobalError('No se pudo copiar al portapapeles en este navegador.');
    }
  }

  if (activeRole !== 'admin') {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="rounded-xl border border-amber-500/40 bg-[#080F1D] p-6">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
            <div className="space-y-2">
              <h1 className="text-lg font-bold text-white">
                Acceso restringido a administración/operación
              </h1>
              <p className="text-sm text-slate-300">
                El modo de evaluación TTS está separado de los perfiles operativos (comercio,
                emprendedor y repartidor) y no realiza llamadas automáticas ni modifica la operación
                diaria.
              </p>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Cabecera */}
      <div className="flex flex-col justify-between gap-4 border-b border-[#16233B] pb-6 sm:flex-row sm:items-end">
        <div>
          <p className="text-xs font-medium tracking-wide text-[#38BDF8] uppercase">
            Solo administrador · Herramienta de evaluación comparativa
          </p>
          <h1 className="mt-1 text-2xl font-bold text-white sm:text-3xl">
            Laboratorio de voz / Evaluar TTS
          </h1>
          <p className="mt-2 max-w-3xl text-sm text-slate-400">
            Ronda 1: compará Gemini TTS y ElevenLabs directos con VozSur como referencia aparte
            sobre los mismos textos. Chatterbox queda separado para Ronda 2 cuando despliegues una
            instancia real. No guarda audios ni textos en Supabase ni afecta la operación diaria.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={statusLoading}
          className="inline-flex cursor-pointer items-center gap-2 self-start rounded-lg border border-[#1E3356] bg-[#080F1D] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#38BDF8]/60 hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${statusLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Actualizar estado</span>
        </button>
      </div>

      {/* Hallazgo real verificado sobre tts-delivery.onrender.com */}
      <section className="rounded-xl border border-amber-500/35 bg-[#0A1120] p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
          <div className="space-y-1.5 text-sm">
            <p className="font-semibold text-amber-200">
              Separación de motores · Ronda 1 (directos + VozSur) vs. Ronda 2 (Chatterbox)
            </p>
            <p className="text-slate-300">
              {externalProbeNotice ||
                'VozSur (tts-delivery.onrender.com) usa internamente Gemini 3.8 Flash TTS y ElevenLabs con 7 voces femeninas, no Chatterbox.'}{' '}
              Usá <code className="font-mono text-[#38BDF8]">VOZSUR_API_URL</code> para evaluarlo
              como referencia aparte y no pongas esa URL en{' '}
              <code className="font-mono text-amber-300">CHATTERBOX_API_URL</code>. Los montos en
              USD son estimaciones teóricas hasta comprobar tu facturación real.
            </p>
          </div>
        </div>
      </section>

      {statusError && (
        <div
          role="alert"
          className="rounded-xl border border-red-500/40 bg-red-950/30 p-4 text-sm text-red-200"
        >
          {statusError}
        </div>
      )}

      {/* Panel de configuración de prueba */}
      <section className="space-y-5 rounded-xl border border-[#16233B] bg-[#080F1D] p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Textos estándar y editor */}
          <div className="space-y-4 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">
                1. Texto y escenario comparable
              </h2>
              <span
                className={`font-mono text-xs tabular-nums ${
                  textValid ? 'text-slate-400' : 'text-red-400'
                }`}
              >
                {trimmedText.length} / {MAX_TTS_EVAL_TEXT_LENGTH} caracteres
              </span>
            </div>

            <div className="flex flex-wrap gap-2">
              {TTS_COMPARABLE_PRESETS.map((preset) => {
                const active = selectedPresetId === preset.id && text === preset.text;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`cursor-pointer rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                      active
                        ? 'border-[#38BDF8] bg-[#0E2444] text-white'
                        : 'border-[#1E3356] bg-[#050912] text-slate-300 hover:border-slate-500 hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            <label className="block">
              <span className="sr-only">Texto a sintetizar</span>
              <textarea
                rows={3}
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setConfirmPending(false);
                }}
                placeholder="Escribí una frase corta de Delivery Plus para comparar los 3 motores..."
                className="w-full rounded-lg border border-[#1E3356] bg-[#050912] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
              />
            </label>

            {!textValid && (
              <p className="text-xs text-red-400">
                Ingresá entre {MIN_TTS_EVAL_TEXT_LENGTH} y {MAX_TTS_EVAL_TEXT_LENGTH} caracteres para
                controlar el consumo de evaluación.
              </p>
            )}
          </div>

          {/* Escenario de voz + modo comparativo */}
          <div className="space-y-4 lg:col-span-5">
            <h2 className="text-base font-semibold text-white">
              2. Perfil de voz y criterio de prueba
            </h2>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-400">Escenario evaluado</p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { id: 'valentina', title: 'Valentina', sub: 'Mujer · español AR' },
                    { id: 'mateo', title: 'Mateo', sub: 'Hombre · español AR' },
                  ] as const
                ).map((item) => {
                  const active = persona === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setPersona(item.id);
                        setConfirmPending(false);
                      }}
                      className={`cursor-pointer rounded-lg border p-3 text-left transition-colors ${
                        active
                          ? 'border-[#38BDF8] bg-[#0E2444]'
                          : 'border-[#1E3356] bg-[#050912] hover:border-slate-500'
                      }`}
                    >
                      <p className="text-sm font-semibold text-white">{item.title}</p>
                      <p className="text-xs text-slate-400">{item.sub}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-400">Modo de comparación</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => {
                    setComparisonMode('comparable_neutral');
                    setConfirmPending(false);
                  }}
                  className={`cursor-pointer rounded-lg border p-2.5 text-left transition-colors ${
                    comparisonMode === 'comparable_neutral'
                      ? 'border-[#38BDF8] bg-[#0E2444]'
                      : 'border-[#1E3356] bg-[#050912] hover:border-slate-500'
                  }`}
                >
                  <p className="text-xs font-semibold text-white">Base comparable (neutro)</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Mismo texto exacto sin ajustes extra por motor.
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setComparisonMode('provider_optimized');
                    setConfirmPending(false);
                  }}
                  className={`cursor-pointer rounded-lg border p-2.5 text-left transition-colors ${
                    comparisonMode === 'provider_optimized'
                      ? 'border-[#38BDF8] bg-[#0E2444]'
                      : 'border-[#1E3356] bg-[#050912] hover:border-slate-500'
                  }`}
                >
                  <p className="text-xs font-semibold text-white">Optimizado por proveedor</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Aplica style (Gemini) y voice_settings (ElevenLabs).
                  </p>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Selección de proveedores + botón con confirmación explícita */}
        <div className="flex flex-col justify-between gap-4 border-t border-[#16233B] pt-4 md:flex-row md:items-center">
          <div className="flex flex-wrap items-center gap-4">
            <span className="text-xs font-medium text-slate-400">Proveedores a incluir:</span>
            {PROVIDER_ORDER.map((id) => {
              const st = statusByProvider[id];
              return (
                <label
                  key={id}
                  className="inline-flex cursor-pointer items-center gap-2 text-sm text-slate-200"
                >
                  <input
                    type="checkbox"
                    checked={selectedProviders[id]}
                    onChange={() => toggleProviderSelection(id)}
                    className="h-4 w-4 rounded border-[#1E3356] bg-[#050912] accent-[#0EA5E9]"
                  />
                  <span>{st?.label ?? id}</span>
                </label>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {anyRunning && (
              <button
                type="button"
                onClick={handleCancelAll}
                className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-red-500/50 bg-red-950/40 px-4 py-2 text-sm font-medium text-red-200 hover:bg-red-950/70"
              >
                <Square className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cancelar en curso</span>
              </button>
            )}

            {!confirmPending ? (
              <button
                type="button"
                disabled={!textValid || activeProvidersList.length === 0 || anyRunning}
                onClick={() => setConfirmPending(true)}
                className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#0EA5E9] px-4 py-2 text-sm font-semibold text-[#04101F] transition-colors hover:bg-[#38BDF8] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Play className="h-4 w-4" aria-hidden="true" />
                <span>Evaluar seleccionados ({activeProvidersList.length})</span>
              </button>
            ) : (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[#38BDF8]/60 bg-[#0A1A33] px-3 py-2">
                <span className="text-xs text-slate-200">
                  Vas a consultar {activeProvidersList.length} proveedor(es) ({trimmedText.length}{' '}
                  chars). ¿Confirmás?
                </span>
                <button
                  type="button"
                  onClick={() => void handleConfirmAndRunSelected()}
                  className="cursor-pointer rounded-md bg-[#0EA5E9] px-3 py-1 text-xs font-semibold text-[#04101F] hover:bg-[#38BDF8]"
                >
                  Sí, generar audio
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmPending(false)}
                  className="cursor-pointer rounded-md border border-[#1E3356] px-2.5 py-1 text-xs text-slate-300 hover:text-white"
                >
                  Cancelar
                </button>
              </div>
            )}
          </div>
        </div>

        {globalError && (
          <p role="alert" className="text-xs text-red-400">
            {globalError}
          </p>
        )}
      </section>

      {/* Tarjetas lado a lado por proveedor */}
      <section aria-label="Resultados por proveedor" className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {PROVIDER_ORDER.map((providerId) => {
          const st = statusByProvider[providerId];
          const result = results[providerId];
          const isRunning = runningProviders[providerId];
          const audioUrl = blobUrls[providerId];
          const effectiveDuration =
            result?.audioDurationSeconds ?? measuredDurations[providerId] ?? null;
          const personaDefault = st?.personaVoices[persona];

          return (
            <article
              key={providerId}
              className="flex flex-col justify-between space-y-4 rounded-xl border border-[#16233B] bg-[#080F1D] p-5"
            >
              <div className="space-y-3">
                {/* Encabezado de tarjeta */}
                <div className="flex items-start justify-between gap-2 border-b border-[#16233B] pb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Volume2 className="h-4 w-4 text-[#38BDF8]" aria-hidden="true" />
                      <h3 className="text-base font-bold text-white">{st?.label ?? providerId}</h3>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">
                      {st?.configured
                        ? 'Credenciales detectadas en servidor'
                        : `Pendiente en servidor: ${st?.missingEnvVars.join(', ') || 'configuración'}`}
                    </p>
                  </div>
                  <span
                    className={`font-mono text-[11px] font-semibold uppercase ${
                      st?.configured ? 'text-emerald-400' : 'text-amber-400'
                    }`}
                  >
                    {st?.configured ? 'Configurado' : 'Sin clave/URL'}
                  </span>
                </div>

                {/* Selector de modelo y voz */}
                <div className="space-y-2.5 text-xs">
                  {st && st.supportedModels.length > 0 && (
                    <label className="block space-y-1">
                      <span className="text-slate-400">Modelo</span>
                      <select
                        value={modelOverrides[providerId] ?? st.defaultModel}
                        onChange={(e) =>
                          setModelOverrides((prev) => ({
                            ...prev,
                            [providerId]: e.target.value,
                          }))
                        }
                        className="w-full rounded-lg border border-[#1E3356] bg-[#050912] px-2.5 py-1.5 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                      >
                        {st.supportedModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {providerId === 'gemini' && (
                    <label className="block space-y-1">
                      <span className="text-slate-400">Voz prebuilt Gemini</span>
                      <select
                        value={voiceOverrides.gemini ?? personaDefault?.voiceId ?? 'Kore'}
                        onChange={(e) =>
                          setVoiceOverrides((prev) => ({ ...prev, gemini: e.target.value }))
                        }
                        className="w-full rounded-lg border border-[#1E3356] bg-[#050912] px-2.5 py-1.5 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                      >
                        {GEMINI_PREBUILT_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {providerId === 'elevenlabs' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-slate-400">Voz ElevenLabs</span>
                        <button
                          type="button"
                          onClick={() => void handleLoadElevenVoices()}
                          disabled={elevenVoicesLoading || !st?.configured}
                          className="cursor-pointer text-[11px] font-medium text-[#38BDF8] hover:underline disabled:cursor-not-allowed disabled:opacity-45"
                        >
                          {elevenVoicesLoading
                            ? 'Cargando...'
                            : 'Cargar voces de mi cuenta'}
                        </button>
                      </div>
                      {elevenVoices.length > 0 ? (
                        <select
                          value={
                            voiceOverrides.elevenlabs ??
                            personaDefault?.voiceId ??
                            elevenVoices[0].id
                          }
                          onChange={(e) =>
                            setVoiceOverrides((prev) => ({
                              ...prev,
                              elevenlabs: e.target.value,
                            }))
                          }
                          className="w-full rounded-lg border border-[#1E3356] bg-[#050912] px-2.5 py-1.5 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                        >
                          {personaDefault && (
                            <option value={personaDefault.voiceId}>
                              {personaDefault.voiceLabel} (por defecto)
                            </option>
                          )}
                          {elevenVoices.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name} ({[v.gender, v.accent, v.category].filter(Boolean).join(' · ')})
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          value={voiceOverrides.elevenlabs ?? ''}
                          onChange={(e) =>
                            setVoiceOverrides((prev) => ({
                              ...prev,
                              elevenlabs: e.target.value,
                            }))
                          }
                          placeholder={`Por defecto: ${personaDefault?.voiceLabel ?? 'Infinity'}`}
                          className="w-full rounded-lg border border-[#1E3356] bg-[#050912] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
                        />
                      )}
                      {elevenVoicesError && (
                        <p className="text-[11px] text-amber-300">{elevenVoicesError}</p>
                      )}
                    </div>
                  )}

                  {providerId === 'vozsur' && (
                    <label className="block space-y-1">
                      <span className="text-slate-400">Voz en VozSur (solo femeninas disponibles)</span>
                      <select
                        value={voiceOverrides.vozsur ?? 'valentina-ar'}
                        onChange={(e) =>
                          setVoiceOverrides((prev) => ({ ...prev, vozsur: e.target.value }))
                        }
                        className="w-full rounded-lg border border-[#1E3356] bg-[#050912] px-2.5 py-1.5 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                      >
                        {VOZSUR_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  {providerId === 'chatterbox' && (
                    <label className="block space-y-1">
                      <span className="text-slate-400">Identificador de voz (Ronda 2 · opcional)</span>
                      <input
                        type="text"
                        value={voiceOverrides.chatterbox ?? ''}
                        onChange={(e) =>
                          setVoiceOverrides((prev) => ({
                            ...prev,
                            chatterbox: e.target.value,
                          }))
                        }
                        placeholder={`Por defecto: ${personaDefault?.voiceId ?? 'valentina-ar'}`}
                        className="w-full rounded-lg border border-[#1E3356] bg-[#050912] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
                      />
                    </label>
                  )}

                  {personaDefault && (
                    <p className="text-[11px] leading-relaxed text-slate-400">
                      {personaDefault.equivalenceNotice}
                    </p>
                  )}
                  {st?.commercialNotice && (
                    <p className="rounded-md border border-[#16233B] bg-[#050912] p-2 text-[11px] leading-relaxed text-slate-300">
                      {st.commercialNotice}
                    </p>
                  )}
                </div>

                {/* Estado de la muestra generada */}
                <div className="rounded-lg border border-[#16233B] bg-[#050912] p-3.5">
                  {isRunning ? (
                    <div className="flex items-center gap-2 text-xs text-[#38BDF8]">
                      <AudioLines className="h-4 w-4 animate-pulse" aria-hidden="true" />
                      <span>Generando audio real en servidor...</span>
                    </div>
                  ) : !result ? (
                    <p className="text-xs text-slate-500">
                      Sin muestra generada todavía. Confirmá una prueba arriba para escuchar y
                      medir este proveedor.
                    </p>
                  ) : result.ok && audioUrl ? (
                    <div className="space-y-3">
                      <audio
                        controls
                        src={audioUrl}
                        onLoadedMetadata={(e) => {
                          const dur = e.currentTarget.duration;
                          if (Number.isFinite(dur) && dur > 0) {
                            setMeasuredDurations((prev) => ({
                              ...prev,
                              [providerId]: Number(dur.toFixed(2)),
                            }));
                          }
                        }}
                        className="h-9 w-full"
                      />
                      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                        <div>
                          <dt className="text-slate-400">Latencia</dt>
                          <dd className="font-mono font-semibold text-white tabular-nums">
                            {result.latencyMs} ms
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-400">Duración</dt>
                          <dd className="font-mono font-semibold text-white tabular-nums">
                            {effectiveDuration !== null ? `${effectiveDuration} s` : '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-400">Formato / Tamaño</dt>
                          <dd className="font-mono text-slate-200 tabular-nums">
                            {(result.format ?? 'audio').toUpperCase()} · {formatBytesKb(result.sizeBytes)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-400">Costo ref. (sin validar factura)</dt>
                          <dd className="font-mono text-slate-200 tabular-nums">
                            {formatUsd(result.estimatedCostUsd)}
                          </dd>
                        </div>
                      </dl>
                      <p className="text-[11px] text-slate-400">{result.costBasisNote}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      <p className="font-mono text-xs font-semibold text-red-400">
                        Falló ({result.errorCode ?? 'error'}) · {result.latencyMs} ms
                      </p>
                      <p className="text-xs leading-relaxed text-red-200">
                        {result.errorMessage || 'El proveedor devolvió un error.'}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 border-t border-[#16233B] pt-3">
                <span className="text-[11px] text-slate-500">
                  {result ? `Última prueba: ${new Date(result.evaluatedAt).toLocaleTimeString('es-AR')}` : 'Sin fallback silencioso'}
                </span>
                <button
                  type="button"
                  disabled={!textValid || isRunning}
                  onClick={() => void runSingleProvider(providerId)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#1E3356] bg-[#050912] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-[#38BDF8]/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <RefreshCw className="h-3 w-3" aria-hidden="true" />
                  <span>{result ? 'Reintentar solo este' : 'Probar solo este'}</span>
                </button>
              </div>
            </article>
          );
        })}
      </section>

      {/* Matriz manual de evaluación comparativa (7 criterios, escala 1 a 5) */}
      <section className="space-y-4 rounded-xl border border-[#16233B] bg-[#080F1D] p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-3 border-b border-[#16233B] pb-4 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-base font-bold text-white">
              3. Matriz de evaluación manual (1 a 5)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Puntuación subjetiva tuya después de escuchar cada muestra. El sistema no elige ganador
              automático ni guarda estas notas en Supabase.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyMarkdownSummary()}
            className="inline-flex cursor-pointer items-center gap-2 self-start rounded-lg border border-[#1E3356] bg-[#050912] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-[#38BDF8]/60 hover:text-white"
          >
            {copiedSummary ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                <span>Resumen copiado</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copiar resumen Markdown</span>
              </>
            )}
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#16233B] text-slate-400">
                <th className="py-2.5 pr-4 font-semibold">Criterio</th>
                <th className="px-3 py-2.5 font-semibold">Gemini TTS</th>
                <th className="px-3 py-2.5 font-semibold">ElevenLabs</th>
                <th className="px-3 py-2.5 font-semibold">VozSur (ref.)</th>
                <th className="px-3 py-2.5 font-semibold">Chatterbox (R2)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#16233B]">
              {TTS_RUBRIC_CRITERIA.map((criterion) => (
                <tr key={criterion.id}>
                  <td className="py-3 pr-4 align-top">
                    <p className="font-medium text-white">{criterion.label}</p>
                    <p className="mt-0.5 text-[11px] text-slate-400">{criterion.hint}</p>
                  </td>
                  {PROVIDER_ORDER.map((providerId) => {
                    const current = rubricScores[providerId][criterion.id] ?? 0;
                    return (
                      <td key={providerId} className="px-3 py-3 align-middle">
                        <div className="inline-flex items-center gap-1" role="group" aria-label={`${criterion.label} - ${providerId}`}>
                          {[1, 2, 3, 4, 5].map((score) => {
                            const selected = current === score;
                            return (
                              <button
                                key={score}
                                type="button"
                                onClick={() => handleSetScore(providerId, criterion.id, score)}
                                className={`h-7 w-7 cursor-pointer rounded border font-mono text-xs tabular-nums transition-colors ${
                                  selected
                                    ? 'border-[#38BDF8] bg-[#0EA5E9] font-bold text-[#04101F]'
                                    : 'border-[#1E3356] bg-[#050912] text-slate-300 hover:border-slate-500'
                                }`}
                              >
                                {score}
                              </button>
                            );
                          })}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
              <tr className="bg-[#050912]">
                <td className="py-3 pr-4 font-semibold text-white">
                  Promedio según tus puntajes
                </td>
                {PROVIDER_ORDER.map((providerId) => (
                  <td key={providerId} className="px-3 py-3 font-mono text-sm font-bold text-[#38BDF8] tabular-nums">
                    {rubricTotals[providerId].avg}{' '}
                    <span className="text-[11px] font-normal text-slate-400">
                      ({rubricTotals[providerId].count}/7)
                    </span>
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>

        <div className="grid grid-cols-1 gap-4 pt-2 md:grid-cols-2">
          {PROVIDER_ORDER.map((providerId) => (
            <label key={providerId} className="block space-y-1.5 text-xs">
              <span className="font-medium text-slate-300">
                Notas sobre {statusByProvider[providerId]?.label ?? providerId}
              </span>
              <textarea
                rows={2}
                value={rubricNotes[providerId]}
                onChange={(e) =>
                  setRubricNotes((prev) => ({ ...prev, [providerId]: e.target.value }))
                }
                placeholder="Ej. Acento natural en 'Villa Cabello', pausas en DP-0042..."
                className="w-full rounded-lg border border-[#1E3356] bg-[#050912] px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-[#38BDF8] focus:outline-none"
              />
            </label>
          ))}
        </div>
      </section>

      {/* Registro mínimo de sesión (sin textos ni audios) */}
      <section className="space-y-3 rounded-xl border border-[#16233B] bg-[#080F1D] p-5">
        <h2 className="text-sm font-semibold text-white">
          Métricas técnicas recientes de esta sesión (sin textos ni audios)
        </h2>
        {metrics.length === 0 ? (
          <p className="text-xs text-slate-500">
            Todavía no se ejecutaron pruebas TTS en esta sesión del servidor.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead>
                <tr className="border-b border-[#16233B] text-slate-400">
                  <th className="py-2 pr-3 font-medium">Hora</th>
                  <th className="py-2 pr-3 font-medium">Proveedor / Modelo</th>
                  <th className="py-2 pr-3 font-medium">Escenario</th>
                  <th className="py-2 pr-3 font-medium">Latencia</th>
                  <th className="py-2 pr-3 font-medium">Formato / Tamaño</th>
                  <th className="py-2 font-medium">Resultado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#16233B]">
                {metrics.map((m) => (
                  <tr key={m.id}>
                    <td className="py-2 pr-3 font-mono text-slate-400 tabular-nums">
                      {new Date(m.evaluatedAt).toLocaleTimeString('es-AR')}
                    </td>
                    <td className="py-2 pr-3 text-slate-200">
                      {m.provider} · <span className="font-mono text-slate-400">{m.model}</span>
                    </td>
                    <td className="py-2 pr-3 text-slate-300">
                      {m.persona} ({m.comparisonMode === 'comparable_neutral' ? 'neutro' : 'optimizado'})
                    </td>
                    <td className="py-2 pr-3 font-mono text-white tabular-nums">{m.latencyMs} ms</td>
                    <td className="py-2 pr-3 font-mono text-slate-300 tabular-nums">
                      {m.format ? `${m.format.toUpperCase()} · ${formatBytesKb(m.sizeBytes)}` : '—'}
                    </td>
                    <td className="py-2">
                      {m.ok ? (
                        <span className="font-mono text-emerald-400">OK</span>
                      ) : (
                        <span className="font-mono text-red-400">
                          {m.errorCode ?? 'error'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
