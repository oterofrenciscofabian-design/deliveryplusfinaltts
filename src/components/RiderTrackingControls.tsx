import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, LocateFixed, LocateOff, Navigation, Radio } from 'lucide-react';
import { formatLocalDateTime, type DeliveryOrder, type PilotProfile } from '../domain/dispatch';
import {
  ACTIVE_TRACKING_ORDER_STATUSES,
  type RiderLocationView,
} from '../domain/pilotPolicy';

interface RiderTrackingControlsProps {
  riderProfile: PilotProfile;
  orders: DeliveryOrder[];
  myLocation: RiderLocationView | null;
  onUpdateMyLocation: (payload: {
    lat: number;
    lng: number;
    accuracyMeters: number | null;
    trackingActive: boolean;
    permissionState: 'granted' | 'denied' | 'unavailable';
    activeOrderId: string | null;
  }) => Promise<void>;
}

const MIN_TRANSMIT_INTERVAL_MS = 8000;

export function RiderTrackingControls({
  riderProfile,
  orders,
  myLocation,
  onUpdateMyLocation,
}: RiderTrackingControlsProps) {
  const activeOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.assignedRiderId === riderProfile.id &&
          (ACTIVE_TRACKING_ORDER_STATUSES as readonly string[]).includes(o.status)
      ),
    [orders, riderProfile.id]
  );

  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [tracking, setTracking] = useState<boolean>(false);
  const [backgroundNotice, setBackgroundNotice] = useState<boolean>(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [busy, setBusy] = useState<boolean>(false);

  const watchIdRef = useRef<number | null>(null);
  const lastSentAtRef = useRef<number>(0);
  const trackingRef = useRef<boolean>(false);
  trackingRef.current = tracking;

  const effectiveOrderId =
    selectedOrderId && activeOrders.some((o) => o.id === selectedOrderId)
      ? selectedOrderId
      : activeOrders[0]?.id ?? '';

  const effectiveOrderIdRef = useRef<string>(effectiveOrderId);
  effectiveOrderIdRef.current = effectiveOrderId;

  const clearGeoWatch = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
  }, []);

  const stopTracking = useCallback(
    async (reasonPermission: 'granted' | 'denied' | 'unavailable' = 'granted') => {
      clearGeoWatch();
      setTracking(false);
      setBackgroundNotice(false);
      try {
        await onUpdateMyLocation({
          lat: myLocation?.lat ?? 0,
          lng: myLocation?.lng ?? 0,
          accuracyMeters: myLocation?.accuracyMeters ?? null,
          trackingActive: false,
          permissionState: reasonPermission,
          activeOrderId: null,
        });
      } catch {
        // Silenciamos error secundario al apagar si se cerró sesión o no hay red
      }
    },
    [clearGeoWatch, myLocation?.accuracyMeters, myLocation?.lat, myLocation?.lng, onUpdateMyLocation]
  );

  // Aviso honesto cuando la pestaña queda en segundo plano en móvil/escritorio
  useEffect(() => {
    const handleVisibility = () => {
      if (trackingRef.current && document.visibilityState === 'hidden') {
        setBackgroundNotice(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Cortar seguimiento si el envío elegido dejó de estar activo mientras estaba compartiendo para ese envío
  useEffect(() => {
    if (
      tracking &&
      myLocation?.activeOrderId &&
      !activeOrders.some((o) => o.id === myLocation.activeOrderId)
    ) {
      void stopTracking('granted');
    }
  }, [tracking, myLocation?.activeOrderId, activeOrders, stopTracking]);

  // Limpiar watchPosition al desmontar
  useEffect(() => {
    return () => {
      clearGeoWatch();
    };
  }, [clearGeoWatch]);

  async function handleStartTracking() {
    setStatusError(null);

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatusError('Este dispositivo o navegador no soporta geolocalización.');
      await onUpdateMyLocation({
        lat: 0,
        lng: 0,
        accuracyMeters: null,
        trackingActive: false,
        permissionState: 'unavailable',
        activeOrderId: null,
      }).catch(() => {});
      return;
    }

    setBusy(true);
    lastSentAtRef.current = 0;

    try {
      clearGeoWatch();
      setTracking(true);

      watchIdRef.current = navigator.geolocation.watchPosition(
        async (position) => {
          const now = Date.now();
          if (now - lastSentAtRef.current < MIN_TRANSMIT_INTERVAL_MS) {
            return;
          }
          lastSentAtRef.current = now;
          setBusy(false);

          try {
            await onUpdateMyLocation({
              lat: position.coords.latitude,
              lng: position.coords.longitude,
              accuracyMeters: Number.isFinite(position.coords.accuracy)
                ? Math.round(position.coords.accuracy)
                : null,
              trackingActive: true,
              permissionState: 'granted',
              activeOrderId: effectiveOrderIdRef.current || null,
            });
            setStatusError(null);
          } catch (err) {
            setStatusError(
              err instanceof Error ? err.message : 'No se pudo enviar la posición al servidor.'
            );
          }
        },
        async (geoError) => {
          setBusy(false);
          clearGeoWatch();
          setTracking(false);

          if (geoError.code === geoError.PERMISSION_DENIED) {
            setStatusError(
              'Permiso de ubicación denegado o revocado. Habilitalo en el navegador si querés compartir tu recorrido.'
            );
            await onUpdateMyLocation({
              lat: 0,
              lng: 0,
              accuracyMeters: null,
              trackingActive: false,
              permissionState: 'denied',
              activeOrderId: null,
            }).catch(() => {});
          } else {
            setStatusError(
              'No se pudo obtener señal GPS en este momento (ubicación no disponible o tiempo agotado).'
            );
            await onUpdateMyLocation({
              lat: 0,
              lng: 0,
              accuracyMeters: null,
              trackingActive: false,
              permissionState: 'unavailable',
              activeOrderId: null,
            }).catch(() => {});
          }
        },
        {
          enableHighAccuracy: true,
          maximumAge: 10000,
          timeout: 15000,
        }
      );
    } catch {
      setBusy(false);
      setTracking(false);
      setStatusError('No fue posible iniciar el seguimiento GPS.');
    }
  }

  return (
    <section
      aria-label="Control de ubicación del repartidor"
      className="rounded-xl border border-[#1E3356] bg-[#080F1D] p-4 sm:p-5"
    >
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs font-medium text-[#38BDF8]">
            <Navigation className="h-4 w-4" aria-hidden="true" />
            <span>Ubicación en tiempo real del repartidor ({riderProfile.name})</span>
          </div>
          <p className="max-w-2xl text-xs leading-relaxed text-slate-300">
            Tu ubicación solo se registra mientras activás este botón y únicamente la ven Operación
            y el comercio/emprendedor del envío en curso seleccionado. Se detiene al entregar o
            cancelar el pedido.
          </p>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <label htmlFor="tracking-order-select" className="sr-only">
            Envío asociado al seguimiento
          </label>
          <select
            id="tracking-order-select"
            value={effectiveOrderId}
            disabled={tracking}
            onChange={(e) => setSelectedOrderId(e.target.value)}
            className="rounded-lg border border-[#1E3356] bg-[#050A14] px-3 py-2 text-xs text-white focus:border-[#38BDF8] focus:outline-none disabled:opacity-60"
          >
            {activeOrders.length === 0 ? (
              <option value="">Disponible sin envío asignado (solo Operación)</option>
            ) : (
              <>
                {activeOrders.map((order) => (
                  <option key={order.id} value={order.id}>
                    {order.code} · {order.dropoffAddress}
                  </option>
                ))}
                <option value="">Solo disponibilidad (solo Operación)</option>
              </>
            )}
          </select>

          {!tracking ? (
            <button
              type="button"
              disabled={busy}
              onClick={handleStartTracking}
              className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg bg-[#0EA5E9] px-4 py-2 text-xs font-semibold text-[#04101F] hover:bg-[#38BDF8] disabled:opacity-50"
            >
              <LocateFixed className="h-4 w-4" aria-hidden="true" />
              <span>{busy ? 'Solicitando permiso...' : 'Compartir ubicación en vivo'}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void stopTracking('granted')}
              className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-amber-500/50 bg-amber-950/40 px-4 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-950/70"
            >
              <LocateOff className="h-4 w-4" aria-hidden="true" />
              <span>Detener seguimiento</span>
            </button>
          )}
        </div>
      </div>

      {/* Estado actual y advertencias reales */}
      <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-[#16233B] pt-3 text-xs text-slate-400">
        {myLocation ? (
          <>
            <span className="inline-flex items-center gap-1.5 text-slate-200">
              <Radio
                className={`h-3.5 w-3.5 ${
                  myLocation.freshness.state === 'live'
                    ? 'text-[#38BDF8]'
                    : myLocation.freshness.state === 'stale'
                      ? 'text-amber-400'
                      : 'text-slate-400'
                }`}
                aria-hidden="true"
              />
              <span>{myLocation.freshness.label}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              Última lectura: {formatLocalDateTime(myLocation.recordedAt)}
            </span>
            {typeof myLocation.accuracyMeters === 'number' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Precisión ±{myLocation.accuracyMeters} m
                </span>
              </>
            )}
          </>
        ) : (
          <span>Sin lecturas enviadas todavía en esta sesión.</span>
        )}
      </div>

      {backgroundNotice && (
        <div
          role="status"
          className="mt-3 flex items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-xs text-amber-200"
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            La app pasó a segundo plano. En celulares Android/iOS el navegador puede pausar el GPS al
            bloquear la pantalla; si la señal figura vencida, abrí la pestaña para retomar lectura.
          </span>
        </div>
      )}

      {statusError && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-red-500/40 bg-red-950/40 px-3 py-2 text-xs text-red-200"
        >
          {statusError}
        </div>
      )}
    </section>
  );
}
