import type {
  DeliveryOrder,
  OrderStatus,
  OrderUrgency,
  PilotMetrics,
  PilotProfile,
  RiderAvailability,
  UserRole,
  VehicleType,
  WeatherCondition,
  WeatherReport,
} from '../domain/dispatch';
import type {
  PersistenceMode,
  RiderLocationView,
  RiderPublicProfileView,
} from '../domain/pilotPolicy';
import type { LiveWeatherPayload } from '../domain/weather';
import type {
  TtsComparisonMode,
  TtsEvaluationResult,
  TtsMetricRecord,
  TtsProviderConfigStatus,
  TtsProviderId,
  VoicePersonaId,
} from '../domain/ttsEvaluation';
import { getBrowserSupabaseClient } from '../infrastructure/supabaseClient';

export interface TtsStatusResponse {
  providers: TtsProviderConfigStatus[];
  metrics: TtsMetricRecord[];
  externalProbeNotice: string;
}

export interface ElevenLabsVoiceOption {
  id: string;
  name: string;
  category: string;
  accent: string | null;
  gender: string | null;
}

export interface ConfigStatusResponse {
  mode: PersistenceMode;
  isProduction: boolean;
  error: string | null;
}

export interface PilotStateResponse {
  currentProfileId?: string | null;
  profiles: PilotProfile[];
  orders: DeliveryOrder[];
  metrics: PilotMetrics;
  weatherReport: WeatherReport | null;
  riderPublicProfiles: RiderPublicProfileView[];
  locations: RiderLocationView[];
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const supabase = getBrowserSupabaseClient();
  if (supabase) {
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token) {
      headers.Authorization = `Bearer ${data.session.access_token}`;
    }
  }
  return headers;
}

async function handleJson<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(
      typeof data?.error === 'string' && data.error.length > 0
        ? data.error
        : `Error de servidor (${res.status})`
    );
  }
  return data as T;
}

export async function fetchConfigStatus(): Promise<ConfigStatusResponse> {
  const res = await fetch('/api/config-status');
  const data = await res.json().catch(() => ({}));
  return {
    mode: data.mode ?? 'local_dev',
    isProduction: Boolean(data.isProduction),
    error: typeof data.error === 'string' ? data.error : null,
  };
}

export async function fetchPilotState(
  role: UserRole,
  profileId?: string
): Promise<PilotStateResponse> {
  const params = new URLSearchParams({ role });
  if (profileId) {
    params.set('profileId', profileId);
  }
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/state?${params.toString()}`, { headers });
  return handleJson<PilotStateResponse>(res);
}

export async function createProfile(payload: {
  name: string;
  role: UserRole;
  phone: string;
  zone: string;
  vehicle?: VehicleType;
  rainGearReady?: boolean;
}): Promise<{ profile: PilotProfile }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/profiles', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return handleJson<{ profile: PilotProfile }>(res);
}

export async function updateRiderAvailability(
  profileId: string,
  availability: RiderAvailability,
  rainGearReady?: boolean
): Promise<{ profile: PilotProfile }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/profiles/${encodeURIComponent(profileId)}/availability`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ availability, rainGearReady }),
  });
  return handleJson<{ profile: PilotProfile }>(res);
}

export async function fetchRiderPublicProfile(
  riderId: string,
  actorRole: UserRole,
  actorProfileId?: string
): Promise<{ publicProfile: RiderPublicProfileView }> {
  const params = new URLSearchParams({ role: actorRole });
  if (actorProfileId) {
    params.set('profileId', actorProfileId);
  }
  const headers = await getAuthHeaders();
  const res = await fetch(
    `/api/riders/${encodeURIComponent(riderId)}/public-profile?${params.toString()}`,
    { headers }
  );
  return handleJson<{ publicProfile: RiderPublicProfileView }>(res);
}

export async function upsertRiderPublicProfile(
  riderId: string,
  payload: {
    displayName: string;
    photoUrl: string | null;
    publicConsent: boolean;
    actorRole: UserRole;
    actorProfileId?: string;
  }
): Promise<{ publicProfile: RiderPublicProfileView }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/riders/${encodeURIComponent(riderId)}/public-profile`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
  return handleJson<{ publicProfile: RiderPublicProfileView }>(res);
}

export async function deleteProfile(profileId: string): Promise<{ ok: boolean }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/profiles/${encodeURIComponent(profileId)}`, {
    method: 'DELETE',
    headers,
  });
  return handleJson<{ ok: boolean }>(res);
}

export async function createOrder(payload: {
  requesterId: string;
  pickupAddress: string;
  dropoffAddress: string;
  packageDescription: string;
  urgency: OrderUrgency;
  weatherCondition: WeatherCondition;
  notes: string;
}): Promise<{ order: DeliveryOrder }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return handleJson<{ order: DeliveryOrder }>(res);
}

export async function assignOrder(
  orderId: string,
  payload: { riderId: string; actorRole: UserRole; actorName: string; note?: string }
): Promise<{ order: DeliveryOrder }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/assign`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return handleJson<{ order: DeliveryOrder }>(res);
}

export async function transitionOrder(
  orderId: string,
  payload: {
    toStatus: OrderStatus;
    actorRole: UserRole;
    actorProfileId?: string;
    actorName: string;
    note?: string;
    delayMinutes?: number;
  }
): Promise<{ order: DeliveryOrder }> {
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/orders/${encodeURIComponent(orderId)}/transition`, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return handleJson<{ order: DeliveryOrder }>(res);
}

export async function fetchLiveWeather(): Promise<LiveWeatherPayload> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/weather', { headers });
  return handleJson<LiveWeatherPayload>(res);
}

export async function updateWeatherReport(payload: {
  condition: WeatherCondition;
  note: string;
  actorRole: UserRole;
  actorName: string;
}): Promise<{ weatherReport: WeatherReport }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/weather', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  return handleJson<{ weatherReport: WeatherReport }>(res);
}

export async function seedSandboxData(): Promise<{ ok: boolean }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/sandbox/seed', { method: 'POST', headers });
  return handleJson<{ ok: boolean }>(res);
}

export async function clearSandboxData(): Promise<{ ok: boolean }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/sandbox/clear', { method: 'POST', headers });
  return handleJson<{ ok: boolean }>(res);
}

export async function fetchRiderLocations(
  actorRole: UserRole,
  actorProfileId?: string
): Promise<{ locations: RiderLocationView[] }> {
  const params = new URLSearchParams({ role: actorRole });
  if (actorProfileId) {
    params.set('profileId', actorProfileId);
  }
  const headers = await getAuthHeaders();
  const res = await fetch(`/api/locations?${params.toString()}`, { headers });
  return handleJson<{ locations: RiderLocationView[] }>(res);
}

export async function updateMyLocation(payload: {
  lat: number;
  lng: number;
  accuracyMeters: number | null;
  trackingActive: boolean;
  permissionState: 'granted' | 'denied' | 'unavailable';
  activeOrderId: string | null;
  actorRole: UserRole;
  actorProfileId?: string;
}): Promise<{ location: RiderLocationView }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/locations/me', {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
  return handleJson<{ location: RiderLocationView }>(res);
}

export async function fetchTtsStatus(actorRole: UserRole): Promise<TtsStatusResponse> {
  const headers = await getAuthHeaders();
  headers['x-pilot-role'] = actorRole;
  const res = await fetch(`/api/tts/status?role=${encodeURIComponent(actorRole)}`, { headers });
  return handleJson<TtsStatusResponse>(res);
}

export async function fetchElevenLabsVoices(
  actorRole: UserRole
): Promise<{ voices: ElevenLabsVoiceOption[] }> {
  const headers = await getAuthHeaders();
  headers['x-pilot-role'] = actorRole;
  const res = await fetch(`/api/tts/elevenlabs/voices?role=${encodeURIComponent(actorRole)}`, {
    headers,
  });
  return handleJson<{ voices: ElevenLabsVoiceOption[] }>(res);
}

export async function evaluateTts(
  payload: {
    provider: TtsProviderId;
    persona: VoicePersonaId;
    text: string;
    comparisonMode: TtsComparisonMode;
    modelOverride?: string;
    voiceIdOverride?: string;
    actorRole: UserRole;
  },
  signal?: AbortSignal
): Promise<{ result: TtsEvaluationResult }> {
  const headers = await getAuthHeaders();
  headers['x-pilot-role'] = payload.actorRole;
  const res = await fetch('/api/tts/evaluate', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });
  return handleJson<{ result: TtsEvaluationResult }>(res);
}

