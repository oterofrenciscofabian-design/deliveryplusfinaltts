import { useState } from 'react';
import { Database, FlaskConical, ShieldAlert, CheckSquare } from 'lucide-react';
import type { PilotMetrics } from '../domain/dispatch';

interface PilotRoadmapViewProps {
  metrics: PilotMetrics | null;
  persistenceMode?: 'supabase' | 'local_dev' | 'misconfigured_production';
  onSeedSandbox: () => Promise<void>;
  onClearSandbox: () => Promise<void>;
}

export function PilotRoadmapView({
  metrics,
  persistenceMode = 'local_dev',
  onSeedSandbox,
  onClearSandbox,
}: PilotRoadmapViewProps) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  async function handleSeed() {
    setBusy(true);
    setFeedback(null);
    try {
      await onSeedSandbox();
      setFeedback('Se cargaron los registros de prueba etiquetados de Villa Cabello.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Error al cargar datos de prueba.');
    } finally {
      setBusy(false);
    }
  }

  async function handleClear() {
    setBusy(true);
    setFeedback(null);
    try {
      await onClearSandbox();
      setFeedback('Se limpiaron todos los registros de prueba. Los registros reales se conservan.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Error al limpiar datos de prueba.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-7xl space-y-8 px-4 py-8 sm:px-6 lg:px-8">
      <div className="border-b border-[#16233B] pb-6">
        <p className="text-xs font-medium text-[#38BDF8]">
          Transparencia técnica y operativa · Piloto Villa Cabello · Modo:{' '}
          {persistenceMode === 'supabase'
            ? 'Supabase Auth + RLS'
            : persistenceMode === 'misconfigured_production'
              ? 'Producción sin configurar'
              : 'Desarrollo local'}
        </p>
        <h1 className="mt-1 text-2xl font-bold text-white sm:text-3xl">
          Estado real del MVP y decisiones pendientes
        </h1>
        <p className="mt-2 max-w-3xl text-sm text-slate-400">
          Esta pantalla separa lo que ya funciona con persistencia real en este entorno de las
          hipótesis comerciales y módulos que todavía requieren validación tuya antes de escalar.
        </p>
      </div>

      {/* Conteo real del almacenamiento */}
      <section className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-[#16233B] bg-[#080F1D] p-4">
          <p className="text-xs text-slate-400">Comercios y emprendedores</p>
          <p className="mt-1 font-mono text-2xl font-bold text-white tabular-nums">
            {metrics ? metrics.businessesTotal + metrics.entrepreneursTotal : '—'}
          </p>
        </div>
        <div className="rounded-xl border border-[#16233B] bg-[#080F1D] p-4">
          <p className="text-xs text-slate-400">Repartidores activos</p>
          <p className="mt-1 font-mono text-2xl font-bold text-[#38BDF8] tabular-nums">
            {metrics ? `${metrics.ridersAvailable}/${metrics.ridersTotal}` : '—'}
          </p>
        </div>
        <div className="rounded-xl border border-[#16233B] bg-[#080F1D] p-4">
          <p className="text-xs text-slate-400">Envíos entregados</p>
          <p className="mt-1 font-mono text-2xl font-bold text-emerald-400 tabular-nums">
            {metrics ? metrics.ordersDelivered : '—'}
          </p>
        </div>
        <div className="rounded-xl border border-[#16233B] bg-[#080F1D] p-4">
          <p className="text-xs text-slate-400">Registros de prueba (sandbox)</p>
          <p className="mt-1 font-mono text-2xl font-bold text-amber-300 tabular-nums">
            {metrics ? metrics.sandboxCount : '—'}
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="space-y-4 rounded-xl border border-[#16233B] bg-[#080F1D] p-6">
          <div className="flex items-center gap-2 border-b border-[#16233B] pb-3">
            <CheckSquare className="h-5 w-5 text-[#38BDF8]" aria-hidden="true" />
            <h2 className="text-lg font-bold text-white">Qué ya está implementado y qué está bloqueado</h2>
          </div>
          <ul className="space-y-2.5 text-sm text-slate-300">
            <li>• RLS activo en las 6 tablas iniciales (confirmado), pero permisos por rol y consentimiento aún pendientes de prueba con las 4 cuentas reales.</li>
            <li>• Migración 0004 preparada: tabla auditada profile_role_audit y refuerzo del trigger anti-escalada antes de promover la cuenta admin de prueba.</li>
            <li>• Etapa 2 y tracking GPS preparados con corte automático al entregar/cancelar y detección de señal vencida (&gt; 2 min).</li>
            <li>• Clima OpenWeather Free y mapa MapTiler Flex desactivados por defecto (VITE_MAP_TILES_ENABLED=false) hasta validar Auth/RLS y permisos reales de GPS.</li>
          </ul>
        </section>

        <section className="space-y-4 rounded-xl border border-[#16233B] bg-[#080F1D] p-6">
          <div className="flex items-center gap-2 border-b border-[#16233B] pb-3">
            <ShieldAlert className="h-5 w-5 text-amber-400" aria-hidden="true" />
            <h2 className="text-lg font-bold text-white">Orden obligatorio de validación</h2>
          </div>
          <ul className="space-y-2.5 text-sm text-slate-300">
            <li>
              <strong className="text-white">1. Aplicar 0004 y probar 4 cuentas aisladas:</strong>{' '}
              comprobar qué permite y qué bloquea comercio, emprendedor, repartidor y admin, más
              consentimiento público de Etapa 2 y registro en profile_role_audit.
            </li>
            <li>
              <strong className="text-white">2. Activar OpenWeather Free:</strong> cargar{' '}
              <span className="font-mono text-[#38BDF8]">OPENWEATHER_API_KEY</span> solo en servidor
              (60 req/min y 1M/mes con atribución visible).
            </li>
            <li>
              <strong className="text-white">3. Probar GPS real antes de encender tiles:</strong>{' '}
              validar permiso denegado, ubicación autorizada y señal vencida en dispositivos reales.
            </li>
            <li>
              <strong className="text-white">4. Activar MapTiler Flex (USD 30/mes):</strong>{' '}
              restringir <span className="font-mono text-[#38BDF8]">VITE_MAPTILER_API_KEY</span> por
              Allowed HTTP Origins, fijar Spending Limit y habilitar{' '}
              <span className="font-mono text-[#38BDF8]">VITE_MAP_TILES_ENABLED=true</span>.
            </li>
          </ul>
        </section>
      </div>

      {persistenceMode === 'local_dev' && (
        <section className="rounded-xl border border-[#1E3356] bg-[#080F1D] p-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <FlaskConical className="h-4 w-4 text-amber-300" aria-hidden="true" />
                <span>Entorno de pruebas aislado (solo desarrollo local)</span>
              </div>
              <p className="text-xs text-slate-400">
                Carga 5 perfiles y 2 envíos etiquetados explícitamente como &ldquo;Prueba&rdquo; para
                recorrer el flujo sin mezclarlos con producción.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busy}
                onClick={handleSeed}
                className="inline-flex cursor-pointer items-center gap-2 rounded-lg bg-[#0EA5E9] px-4 py-2 text-xs font-semibold text-[#04101F] hover:bg-[#38BDF8] disabled:opacity-50"
              >
                <Database className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Cargar datos de prueba</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleClear}
                className="cursor-pointer rounded-lg border border-[#243B61] px-4 py-2 text-xs font-medium text-slate-200 hover:bg-[#10203B] disabled:opacity-50"
              >
                Limpiar solo pruebas
              </button>
            </div>
          </div>

          {feedback && (
            <p className="mt-4 rounded-lg border border-[#16233B] bg-[#050A14] px-3.5 py-2.5 text-xs text-slate-200">
              {feedback}
            </p>
          )}
        </section>
      )}
    </div>
  );
}
