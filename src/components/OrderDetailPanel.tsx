import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  MapPin,
  Package,
  Radio,
  Truck,
  UserCheck,
  XCircle,
} from 'lucide-react';
import {
  STATUS_LABELS,
  WEATHER_LABELS,
  ROLE_LABELS,
  VEHICLE_LABELS,
  canRoleTransitionOrder,
  formatLocalDateTime,
  recommendBestRider,
  type DeliveryOrder,
  type OrderStatus,
  type PilotProfile,
  type UserRole,
} from '../domain/dispatch';
import type { RiderLocationView, RiderPublicProfileView } from '../domain/pilotPolicy';

interface OrderDetailPanelProps {
  order: DeliveryOrder | null;
  activeRole: UserRole;
  activeProfile: PilotProfile | null;
  profiles: PilotProfile[];
  riderPublicProfiles: RiderPublicProfileView[];
  locations: RiderLocationView[];
  onAssign: (orderId: string, riderId: string) => Promise<void>;
  onTransition: (
    orderId: string,
    toStatus: OrderStatus,
    note?: string,
    delayMinutes?: number
  ) => Promise<void>;
}

export function OrderDetailPanel({
  order,
  activeRole,
  activeProfile,
  profiles,
  riderPublicProfiles,
  locations,
  onAssign,
  onTransition,
}: OrderDetailPanelProps) {
  const [selectedRiderId, setSelectedRiderId] = useState('');
  const [reasonNote, setReasonNote] = useState('');
  const [delayMinutes, setDelayMinutes] = useState('15');
  const [pendingAction, setPendingAction] = useState<'cancelado' | 'con_reclamo' | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  if (!order) {
    return (
      <div className="flex h-full min-h-[360px] flex-col items-center justify-center rounded-xl border border-[#16233B] bg-[#080F1D] p-8 text-center">
        <Package className="h-9 w-9 text-slate-500" aria-hidden="true" />
        <p className="mt-3 text-base font-semibold text-white">Seleccioná un envío</p>
        <p className="mt-1 max-w-xs text-sm text-slate-400">
          Acá vas a ver el recorrido completo, las acciones permitidas para tu rol y el historial
          auditable de eventos.
        </p>
      </div>
    );
  }

  const riders = profiles.filter((p) => p.role === 'repartidor' && p.active);
  const suggestion =
    activeRole === 'admin' && order.status === 'pendiente'
      ? recommendBestRider(profiles, order.urgency, order.weatherCondition)
      : null;

  const effectiveRiderId =
    selectedRiderId && riders.some((r) => r.id === selectedRiderId)
      ? selectedRiderId
      : suggestion?.rider.id ?? riders.find((r) => r.availability === 'disponible')?.id ?? riders[0]?.id ?? '';

  const nextOperationalSteps: { status: OrderStatus; label: string }[] = [
    { status: 'en_camino_retiro', label: 'Salir a retirar' },
    { status: 'retirado', label: 'Marcar retirado' },
    { status: 'en_camino_entrega', label: 'En camino a entregar' },
    { status: 'entregado', label: 'Confirmar entrega' },
  ];

  const actorProfileId = activeProfile?.id;

  async function runAssign() {
    if (!order || !effectiveRiderId) return;
    setActionError(null);
    setBusy(true);
    try {
      await onAssign(order.id, effectiveRiderId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Error al asignar repartidor.');
    } finally {
      setBusy(false);
    }
  }

  async function runTransition(toStatus: OrderStatus, note?: string, delay?: number) {
    if (!order) return;
    setActionError(null);
    setBusy(true);
    try {
      await onTransition(order.id, toStatus, note, delay);
      setPendingAction(null);
      setReasonNote('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'No se pudo actualizar el estado.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside
      aria-label={`Detalle del envío ${order.code}`}
      className="rounded-xl border border-[#16233B] bg-[#080F1D] p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#16233B] pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <span className="font-mono font-semibold text-[#38BDF8] tabular-nums">
              {order.code}
            </span>
            <span aria-hidden="true">·</span>
            <span>{order.urgency === 'urgente' ? 'Urgente' : 'Prioridad normal'}</span>
            <span aria-hidden="true">·</span>
            <span>{WEATHER_LABELS[order.weatherCondition]}</span>
            {order.isSandboxTest && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-300">Registro de prueba</span>
              </>
            )}
          </div>
          <h3 className="mt-1.5 text-lg font-bold text-white">{order.packageDescription}</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Solicitó: {order.requesterName} ({ROLE_LABELS[order.requesterRole]})
          </p>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-md border border-[#1E3356] bg-[#0C182E] px-2.5 py-1 text-xs font-medium text-slate-100">
          {order.status === 'entregado' ? (
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          ) : order.status === 'con_reclamo' ? (
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
          ) : order.status === 'cancelado' ? (
            <XCircle className="h-3.5 w-3.5 text-red-400" aria-hidden="true" />
          ) : (
            <Clock className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
          )}
          <span>{STATUS_LABELS[order.status]}</span>
        </span>
      </div>

      {/* Direcciones e indicaciones */}
      <dl className="mt-4 space-y-3 border-b border-[#16233B] pb-4 text-sm">
        <div className="flex items-start gap-2.5">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" aria-hidden="true" />
          <div>
            <dt className="text-xs text-slate-400">Retiro</dt>
            <dd className="text-slate-100">{order.pickupAddress}</dd>
          </div>
        </div>
        <div className="flex items-start gap-2.5">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
          <div>
            <dt className="text-xs text-slate-400">Entrega</dt>
            <dd className="text-slate-100">{order.dropoffAddress}</dd>
          </div>
        </div>
        {order.notes && (
          <div className="rounded-lg bg-[#050A14] px-3 py-2 text-xs text-slate-300">
            Indicación: {order.notes}
          </div>
        )}
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <Truck className="h-4 w-4 text-slate-400" aria-hidden="true" />
          <span>
            Repartidor:{' '}
            <strong className="font-medium text-slate-100">
              {order.assignedRiderName ?? 'Sin asignar'}
            </strong>
          </span>
        </div>

        {order.assignedRiderId && (
          <div className="flex items-start gap-2 text-xs text-slate-400">
            {(() => {
              const loc = locations.find((l) => l.riderProfileId === order.assignedRiderId);
              if (!loc) {
                return (
                  <>
                    <Radio className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
                    <span>Ubicación en vivo no compartida o envío sin seguimiento activo.</span>
                  </>
                );
              }
              return (
                <>
                  <Radio
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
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
                  <span className="text-slate-200">
                    {loc.freshness.label} · {formatLocalDateTime(loc.recordedAt)}
                    {typeof loc.accuracyMeters === 'number' ? ` (±${loc.accuracyMeters} m)` : ''}
                  </span>
                </>
              );
            })()}
          </div>
        )}

        {order.assignedRiderId && (
          <div className="border-t border-[#132038] pt-3" data-testid="assigned-rider-public-card">
            {(() => {
              const scopedCard = riderPublicProfiles.find(
                (rp) => rp.profileId === order.assignedRiderId && rp.publicConsent
              );
              if (!scopedCard) {
                return (
                  <p className="text-xs text-slate-400">
                    Ficha pública del repartidor no visible (sin consentimiento público activo).
                  </p>
                );
              }
              return (
                <div className="flex items-center gap-3">
                  {scopedCard.photoUrl ? (
                    <img
                      src={scopedCard.photoUrl}
                      alt={`Foto pública de ${scopedCard.displayName}`}
                      referrerPolicy="no-referrer"
                      className="h-9 w-9 rounded-lg border border-[#1E3356] object-cover"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#1E3356] bg-[#0B1528] text-xs font-semibold text-[#38BDF8]">
                      {scopedCard.displayName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 text-xs">
                    <p className="font-medium text-white">
                      Ficha autorizada: {scopedCard.displayName}
                    </p>
                    <p className="text-slate-400">
                      {scopedCard.vehicle ? VEHICLE_LABELS[scopedCard.vehicle] : 'Vehículo sin definir'}{' '}
                      · {scopedCard.rainGearReady ? 'Con equipo de lluvia' : 'Sin equipo de lluvia'} ·{' '}
                      {scopedCard.statsNotice}
                    </p>
                  </div>
                </div>
              );
            })()}
          </div>
        )}
      </dl>

      {actionError && (
        <div
          role="alert"
          className="mt-4 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2.5 text-xs text-red-200"
        >
          {actionError}
        </div>
      )}

      {/* Asignación de repartidor (solo rol Operación) */}
      {activeRole === 'admin' &&
        ['pendiente', 'asignado', 'con_reclamo'].includes(order.status) && (
          <div className="mt-4 space-y-2.5 border-b border-[#16233B] pb-4">
            <label htmlFor="assign-rider-select" className="block text-xs font-medium text-slate-300">
              {order.assignedRiderId ? 'Reasignar repartidor' : 'Asignar repartidor'}
            </label>
            {riders.length === 0 ? (
              <p className="text-xs text-slate-400">
                No hay repartidores activos registrados todavía en Perfiles.
              </p>
            ) : (
              <>
                {suggestion && (
                  <p className="text-xs text-[#38BDF8]">
                    Sugerencia: {suggestion.rider.name} — {suggestion.reason}
                  </p>
                )}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <select
                    id="assign-rider-select"
                    value={effectiveRiderId}
                    onChange={(e) => setSelectedRiderId(e.target.value)}
                    className="flex-1 rounded-lg border border-[#1E3356] bg-[#050A14] px-3 py-2 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
                  >
                    {riders.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name} · {r.vehicle ?? 'moto'} ({r.availability ?? 'disponible'})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={busy || !effectiveRiderId}
                    onClick={runAssign}
                    className="inline-flex cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0EA5E9] px-4 py-2 text-sm font-semibold text-[#04101F] hover:bg-[#38BDF8] disabled:opacity-50"
                  >
                    <UserCheck className="h-4 w-4" aria-hidden="true" />
                    <span>{order.assignedRiderId ? 'Reasignar' : 'Asignar'}</span>
                  </button>
                </div>
              </>
            )}
          </div>
        )}

      {/* Transiciones operativas permitidas para el rol activo */}
      <div className="mt-4 space-y-3 border-b border-[#16233B] pb-4">
        <p className="text-xs font-medium text-slate-400">
          Acciones disponibles para {ROLE_LABELS[activeRole]}
        </p>

        <div className="flex flex-wrap gap-2">
          {nextOperationalSteps.map((step) => {
            const check = canRoleTransitionOrder({
              actorRole: activeRole,
              actorProfileId,
              order,
              toStatus: step.status,
            });
            if (!check.allowed) return null;
            return (
              <button
                key={step.status}
                type="button"
                disabled={busy}
                onClick={() => runTransition(step.status)}
                className="cursor-pointer rounded-lg bg-[#0EA5E9] px-3.5 py-2 text-xs font-semibold text-[#04101F] transition-colors hover:bg-[#38BDF8] disabled:opacity-50"
              >
                {step.label}
              </button>
            );
          })}

          {canRoleTransitionOrder({
            actorRole: activeRole,
            actorProfileId,
            order,
            toStatus: 'con_reclamo',
            note: 'motivo de prueba',
          }).allowed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setPendingAction('con_reclamo')}
              className="cursor-pointer rounded-lg border border-amber-500/40 bg-amber-950/30 px-3.5 py-2 text-xs font-medium text-amber-200 hover:bg-amber-950/60"
            >
              Reportar demora o reclamo
            </button>
          )}

          {canRoleTransitionOrder({
            actorRole: activeRole,
            actorProfileId,
            order,
            toStatus: 'cancelado',
            note: 'motivo de prueba',
          }).allowed && (
            <button
              type="button"
              disabled={busy}
              onClick={() => setPendingAction('cancelado')}
              className="cursor-pointer rounded-lg border border-red-500/40 bg-red-950/30 px-3.5 py-2 text-xs font-medium text-red-200 hover:bg-red-950/60"
            >
              Cancelar envío
            </button>
          )}
        </div>

        {pendingAction && (
          <div className="space-y-3 rounded-lg border border-[#1E3356] bg-[#050A14] p-3.5">
            <label htmlFor="transition-reason" className="block text-xs font-medium text-slate-200">
              {pendingAction === 'cancelado'
                ? 'Motivo de cancelación (obligatorio)'
                : 'Detalle de demora o reclamo (obligatorio)'}
            </label>
            <input
              id="transition-reason"
              type="text"
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              placeholder="Ej: Lluvia fuerte, demora estimada 15 min / dirección cerrada"
              className="w-full rounded-lg border border-[#1E3356] bg-[#080F1D] px-3 py-2 text-sm text-white placeholder:text-slate-500 focus:border-[#38BDF8] focus:outline-none"
            />
            {pendingAction === 'con_reclamo' && (
              <div>
                <label htmlFor="delay-minutes" className="block text-xs text-slate-400">
                  Demora estimada (minutos, opcional)
                </label>
                <input
                  id="delay-minutes"
                  type="number"
                  min={0}
                  max={180}
                  value={delayMinutes}
                  onChange={(e) => setDelayMinutes(e.target.value)}
                  className="mt-1 w-28 rounded-lg border border-[#1E3356] bg-[#080F1D] px-3 py-1.5 font-mono text-sm text-white tabular-nums"
                />
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  runTransition(
                    pendingAction,
                    reasonNote,
                    pendingAction === 'con_reclamo' ? Number(delayMinutes) || 0 : undefined
                  )
                }
                className="cursor-pointer rounded-lg bg-[#0EA5E9] px-3.5 py-1.5 text-xs font-semibold text-[#04101F] hover:bg-[#38BDF8]"
              >
                Confirmar registro
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingAction(null);
                  setReasonNote('');
                }}
                className="cursor-pointer rounded-lg border border-[#243B61] px-3 py-1.5 text-xs text-slate-300 hover:bg-[#0F1D36]"
              >
                Volver
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Historial auditable */}
      <div className="mt-4">
        <h4 className="text-xs font-semibold tracking-wide text-slate-300">
          Historial de eventos ({order.events.length})
        </h4>
        <ol className="mt-3 divide-y divide-[#132038] border-t border-[#132038]">
          {order.events.map((ev) => (
            <li key={ev.id} className="py-2.5 text-xs">
              <div className="flex items-center justify-between gap-2 text-slate-400">
                <span className="font-medium text-slate-200">
                  {ev.actorName} ({ROLE_LABELS[ev.actorRole]})
                </span>
                <span className="font-mono tabular-nums">
                  {formatLocalDateTime(ev.timestamp)}
                </span>
              </div>
              <p className="mt-1 text-slate-300">{ev.note}</p>
            </li>
          ))}
        </ol>
      </div>
    </aside>
  );
}
