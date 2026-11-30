import type { PilotProfile, VehicleType } from './dispatch';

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

export function buildPublicRiderProfile(params: {
  profile: Pick<PilotProfile, 'id' | 'name' | 'role' | 'vehicle' | 'rainGearReady'>;
  displayName?: string;
  photoUrl?: string | null;
  publicConsent: boolean;
  consentUpdatedAt?: string | null;
  realCompletedDeliveries: number;
}): RiderPublicProfileView | null {
  const {
    profile,
    displayName,
    photoUrl,
    publicConsent,
    consentUpdatedAt,
    realCompletedDeliveries,
  } = params;

  if (profile.role !== 'repartidor' || !publicConsent) {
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
    publicConsent: true,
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
