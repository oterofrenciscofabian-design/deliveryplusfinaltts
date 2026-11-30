import { MapPinOff } from 'lucide-react';
import { DISABLED_PILOT_MAP_ADAPTER } from '../infrastructure/mapAdapter';

export function MapModuleCard() {
  const adapter = DISABLED_PILOT_MAP_ADAPTER;

  return (
    <section
      aria-label="Estado del mapa operativo"
      className="rounded-xl border border-[#16233B] bg-[#080F1D] p-5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <MapPinOff className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
          <div>
            <p className="text-xs font-medium text-slate-400">
              Adaptador de mapa preparado · Sin tiles activos
            </p>
            <h2 className="mt-0.5 text-sm font-semibold text-white">
              Mapa interactivo y tracking en vivo desactivados
            </h2>
            <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-300">
              {adapter.disabledReason}
            </p>
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#16233B] pt-4 text-xs sm:grid-cols-2">
        {adapter.alternatives.map((alt) => (
          <div key={alt.provider} className="rounded-lg bg-[#050A14] px-3.5 py-2.5">
            <p className="font-medium text-white">{alt.provider}</p>
            <p className="mt-0.5 font-mono text-[#38BDF8]">{alt.startingCostUsdMonth}</p>
            <p className="mt-1 text-slate-400">{alt.notes}</p>
          </div>
        ))}
      </div>
    </section>
  );
}
