import { useState } from 'react';
import {
  AlertCircle,
  CloudLightning,
  CloudRain,
  Compass,
  ExternalLink,
  RefreshCw,
  Sun,
} from 'lucide-react';
import {
  WEATHER_LABELS,
  formatLocalDateTime,
  type UserRole,
  type WeatherCondition,
  type WeatherReport,
} from '../domain/dispatch';
import type { LiveWeatherPayload } from '../domain/weather';

interface WeatherPanelProps {
  liveWeather: LiveWeatherPayload | null;
  liveWeatherLoading: boolean;
  liveWeatherError: string | null;
  manualWeatherReport: WeatherReport | null;
  activeRole: UserRole;
  onRefreshLiveWeather: () => void;
  onUpdateManualWeather: (condition: WeatherCondition, note: string) => Promise<void>;
}

export function WeatherPanel({
  liveWeather,
  liveWeatherLoading,
  liveWeatherError,
  manualWeatherReport,
  activeRole,
  onRefreshLiveWeather,
  onUpdateManualWeather,
}: WeatherPanelProps) {
  const [weatherNote, setWeatherNote] = useState('');
  const [savingManual, setSavingManual] = useState(false);

  async function handleManualChange(condition: WeatherCondition) {
    setSavingManual(true);
    try {
      await onUpdateManualWeather(condition, weatherNote.trim());
    } finally {
      setSavingManual(false);
    }
  }

  const isLive = liveWeather?.status === 'live' && Boolean(liveWeather.observed);
  const observed = liveWeather?.observed;
  const advice = liveWeather?.operationalAdvice;

  return (
    <section
      aria-label="Clima y condiciones operativas en Villa Cabello"
      className="rounded-xl border border-[#16233B] bg-[#080F1D] p-5"
    >
      <div className="flex flex-col gap-4 border-b border-[#16233B] pb-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="font-medium text-[#38BDF8]">Clima en Villa Cabello, Posadas</span>
            <span aria-hidden="true">·</span>
            <span>
              {isLive && observed
                ? `Observado ${formatLocalDateTime(observed.observedAt)}`
                : 'Fuente externa sin conexión activa'}
            </span>
          </div>

          {liveWeatherLoading ? (
            <p className="text-base font-semibold text-slate-200">
              Consultando datos meteorológicos...
            </p>
          ) : isLive && observed ? (
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <p className="font-mono text-2xl font-bold text-white tabular-nums">
                {observed.temperatureC} °C
              </p>
              <p className="text-sm font-medium text-slate-200">{observed.description}</p>
              <p className="font-mono text-xs text-slate-400 tabular-nums">
                ST {observed.feelsLikeC} °C · Humedad {observed.humidityPct}% · Viento{' '}
                {observed.windKmh} km/h
              </p>
            </div>
          ) : (
            <div className="flex items-start gap-2.5 pt-1">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <div>
                <p className="text-sm font-semibold text-white">Clima no disponible</p>
                <p className="mt-0.5 text-xs text-slate-400">
                  {liveWeatherError ||
                    liveWeather?.error ||
                    'No hay proveedor meteorológico configurado en el servidor.'}{' '}
                  Los envíos siguen funcionando normalmente sin bloquear pedidos.
                </p>
              </div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <button
            type="button"
            onClick={onRefreshLiveWeather}
            disabled={liveWeatherLoading}
            className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#1E3356] bg-[#050A14] px-3 py-1.5 text-slate-200 hover:border-[#38BDF8]/60 hover:text-white disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${liveWeatherLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>Actualizar clima</span>
          </button>

          <a
            href={liveWeather?.attributionUrl ?? 'https://openweathermap.org/'}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-slate-400 hover:text-[#38BDF8]"
          >
            <span>{liveWeather?.attributionText ?? 'Datos meteorológicos: OpenWeather'}</span>
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </a>
        </div>
      </div>

      {/* Pronóstico próximo + Recomendación operativa separada */}
      {isLive && (
        <div className="mt-4 grid grid-cols-1 gap-4 border-b border-[#16233B] pb-4 lg:grid-cols-12">
          <div className="lg:col-span-7">
            <p className="text-xs font-medium text-slate-400">
              Pronóstico meteorológico próximo (bloques de 3 horas · OpenWeather)
            </p>
            {liveWeather.forecast.length === 0 ? (
              <p className="mt-2 text-xs text-slate-400">Sin bloques de pronóstico disponibles.</p>
            ) : (
              <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {liveWeather.forecast.map((slot) => (
                  <div
                    key={slot.forecastAt}
                    className="rounded-lg bg-[#050A14] px-3 py-2.5 text-xs"
                  >
                    <p className="font-mono text-slate-400 tabular-nums">
                      {formatLocalDateTime(slot.forecastAt)}
                    </p>
                    <p className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
                      {slot.temperatureC} °C
                    </p>
                    <p className="mt-0.5 truncate text-slate-300">{slot.description}</p>
                    <p className="mt-0.5 font-mono text-slate-400 tabular-nums">
                      Lluvia: {slot.precipitationProbabilityPct}%
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {advice && (
            <div className="flex flex-col justify-between rounded-lg bg-[#050A14] p-3.5 lg:col-span-5">
              <div>
                <div className="flex items-center gap-2 text-xs font-medium text-[#38BDF8]">
                  <Compass className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Sugerencia operativa interna (no es dato meteorológico)</span>
                </div>
                <p className="mt-1.5 text-sm font-semibold text-white">{advice.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-slate-300">{advice.summary}</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Registro manual de despacho separado del proveedor meteorológico */}
      <div className="mt-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-start gap-2.5">
          {manualWeatherReport?.condition === 'tormenta' ? (
            <CloudLightning className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          ) : manualWeatherReport?.condition === 'lluvia_ligera' ? (
            <CloudRain className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" aria-hidden="true" />
          ) : (
            <Sun className="mt-0.5 h-4 w-4 shrink-0 text-slate-300" aria-hidden="true" />
          )}
          <div>
            <p className="text-xs font-medium text-slate-200">
              Criterio manual de despacho en zona:{' '}
              <span className="text-[#38BDF8]">
                {manualWeatherReport
                  ? WEATHER_LABELS[manualWeatherReport.condition]
                  : 'Despejado (sin declaración manual)'}
              </span>
            </p>
            <p className="mt-0.5 text-xs text-slate-400">
              {manualWeatherReport
                ? `${formatLocalDateTime(manualWeatherReport.updatedAt)} · ${
                    manualWeatherReport.note || 'Sin observación adicional'
                  }`
                : 'Referencia operativa para sugerir repartidores al crear o asignar envíos.'}
            </p>
          </div>
        </div>

        {activeRole === 'admin' && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="weather-note-input" className="sr-only">
              Nota operativa del despacho
            </label>
            <input
              id="weather-note-input"
              type="text"
              value={weatherNote}
              onChange={(e) => setWeatherNote(e.target.value)}
              placeholder="Ej: Capas listas en garaje"
              className="w-44 rounded-lg border border-[#1E3356] bg-[#050A14] px-3 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
            />
            {(['despejado', 'lluvia_ligera', 'tormenta'] as WeatherCondition[]).map((cond) => (
              <button
                key={cond}
                type="button"
                disabled={savingManual}
                onClick={() => handleManualChange(cond)}
                className={`cursor-pointer whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  manualWeatherReport?.condition === cond
                    ? 'border-[#38BDF8] bg-[#0F2442] text-white'
                    : 'border-[#1E3356] bg-[#050A14] text-slate-300 hover:text-white'
                }`}
              >
                {WEATHER_LABELS[cond]}
              </button>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
