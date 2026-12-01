import type { DeliveryOrder, PilotProfile, UserRole, VehicleType } from './dispatch';

export type PersistenceMode = 'supabase' | 'local_dev' | 'misconfigured_production';

export interface PersistenceResolution {
  mode: PersistenceMode;
  error?: string;
}

export function resolvePersistenceMode(params: {
  isProduction: boolean;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
}): PersistenceResolution {
  const url = params.supabaseUrl?.trim() ?? '';
  const key = params.supabaseAnonKey?.trim() ?? '';
  const hasSupabase = url.length > 0 && key.length > 0;

  if (hasSupabase) {
    return { mode: 'supabase' };
  }

  if (params.isProduction) {
    return {
      mode: 'misconfigured_production',
      error:
        'Configuración de Supabase faltante en producción (SUPABASE_URL / SUPABASE_ANON_KEY). No se permite almacenamiento local en producción.',
    };
  }

  return { mode: 'local_dev' };
}

export const MIN_DELIVERIES_FOR_PUBLIC_STATS = 5;

export interface RiderPublicProfileRecord {
  profileId: string;
  displayName: string;
  photoUrl: string | null;
  publicConsent: boolean;
  consentUpdatedAt: string | null;
  updatedAt: string;
}

export interface RiderPublicProfileView {
  profileId: string;
  displayName: string;
  photoUrl: string | null;
  vehicle: VehicleType | null;
  rainGearReady: boolean;
  publicConsent: boolean;
  consentUpdatedAt: string | null;
  completedDeliveriesCount: number | null;
  statsNotice: string;
}

export interface RiderPublicProfileInput {
  displayName?: string;
  photoUrl?: string | null;
  publicConsent?: unknown;
}

export function validateRiderPublicProfileInput(input: RiderPublicProfileInput): {
  valid: boolean;
  errors: string[];
  normalized?: {
    displayName: string;
    photoUrl: string | null;
    publicConsent: boolean;
  };
} {
  const errors: string[] = [];
  const displayName = typeof input.displayName === 'string' ? input.displayName.trim() : '';
  if (displayName.length < 2 || displayName.length > 60) {
    errors.push('El nombre visible público debe tener entre 2 y 60 caracteres.');
  }

  if (typeof input.publicConsent !== 'boolean') {
    errors.push('Indicá explícitamente si autorizás o revocás el consentimiento público.');
  }

  let normalizedPhoto: string | null = null;
  if (input.photoUrl !== undefined && input.photoUrl !== null) {
    if (typeof input.photoUrl !== 'string') {
      errors.push('La URL de foto opcional debe ser texto.');
    } else {
      const trimmed = input.photoUrl.trim();
      if (trimmed.length > 0) {
        if (!trimmed.startsWith('https://')) {
          errors.push('La foto opcional solo admite URLs seguras con prefijo https://.');
        } else {
          try {
            const parsed = new URL(trimmed);
            if (parsed.protocol !== 'https:') {
              errors.push('La foto opcional debe usar protocolo https://.');
            } else {
              normalizedPhoto = parsed.toString();
            }
          } catch {
            errors.push('La URL de foto opcional no tiene un formato válido.');
          }
        }
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    normalized: {
      displayName,
      photoUrl: normalizedPhoto,
      publicConsent: Boolean(input.publicConsent),
    },
  };
}

export function canEditRiderPublicProfile(params: {
  actorRole: UserRole;
  actorProfileId?: string;
  targetProfile: Pick<PilotProfile, 'id' | 'role'>;
}): { allowed: boolean; reason?: string } {
  const { actorRole, actorProfileId, targetProfile } = params;

  if (targetProfile.role !== 'repartidor') {
    return {
      allowed: false,
      reason: 'Solo los perfiles con rol repartidor pueden configurar ficha pública.',
    };
  }

  if (actorRole === 'admin') {
    return { allowed: true };
  }

  if (actorRole === 'repartidor' && actorProfileId && actorProfileId === targetProfile.id) {
    return { allowed: true };
  }

  return {
    allowed: false,
    reason: 'Solo el repartidor titular u Operación pueden editar este consentimiento.',
  };
}

export const SCOPED_ORDER_STATUSES_FOR_PUBLIC_RIDER = [
  'asignado',
  'en_camino_retiro',
  'retirado',
  'en_camino_entrega',
  'entregado',
] as const;

export function canViewRiderPublicProfile(params: {
  actorRole: UserRole;
  actorProfileId?: string;
  targetProfileId: string;
  publicConsent: boolean;
  orders: Pick<DeliveryOrder, 'requesterId' | 'assignedRiderId' | 'status'>[];
}): { allowed: boolean; reason?: string } {
  const { actorRole, actorProfileId, targetProfileId, publicConsent, orders } = params;

  if (actorRole === 'admin') {
    return { allowed: true };
  }

  if (actorRole === 'repartidor') {
    if (actorProfileId && actorProfileId === targetProfileId) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'Un repartidor no puede consultar la ficha pública de otro repartidor.',
    };
  }

  if (actorRole === 'comercio' || actorRole === 'emprendedor') {
    if (!publicConsent) {
      return {
        allowed: false,
        reason: 'El repartidor no otorgó consentimiento para mostrar su ficha pública.',
      };
    }
    if (!actorProfileId) {
      return {
        allowed: false,
        reason: 'Perfil solicitante requerido para verificar relación con el envío.',
      };
    }
    const hasScopedOrder = orders.some(
      (o) =>
        o.requesterId === actorProfileId &&
        o.assignedRiderId === targetProfileId &&
        (SCOPED_ORDER_STATUSES_FOR_PUBLIC_RIDER as readonly string[]).includes(o.status)
    );
    if (!hasScopedOrder) {
      return {
        allowed: false,
        reason:
          'Solo podés ver la ficha pública del repartidor mientras tengas un envío asignado con él.',
      };
    }
    return { allowed: true };
  }

  return { allowed: false, reason: 'Rol sin autorización.' };
}

export function buildPublicRiderProfile(params: {
  profile: Pick<PilotProfile, 'id' | 'name' | 'role' | 'vehicle' | 'rainGearReady'>;
  displayName?: string;
  photoUrl?: string | null;
  publicConsent: boolean;
  consentUpdatedAt?: string | null;
  realCompletedDeliveries: number;
  allowDraftForOwner?: boolean;
}): RiderPublicProfileView | null {
  const {
    profile,
    displayName,
    photoUrl,
    publicConsent,
    consentUpdatedAt,
    realCompletedDeliveries,
    allowDraftForOwner = false,
  } = params;

  if (profile.role !== 'repartidor') {
    return null;
  }

  if (!publicConsent && !allowDraftForOwner) {
    return null;
  }

  const safePhoto =
    typeof photoUrl === 'string' && photoUrl.trim().startsWith('https://')
      ? photoUrl.trim()
      : null;

  const hasEnoughHistory = realCompletedDeliveries >= MIN_DELIVERIES_FOR_PUBLIC_STATS;

  return {
    profileId: profile.id,
    displayName: displayName && displayName.trim().length >= 2 ? displayName.trim() : profile.name,
    photoUrl: safePhoto,
    vehicle: profile.vehicle ?? null,
    rainGearReady: Boolean(profile.rainGearReady),
    publicConsent: Boolean(publicConsent),
    consentUpdatedAt: consentUpdatedAt ?? null,
    completedDeliveriesCount: hasEnoughHistory ? realCompletedDeliveries : null,
    statsNotice: hasEnoughHistory
      ? `${realCompletedDeliveries} entregas reales confirmadas`
      : 'Todavía no hay historial suficiente para mostrar estadísticas.',
  };
}

export type LocationSignalState = 'live' | 'stale' | 'denied' | 'unavailable';

export interface LocationFreshnessResult {
  state: LocationSignalState;
  ageSeconds: number | null;
  label: string;
}

export const DEFAULT_MAX_LIVE_SIGNAL_AGE_MS = 120_000; // 2 minutos

export function classifyLocationFreshness(params: {
  permissionState: 'granted' | 'denied' | 'unavailable';
  trackingActive: boolean;
  recordedAt?: string | null;
  nowMs?: number;
  maxFreshAgeMs?: number;
}): LocationFreshnessResult {
  const {
    permissionState,
    trackingActive,
    recordedAt,
    nowMs = Date.now(),
    maxFreshAgeMs = DEFAULT_MAX_LIVE_SIGNAL_AGE_MS,
  } = params;

  if (permissionState === 'denied') {
    return {
      state: 'denied',
      ageSeconds: null,
      label: 'Permiso de ubicación denegado o revocado',
    };
  }

  if (!trackingActive || !recordedAt) {
    return {
      state: 'unavailable',
      ageSeconds: null,
      label: 'Ubicación en vivo no disponible o seguimiento apagado',
    };
  }

  const recordedMs = Date.parse(recordedAt);
  if (Number.isNaN(recordedMs)) {
    return {
      state: 'unavailable',
      ageSeconds: null,
      label: 'Marca de tiempo de ubicación inválida',
    };
  }

  const diffMs = Math.max(0, nowMs - recordedMs);
  const ageSeconds = Math.floor(diffMs / 1000);

  if (diffMs > maxFreshAgeMs) {
    const mins = Math.max(1, Math.floor(ageSeconds / 60));
    return {
      state: 'stale',
      ageSeconds,
      label: `Señal vencida (última recepción hace ${mins} min)`,
    };
  }

  return {
    state: 'live',
    ageSeconds,
    label: ageSeconds < 15 ? 'Señal en vivo (recién recibida)' : `Señal en vivo (hace ${ageSeconds} s)`,
  };
}

export const ACTIVE_TRACKING_ORDER_STATUSES = [
  'asignado',
  'en_camino_retiro',
  'retirado',
  'en_camino_entrega',
] as const;

export interface RiderLocationRecord {
  riderProfileId: string;
  activeOrderId: string | null;
  lat: number;
  lng: number;
  accuracyMeters: number | null;
  trackingActive: boolean;
  permissionState: 'granted' | 'denied' | 'unavailable';
  recordedAt: string;
}

export interface RiderLocationView extends RiderLocationRecord {
  riderName: string;
  vehicle: VehicleType | null;
  activeOrderCode: string | null;
  freshness: LocationFreshnessResult;
}

export function validateRiderLocationInput(input: {
  lat?: unknown;
  lng?: unknown;
  accuracyMeters?: unknown;
  trackingActive?: unknown;
  permissionState?: unknown;
  activeOrderId?: unknown;
}): {
  valid: boolean;
  errors: string[];
  normalized?: {
    lat: number;
    lng: number;
    accuracyMeters: number | null;
    trackingActive: boolean;
    permissionState: 'granted' | 'denied' | 'unavailable';
    activeOrderId: string | null;
  };
} {
  const errors: string[] = [];
  const permissionState =
    input.permissionState === 'granted' ||
    input.permissionState === 'denied' ||
    input.permissionState === 'unavailable'
      ? input.permissionState
      : null;

  if (!permissionState) {
    errors.push('Indicá un estado válido del permiso de ubicación (granted, denied o unavailable).');
  }

  if (typeof input.trackingActive !== 'boolean') {
    errors.push('Indicá explícitamente si el seguimiento está activo o apagado.');
  }

  const trackingActive = Boolean(input.trackingActive) && permissionState === 'granted';

  let lat = 0;
  let lng = 0;
  if (trackingActive) {
    if (typeof input.lat !== 'number' || !Number.isFinite(input.lat) || input.lat < -90 || input.lat > 90) {
      errors.push('Latitud inválida para registrar ubicación.');
    } else {
      lat = input.lat;
    }
    if (typeof input.lng !== 'number' || !Number.isFinite(input.lng) || input.lng < -180 || input.lng > 180) {
      errors.push('Longitud inválida para registrar ubicación.');
    } else {
      lng = input.lng;
    }
  } else {
    lat =
      typeof input.lat === 'number' && Number.isFinite(input.lat) && input.lat >= -90 && input.lat <= 90
        ? input.lat
        : 0;
    lng =
      typeof input.lng === 'number' && Number.isFinite(input.lng) && input.lng >= -180 && input.lng <= 180
        ? input.lng
        : 0;
  }

  let accuracyMeters: number | null = null;
  if (input.accuracyMeters !== undefined && input.accuracyMeters !== null) {
    if (
      typeof input.accuracyMeters !== 'number' ||
      !Number.isFinite(input.accuracyMeters) ||
      input.accuracyMeters < 0
    ) {
      errors.push('La precisión en metros debe ser un número positivo.');
    } else {
      accuracyMeters = Math.round(input.accuracyMeters);
    }
  }

  const activeOrderId =
    typeof input.activeOrderId === 'string' && input.activeOrderId.trim().length > 0
      ? input.activeOrderId.trim()
      : null;

  if (errors.length > 0 || !permissionState) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    errors: [],
    normalized: {
      lat,
      lng,
      accuracyMeters,
      trackingActive,
      permissionState,
      activeOrderId,
    },
  };
}

export function canViewRiderLocation(params: {
  actorRole: UserRole;
  actorProfileId?: string;
  location: Pick<RiderLocationRecord, 'riderProfileId' | 'activeOrderId' | 'trackingActive'>;
  orders: Pick<DeliveryOrder, 'id' | 'requesterId' | 'assignedRiderId' | 'status'>[];
}): { allowed: boolean; reason?: string } {
  const { actorRole, actorProfileId, location, orders } = params;

  if (actorRole === 'admin') {
    return { allowed: true };
  }

  if (actorRole === 'repartidor') {
    if (actorProfileId && actorProfileId === location.riderProfileId) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'Un repartidor no puede ver la ubicación de otros repartidores.',
    };
  }

  if (actorRole === 'comercio' || actorRole === 'emprendedor') {
    if (!location.trackingActive || !location.activeOrderId || !actorProfileId) {
      return {
        allowed: false,
        reason: 'La ubicación solo es visible durante un envío activo asignado.',
      };
    }

    const matchingOrder = orders.find(
      (o) =>
        o.id === location.activeOrderId &&
        o.requesterId === actorProfileId &&
        o.assignedRiderId === location.riderProfileId &&
        (ACTIVE_TRACKING_ORDER_STATUSES as readonly string[]).includes(o.status)
    );

    if (!matchingOrder) {
      return {
        allowed: false,
        reason: 'Solo podés ver la ubicación del repartidor mientras tu envío esté en curso.',
      };
    }

    return { allowed: true };
  }

  return { allowed: false, reason: 'Rol sin permisos para consultar ubicaciones.' };
}

