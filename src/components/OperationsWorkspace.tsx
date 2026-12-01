import { useMemo, useState } from 'react';
import { Search, RefreshCw, Plus } from 'lucide-react';
import {
  ROLE_LABELS,
  STATUS_LABELS,
  formatLocalDateTime,
  type DeliveryOrder,
  type OrderStatus,
  type PilotProfile,
  type UserRole,
  type WeatherCondition,
  type WeatherReport,
} from '../domain/dispatch';
import type { RiderLocationView, RiderPublicProfileView } from '../domain/pilotPolicy';
import type { LiveWeatherPayload } from '../domain/weather';
import type { RealtimeConnectionStatus } from '../services/realtimeSync';
import { OrderDetailPanel } from './OrderDetailPanel';
import { WeatherPanel } from './WeatherPanel';
import { MapModuleCard } from './MapModuleCard';
import { RiderTrackingControls } from './RiderTrackingControls';

type StatusFilter = 'todos' | 'pendientes' | 'en_curso' | 'entregados' | 'incidentes';

interface OperationsWorkspaceProps {
  isSupabaseMode?: boolean;
  activeRole: UserRole;
  activeProfileId: string;
  onChangeRole: (role: UserRole, profileId?: string) => void;
  profiles: PilotProfile[];
  riderPublicProfiles: RiderPublicProfileView[];
  locations: RiderLocationView[];
  orders: DeliveryOrder[];
  weatherReport: WeatherReport | null;
  liveWeather: LiveWeatherPayload | null;
  liveWeatherLoading: boolean;
  liveWeatherError: string | null;
  lastSyncedAt: string | null;
  realtimeStatus: RealtimeConnectionStatus;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onRefreshNow: () => void;
  onRefreshLiveWeather: () => void;
  onOpenCreateOrder: () => void;
  onGoToProfiles: () => void;
  onAssignOrder: (orderId: string, riderId: string) => Promise<void>;
  onTransitionOrder: (
    orderId: string,
    toStatus: OrderStatus,
    note?: string,
    delayMinutes?: number
  ) => Promise<void>;
  onUpdateWeather: (condition: WeatherCondition, note: string) => Promise<void>;
  onUpdateMyLocation: (payload: {
    lat: number;
    lng: number;
    accuracyMeters: number | null;
    trackingActive: boolean;
    permissionState: 'granted' | 'denied' | 'unavailable';
    activeOrderId: string | null;
  }) => Promise<void>;
  onSeedSandbox: () => Promise<void>;
}

export function OperationsWorkspace({
  isSupabaseMode = false,
  activeRole,
  activeProfileId,
  onChangeRole,
  profiles,
  riderPublicProfiles,
  locations,
  orders,
  weatherReport,
  liveWeather,
  liveWeatherLoading,
  liveWeatherError,
  lastSyncedAt,
  realtimeStatus,
  loading,
  error,
  onRetry,
  onRefreshNow,
  onRefreshLiveWeather,
  onOpenCreateOrder,
  onGoToProfiles,
  onAssignOrder,
  onTransitionOrder,
  onUpdateWeather,
  onUpdateMyLocation,
  onSeedSandbox,
}: OperationsWorkspaceProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('todos');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const profilesForRole = useMemo(
    () => profiles.filter((p) => p.role === activeRole && p.active),
    [profiles, activeRole]
  );

  const activeProfile =
    profilesForRole.find((p) => p.id === activeProfileId) ?? profilesForRole[0] ?? null;

  const dailySummary = useMemo(() => {
    let pending = 0;
    let inProgress = 0;
    let delivered = 0;
    let incidents = 0;
    for (const o of orders) {
      if (o.status === 'pendiente') pending += 1;
      else if (['asignado', 'en_camino_retiro', 'retirado', 'en_camino_entrega'].includes(o.status))
        inProgress += 1;
      else if (o.status === 'entregado') delivered += 1;
      else if (o.status === 'con_reclamo' || o.status === 'cancelado') incidents += 1;
    }
    return { pending, inProgress, delivered, incidents };
  }, [orders]);

  const myRiderLocation = useMemo(
    () =>
      activeProfile && activeRole === 'repartidor'
        ? locations.find((l) => l.riderProfileId === activeProfile.id) ?? null
        : null,
    [locations, activeProfile, activeRole]
  );

  const filteredOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return orders.filter((order) => {
      if (statusFilter === 'pendientes' && order.status !== 'pendiente') return false;
      if (
        statusFilter === 'en_curso' &&
        !['asignado', 'en_camino_retiro', 'retirado', 'en_camino_entrega'].includes(order.status)
      ) {
        return false;
      }
      if (statusFilter === 'entregados' && order.status !== 'entregado') return false;
      if (
        statusFilter === 'incidentes' &&
        order.status !== 'con_reclamo' &&
        order.status !== 'cancelado'
      ) {
        return false;
      }

      if (!q) return true;
      return (
        order.code.toLowerCase().includes(q) ||
        order.requesterName.toLowerCase().includes(q) ||
        order.packageDescription.toLowerCase().includes(q) ||
        order.pickupAddress.toLowerCase().includes(q) ||
        order.dropoffAddress.toLowerCase().includes(q) ||
        (order.assignedRiderName?.toLowerCase().includes(q) ?? false)
      );
    });
  }, [orders, searchTerm, statusFilter]);

  const selectedOrder =
    filteredOrders.find((o) => o.id === selectedOrderId) ??
    orders.find((o) => o.id === selectedOrderId) ??
    filteredOrders[0] ??
    null;

  return (
    <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
      {/* Encabezado operativo + selector de rol */}
      <div className="flex flex-col gap-4 border-b border-[#16233B] pb-6 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="text-xs font-medium text-[#38BDF8]">
            Centro operativo · Villa Cabello, Posadas
          </p>
          <h1 className="mt-1 text-2xl font-bold text-white sm:text-3xl">
            Gestión de envíos en curso
          </h1>
        </div>

        {/* Selector de perspectiva de rol (solo desarrollo local; en Supabase manda Auth + RLS) */}
        {isSupabaseMode ? (
          <div className="rounded-lg border border-[#16233B] bg-[#080F1D] px-3.5 py-2 text-xs text-slate-300">
            Rol autenticado:{' '}
            <strong className="font-semibold text-[#38BDF8]">{ROLE_LABELS[activeRole]}</strong>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div
              role="group"
              aria-label="Cambiar vista por rol"
              className="grid grid-cols-2 gap-1 rounded-lg border border-[#16233B] bg-[#080F1D] p-1 sm:inline-flex sm:flex-wrap"
            >
              {(['admin', 'comercio', 'emprendedor', 'repartidor'] as UserRole[]).map((role) => (
                <button
                  key={role}
                  type="button"
                  onClick={() => onChangeRole(role)}
                  className={`cursor-pointer whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    activeRole === role
                      ? 'bg-[#0EA5E9] text-[#04101F] font-semibold'
                      : 'text-slate-300 hover:bg-[#0F1D36] hover:text-white'
                  }`}
                >
                  {ROLE_LABELS[role]}
                </button>
              ))}
            </div>

            {activeRole !== 'admin' && (
              <div className="flex items-center gap-2">
                <label htmlFor="active-profile-select" className="sr-only">
                  Perfil activo para {ROLE_LABELS[activeRole]}
                </label>
                <select
                  id="active-profile-select"
                  value={activeProfile?.id ?? ''}
                  onChange={(e) => onChangeRole(activeRole, e.target.value)}
                  className="rounded-lg border border-[#1E3356] bg-[#080F1D] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none"
                >
                  {profilesForRole.length === 0 ? (
                    <option value="">Sin perfiles de {ROLE_LABELS[activeRole]}</option>
                  ) : (
                    profilesForRole.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Módulo de clima (OpenWeather observado + pronóstico + sugerencia operativa separada + criterio manual) */}
      <WeatherPanel
        liveWeather={liveWeather}
        liveWeatherLoading={liveWeatherLoading}
        liveWeatherError={liveWeatherError}
        manualWeatherReport={weatherReport}
        activeRole={activeRole}
        onRefreshLiveWeather={onRefreshLiveWeather}
        onUpdateManualWeather={onUpdateWeather}
      />

      {/* Resumen operativo diario + sincronización en vivo */}
      <section
        aria-label="Resumen operativo y sincronización"
        className="flex flex-col gap-3 rounded-xl border border-[#16233B] bg-[#080F1D] p-4 lg:flex-row lg:items-center lg:justify-between"
      >
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
          <button
            type="button"
            onClick={() => setStatusFilter('pendientes')}
            className="cursor-pointer rounded-lg border border-[#16233B] bg-[#050A14] px-3 py-2 text-left hover:border-[#243B61]"
          >
            <span className="block text-[11px] text-slate-400">Pendientes</span>
            <span className="font-mono text-lg font-bold text-white tabular-nums">
              {dailySummary.pending}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('en_curso')}
            className="cursor-pointer rounded-lg border border-[#16233B] bg-[#050A14] px-3 py-2 text-left hover:border-[#243B61]"
          >
            <span className="block text-[11px] text-slate-400">En curso</span>
            <span className="font-mono text-lg font-bold text-[#38BDF8] tabular-nums">
              {dailySummary.inProgress}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('entregados')}
            className="cursor-pointer rounded-lg border border-[#16233B] bg-[#050A14] px-3 py-2 text-left hover:border-[#243B61]"
          >
            <span className="block text-[11px] text-slate-400">Entregados</span>
            <span className="font-mono text-lg font-bold text-emerald-400 tabular-nums">
              {dailySummary.delivered}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('incidentes')}
            className="cursor-pointer rounded-lg border border-[#16233B] bg-[#050A14] px-3 py-2 text-left hover:border-[#243B61]"
          >
            <span className="block text-[11px] text-slate-400">Demoras / bajas</span>
            <span className="font-mono text-lg font-bold text-amber-300 tabular-nums">
              {dailySummary.incidents}
            </span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-400 lg:justify-end">
          <div>
            <p className="text-slate-200">
              {isSupabaseMode
                ? realtimeStatus === 'connected'
                  ? 'Canal Realtime conectado'
                  : realtimeStatus === 'connecting'
                    ? 'Conectando canal Realtime...'
                    : 'Sincronización por recarga'
                : 'Modo local (sincronización manual)'}
            </p>
            <p className="font-mono text-[11px] tabular-nums">
              {lastSyncedAt
                ? `Última actualización: ${formatLocalDateTime(lastSyncedAt)}`
                : 'Sin sincronizar todavía'}
            </p>
          </div>
          <button
            type="button"
            disabled={loading}
            onClick={onRefreshNow}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#1E3356] bg-[#0B1528] px-3 py-2 text-xs font-medium text-slate-100 hover:bg-[#10203B] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Actualizar ahora</span>
          </button>
        </div>
      </section>

      {/* Control explícito de geolocalización cuando opera un repartidor */}
      {activeRole === 'repartidor' && activeProfile && (
        <RiderTrackingControls
          riderProfile={activeProfile}
          orders={orders}
          myLocation={myRiderLocation}
          onUpdateMyLocation={onUpdateMyLocation}
        />
      )}

      {/* Estado de error de red explícito (nunca lista vacía silenciosa) */}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-red-500/40 bg-red-950/30 p-4 text-sm text-red-200"
        >
          <span>No se pudieron cargar los datos del servidor: {error}</span>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-red-400/40 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-900/40"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Reintentar</span>
          </button>
        </div>
      )}

      {/* Filtros y búsqueda */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <label htmlFor="orders-search" className="sr-only">
            Buscar envío por código, comercio o dirección
          </label>
          <input
            id="orders-search"
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Buscar por código, comercio, dirección o repartidor..."
            className="w-full rounded-lg border border-[#1E3356] bg-[#080F1D] py-2 pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
          />
        </div>

        <div
          role="group"
          aria-label="Filtrar envíos por estado"
          className="flex items-center gap-1 overflow-x-auto rounded-lg border border-[#16233B] bg-[#080F1D] p-1"
        >
          {(
            [
              { id: 'todos', label: 'Todos' },
              { id: 'pendientes', label: 'Pendientes' },
              { id: 'en_curso', label: 'En curso' },
              { id: 'entregados', label: 'Entregados' },
              { id: 'incidentes', label: 'Incidentes' },
            ] as { id: StatusFilter; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`cursor-pointer whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                statusFilter === tab.id
                  ? 'bg-[#102444] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Grilla principal: Lista de pedidos + Detalle auditable */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-7">
          {loading ? (
            <div className="space-y-3" aria-busy="true" aria-label="Cargando envíos">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-24 animate-pulse rounded-xl border border-[#16233B] bg-[#080F1D]"
                />
              ))}
            </div>
          ) : activeRole !== 'admin' && !activeProfile ? (
            <div className="rounded-xl border border-[#16233B] bg-[#080F1D] p-8 text-center">
              <p className="text-base font-semibold text-white">
                No hay perfiles activos de tipo {ROLE_LABELS[activeRole]}
              </p>
              <p className="mt-2 text-sm text-slate-400">
                Registrá un perfil con este rol en Perfiles para operar con sus permisos reales.
              </p>
              <button
                type="button"
                onClick={onGoToProfiles}
                className="mt-5 cursor-pointer rounded-lg bg-[#0EA5E9] px-4 py-2 text-sm font-semibold text-[#04101F] hover:bg-[#38BDF8]"
              >
                Ir a Perfiles
              </button>
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="rounded-xl border border-[#16233B] bg-[#080F1D] p-8 text-center">
              <p className="text-base font-semibold text-white">
                {orders.length === 0
                  ? 'Todavía no hay envíos registrados'
                  : 'Ningún envío coincide con el filtro actual'}
              </p>
              <p className="mt-2 mx-auto max-w-md text-sm text-slate-400">
                {orders.length === 0
                  ? 'Esta vista muestra únicamente envíos guardados en el servidor. Podés crear el primer envío real o cargar el escenario de prueba etiquetado de Villa Cabello.'
                  : 'Probá limpiar la búsqueda o seleccionar otro estado.'}
              </p>
              {orders.length === 0 && (
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={onOpenCreateOrder}
                    className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-[#0EA5E9] px-4 py-2 text-sm font-semibold text-[#04101F] hover:bg-[#38BDF8]"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Crear primer envío</span>
                  </button>
                  {!isSupabaseMode && (
                    <button
                      type="button"
                      onClick={onSeedSandbox}
                      className="cursor-pointer rounded-lg border border-[#243B61] bg-[#0B1528] px-4 py-2 text-sm font-medium text-slate-200 hover:bg-[#10203B]"
                    >
                      Cargar datos de prueba (Villa Cabello)
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-3" data-testid="orders-list">
              {filteredOrders.map((order) => {
                const isSelected = selectedOrder?.id === order.id;
                return (
                  <button
                    key={order.id}
                    type="button"
                    onClick={() => setSelectedOrderId(order.id)}
                    className={`w-full cursor-pointer rounded-xl border p-4 text-left transition-colors ${
                      isSelected
                        ? 'border-[#38BDF8] bg-[#0D1A32]'
                        : 'border-[#16233B] bg-[#080F1D] hover:border-[#243B61] hover:bg-[#0B1426]'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs text-slate-400">
                        <span className="font-mono font-semibold text-[#38BDF8] tabular-nums">
                          {order.code}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{order.requesterName}</span>
                        {order.urgency === 'urgente' && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-amber-300">Urgente</span>
                          </>
                        )}
                        {order.isSandboxTest && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-300">Prueba</span>
                          </>
                        )}
                      </div>
                      <span className="text-xs font-medium text-slate-200">
                        {STATUS_LABELS[order.status]}
                      </span>
                    </div>

                    <p className="mt-2 text-sm font-semibold text-white">
                      {order.packageDescription}
                    </p>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                      <span className="truncate">
                        {order.pickupAddress} → {order.dropoffAddress}
                      </span>
                      <span className="font-mono shrink-0 tabular-nums">
                        {order.assignedRiderName ?? 'Sin repartidor'} ·{' '}
                        {formatLocalDateTime(order.updatedAt)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-5">
          <OrderDetailPanel
            order={selectedOrder}
            activeRole={activeRole}
            activeProfile={activeProfile}
            profiles={profiles}
            riderPublicProfiles={riderPublicProfiles}
            locations={locations}
            onAssign={onAssignOrder}
            onTransition={onTransitionOrder}
          />
        </div>
      </div>

      {/* Mapa operativo (Leaflet + MapTiler comercial al configurar VITE_MAPTILER_API_KEY) */}
      <MapModuleCard locations={locations} activeRole={activeRole} />
    </div>
  );
}
