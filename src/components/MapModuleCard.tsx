import { MapPin, MapPinOff, Radio, ShieldAlert } from 'lucide-react';
import { formatLocalDateTime, ROLE_LABELS, VEHICLE_LABELS, type UserRole } from '../domain/dispatch';
import type { RiderLocationView } from '../domain/pilotPolicy';
import { resolvePilotMapAdapter } from '../infrastructure/mapAdapter';
import { LeafletPilotMap } from './LeafletPilotMap';

interface MapModuleCardProps {
  locations: RiderLocationView[];
  activeRole: UserRole;
}

export function MapModuleCard({ locations, activeRole }: MapModuleCardProps) {
  const adapter = resolvePilotMapAdapter();
  const activeSignals = locations.filter((l) => l.trackingActive);

  return (
    <section
      aria-label="Mapa operativo y señales en vivo"
      className="space-y-4 rounded-xl border border-[#16233B] bg-[#080F1D] p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          {adapter.enabled ? (
            <MapPin className="mt-0.5 h-5 w-5 shrink-0 text-[#38BDF8]" aria-hidden="true" />
          ) : (
            <MapPinOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
          )}
          <div>
            <p className="text-xs font-medium text-slate-400">
              {adapter.name} · Vista acotada para {ROLE_LABELS[activeRole]}
            </p>
            <h2 className="mt-0.5 text-sm font-semibold text-white">
              {adapter.enabled
                ? 'Mapa operativo en tiempo real (Villa Cabello, Posadas)'
                : 'Mapa interactivo desactivado hasta completar validaciones reales'}
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-300">
              {adapter.enabled
                ? 'Se muestran únicamente coordenadas reales autorizadas para tu rol y envíos en curso. Nunca se agregan marcadores simulados.'
                : adapter.disabledReason}
            </p>
          </div>
        </div>

        <div className="shrink-0 rounded-lg border border-[#16233B] bg-[#050A14] px-3 py-1.5 text-xs text-slate-300">
          Señales activas visibles:{' '}
          <strong className="font-mono text-[#38BDF8] tabular-nums">
            {activeSignals.length}
          </strong>
        </div>
      </div>

      {adapter.enabled ? (
        <LeafletPilotMap adapter={adapter} locations={locations} />
      ) : (
        <div className="rounded-lg border border-amber-500/30 bg-[#050A14] p-4 text-xs text-slate-300">
          <div className="flex items-start gap-2">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
            <div className="space-y-1.5">
              <p className="font-semibold text-white">
                Requisitos antes de encender los tiles comerciales de MapTiler Flex (USD 30/mes)
              </p>
              <p className="text-slate-400">
                1. Verificar Auth/RLS con las 4 cuentas reales. 2. Probar permiso GPS denegado/concedido,
                lectura autorizada y señal vencida (&gt; 2 min). 3. Configurar en MapTiler Cloud{' '}
                <strong className="text-slate-200">Allowed HTTP Origins</strong> y{' '}
                <strong className="text-slate-200">Spending Limit</strong> (para controlar excedentes de
                USD 2,50 cada 1.000 sesiones). 4. Cargar{' '}
                <span className="font-mono text-[#38BDF8]">VITE_MAPTILER_API_KEY</span> y{' '}
                <span className="font-mono text-[#38BDF8]">VITE_MAP_TILES_ENABLED=true</span>.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Resumen explícito de señales autorizadas (en vivo, vencidas, sin permiso o apagadas) */}
      <div className="border-t border-[#16233B] pt-4">
        <h3 className="text-xs font-semibold text-slate-300">
          Estado real de señales autorizadas ({locations.length})
        </h3>
        {locations.length === 0 ? (
          <p className="mt-2 text-xs text-slate-400">
            No hay lecturas de ubicación autorizadas para mostrar en este rol o envío.
          </p>
        ) : (
          <div className="mt-2.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {locations.map((loc) => (
              <div
                key={loc.riderProfileId}
                className="rounded-lg border border-[#16233B] bg-[#050A14] px-3.5 py-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-white">{loc.riderName}</span>
                  <span className="text-slate-400">
                    {loc.vehicle ? VEHICLE_LABELS[loc.vehicle] : 'Repartidor'}
                  </span>
                </div>
                <p className="mt-1 flex items-center gap-1.5 text-slate-200">
                  <Radio
                    className={`h-3.5 w-3.5 shrink-0 ${
                      loc.freshness.state === 'live'
                        ? 'text-[#38BDF8]'
                        : loc.freshness.state === 'stale'
                          ? 'text-amber-400'
                          : loc.freshness.state === 'denied'
                            ? 'text-red-400'
                            : 'text-slate-400'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{loc.freshness.label}</span>
                </p>
                <p className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                  {loc.activeOrderCode ? `Envío ${loc.activeOrderCode} · ` : ''}
                  {formatLocalDateTime(loc.recordedAt)}
                  {typeof loc.accuracyMeters === 'number' ? ` · ±${loc.accuracyMeters} m` : ''}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
