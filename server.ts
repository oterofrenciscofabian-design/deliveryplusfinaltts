import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  canRoleTransitionOrder,
  computePilotMetrics,
  filterOrdersForRole,
  validateCreateOrderInput,
  validateCreateProfileInput,
  type DeliveryOrder,
  type OrderEvent,
  type OrderStatus,
  type OrderUrgency,
  type PilotProfile,
  type RiderAvailability,
  type UserRole,
  type VehicleType,
  type WeatherCondition,
  type WeatherReport,
} from './src/domain/dispatch.ts';
import {
  ACTIVE_TRACKING_ORDER_STATUSES,
  buildPublicRiderProfile,
  canEditRiderPublicProfile,
  canViewRiderLocation,
  canViewRiderPublicProfile,
  classifyLocationFreshness,
  validateRiderLocationInput,
  validateRiderPublicProfileInput,
  type RiderLocationRecord,
  type RiderLocationView,
  type RiderPublicProfileRecord,
  type RiderPublicProfileView,
} from './src/domain/pilotPolicy.ts';
import type { LiveWeatherPayload } from './src/domain/weather.ts';
import {
  TtsRateLimiter,
  validateTtsEvaluateInput,
  type TtsProviderId,
} from './src/domain/ttsEvaluation.ts';
import {
  createUserScopedSupabaseClient,
  getServerPersistenceResolution,
} from './src/infrastructure/supabaseServer.ts';
import { getPilotLiveWeather } from './src/infrastructure/weatherService.ts';
import { fetchElevenLabsAccountVoices } from './src/infrastructure/tts/elevenLabsProvider.ts';
import { createTtsProviderRegistry } from './src/infrastructure/tts/registry.ts';
import {
  sanitizeProviderErrorMessage,
  type VoiceProvider,
} from './src/infrastructure/tts/types.ts';

interface PilotStore {
  nextOrderSeq: number;
  profiles: PilotProfile[];
  orders: DeliveryOrder[];
  weatherReport: WeatherReport | null;
  riderPublicProfiles?: Record<string, RiderPublicProfileRecord>;
  riderLocations?: Record<string, RiderLocationRecord>;
}

export interface CreateAppServerOptions {
  storePath?: string;
  enableVite?: boolean;
  weatherFetcher?: () => Promise<LiveWeatherPayload>;
  ttsProviders?: Partial<Record<TtsProviderId, VoiceProvider>>;
}

const DEFAULT_STORE_PATH = path.resolve(process.cwd(), 'data', 'pilot-store.json');

function ensureStoreFile(storePath: string): PilotStore {
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  if (!fs.existsSync(storePath)) {
    const initial: PilotStore = {
      nextOrderSeq: 1,
      profiles: [],
      orders: [],
      weatherReport: null,
      riderPublicProfiles: {},
      riderLocations: {},
    };
    fs.writeFileSync(storePath, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  const raw = fs.readFileSync(storePath, 'utf8');
  const parsed = JSON.parse(raw) as PilotStore;
  if (!parsed.riderPublicProfiles) {
    parsed.riderPublicProfiles = {};
  }
  if (!parsed.riderLocations) {
    parsed.riderLocations = {};
  }
  return parsed;
}

function saveStore(store: PilotStore, storePath: string): void {
  const dir = path.dirname(storePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${storePath}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, storePath);
}

function parseRole(value: unknown): UserRole {
  if (
    value === 'admin' ||
    value === 'comercio' ||
    value === 'emprendedor' ||
    value === 'repartidor'
  ) {
    return value;
  }
  return 'admin';
}

function extractBearerToken(req: express.Request): string | null {
  const auth = req.header('authorization') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ')) return null;
  const token = auth.slice(7).trim();
  return token.length > 0 ? token : null;
}

function mapSupabaseProfileRow(row: Record<string, unknown>): PilotProfile {
  return {
    id: String(row.id),
    name: String(row.name),
    role: parseRole(row.role),
    phone: String(row.phone),
    zone: String(row.zone),
    vehicle: (row.vehicle as VehicleType | undefined) ?? undefined,
    rainGearReady: Boolean(row.rain_gear_ready),
    availability: (row.availability as RiderAvailability | undefined) ?? undefined,
    availabilityUpdatedAt: (row.availability_updated_at as string | null) ?? null,
    active: Boolean(row.active),
    isSandboxTest: false,
    createdAt: String(row.created_at),
  };
}

function mapSupabaseOrderRow(
  row: Record<string, unknown>,
  events: OrderEvent[]
): DeliveryOrder {
  return {
    id: String(row.id),
    code: String(row.code),
    requesterId: String(row.requester_profile_id),
    requesterName: String(row.requester_name),
    requesterRole: row.requester_role as 'comercio' | 'emprendedor' | 'admin',
    pickupAddress: String(row.pickup_address),
    dropoffAddress: String(row.dropoff_address),
    packageDescription: String(row.package_description),
    urgency: (row.urgency as OrderUrgency) ?? 'normal',
    weatherCondition: (row.weather_condition as WeatherCondition) ?? 'despejado',
    notes: String(row.notes ?? ''),
    status: row.status as OrderStatus,
    assignedRiderId: (row.assigned_rider_profile_id as string | null) ?? null,
    assignedRiderName: (row.assigned_rider_name as string | null) ?? null,
    delayMinutes: (row.delay_minutes as number | undefined) ?? undefined,
    incidentReason: (row.incident_reason as string | null) ?? null,
    isSandboxTest: false,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    events,
  };
}

function countCompletedDeliveriesForRider(orders: DeliveryOrder[], riderProfileId: string): number {
  return orders.filter(
    (o) => o.assignedRiderId === riderProfileId && o.status === 'entregado'
  ).length;
}

function buildLocalScopedRiderPublicProfiles(params: {
  store: PilotStore;
  actorRole: UserRole;
  actorProfileId?: string;
}): RiderPublicProfileView[] {
  const { store, actorRole, actorProfileId } = params;
  const records = store.riderPublicProfiles ?? {};
  const result: RiderPublicProfileView[] = [];

  for (const profile of store.profiles) {
    if (profile.role !== 'repartidor' || !profile.active) continue;
    const record = records[profile.id];
    const publicConsent = record?.publicConsent ?? false;
    const access = canViewRiderPublicProfile({
      actorRole,
      actorProfileId,
      targetProfileId: profile.id,
      publicConsent,
      orders: store.orders,
    });
    if (!access.allowed) continue;

    const isOwnerOrAdmin =
      actorRole === 'admin' || (actorRole === 'repartidor' && actorProfileId === profile.id);
    const view = buildPublicRiderProfile({
      profile,
      displayName: record?.displayName ?? profile.name,
      photoUrl: record?.photoUrl ?? null,
      publicConsent,
      consentUpdatedAt: record?.consentUpdatedAt ?? null,
      realCompletedDeliveries: countCompletedDeliveriesForRider(store.orders, profile.id),
      allowDraftForOwner: isOwnerOrAdmin,
    });
    if (view) {
      result.push(view);
    }
  }

  return result;
}

function buildLocalScopedLocations(params: {
  store: PilotStore;
  actorRole: UserRole;
  actorProfileId?: string;
}): RiderLocationView[] {
  const { store, actorRole, actorProfileId } = params;
  const records = Object.values(store.riderLocations ?? {});
  const views: RiderLocationView[] = [];

  for (const record of records) {
    const access = canViewRiderLocation({
      actorRole,
      actorProfileId,
      location: record,
      orders: store.orders,
    });
    if (!access.allowed) continue;

    const rider = store.profiles.find((p) => p.id === record.riderProfileId);
    const activeOrder = record.activeOrderId
      ? store.orders.find((o) => o.id === record.activeOrderId)
      : undefined;

    views.push({
      ...record,
      riderName: rider?.name ?? activeOrder?.assignedRiderName ?? 'Repartidor asignado',
      vehicle: rider?.vehicle ?? null,
      activeOrderCode: activeOrder?.code ?? null,
      freshness: classifyLocationFreshness({
        permissionState: record.permissionState,
        trackingActive: record.trackingActive,
        recordedAt: record.recordedAt,
      }),
    });
  }

  return views;
}

function buildSupabaseScopedLocations(params: {
  rows: Record<string, unknown>[];
  profiles: PilotProfile[];
  orders: DeliveryOrder[];
  riderPublicProfiles: RiderPublicProfileView[];
}): RiderLocationView[] {
  const { rows, profiles, orders, riderPublicProfiles } = params;
  return rows.map((row) => {
    const riderProfileId = String(row.rider_profile_id);
    const activeOrderId = (row.active_order_id as string | null) ?? null;
    const permissionState =
      row.permission_state === 'granted' ||
      row.permission_state === 'denied' ||
      row.permission_state === 'unavailable'
        ? row.permission_state
        : 'unavailable';
    const trackingActive = Boolean(row.tracking_active);
    const recordedAt = String(row.recorded_at);

    const riderProfile = profiles.find((p) => p.id === riderProfileId);
    const publicProfile = riderPublicProfiles.find((rp) => rp.profileId === riderProfileId);
    const activeOrder = activeOrderId
      ? orders.find((o) => o.id === activeOrderId)
      : orders.find((o) => o.assignedRiderId === riderProfileId);

    return {
      riderProfileId,
      activeOrderId,
      lat: Number(row.lat),
      lng: Number(row.lng),
      accuracyMeters:
        typeof row.accuracy_meters === 'number' && Number.isFinite(row.accuracy_meters)
          ? Math.round(row.accuracy_meters)
          : null,
      trackingActive,
      permissionState,
      recordedAt,
      riderName:
        riderProfile?.name ??
        publicProfile?.displayName ??
        activeOrder?.assignedRiderName ??
        'Repartidor asignado',
      vehicle: riderProfile?.vehicle ?? publicProfile?.vehicle ?? null,
      activeOrderCode: activeOrder?.code ?? null,
      freshness: classifyLocationFreshness({
        permissionState,
        trackingActive,
        recordedAt,
      }),
    };
  });
}

export async function createAppServer(options: CreateAppServerOptions = {}) {
  const storePath = options.storePath ?? DEFAULT_STORE_PATH;
  const enableVite = options.enableVite ?? process.env.NODE_ENV !== 'production';
  const weatherFetcher = options.weatherFetcher ?? getPilotLiveWeather;
  const ttsRegistry = createTtsProviderRegistry(options.ttsProviders);
  const ttsRateLimiter = new TtsRateLimiter(15, 10 * 60 * 1000);

  async function requireAdminForTts(
    req: express.Request,
    res: express.Response
  ): Promise<{ ok: true; userKey: string } | { ok: false }> {
    const resolution = getServerPersistenceResolution();
    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida para acceder al laboratorio TTS.' });
        return { ok: false };
      }
      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida o vencida.' });
        return { ok: false };
      }
      const { data: myProfile, error: profErr } = await supabase
        .from('profiles')
        .select('role')
        .eq('user_id', authData.user.id)
        .maybeSingle();

      if (profErr || !myProfile || myProfile.role !== 'admin') {
        res.status(403).json({
          error: 'Solo un administrador/operador autorizado puede usar el laboratorio de evaluación TTS.',
        });
        return { ok: false };
      }
      return { ok: true, userKey: authData.user.id };
    }

    const rawRole = req.header('x-pilot-role') ?? req.body?.actorRole ?? req.query?.role;
    if (rawRole !== 'admin') {
      res.status(403).json({
        error: 'Solo un administrador/operador autorizado puede usar el laboratorio de evaluación TTS.',
      });
      return { ok: false };
    }
    return { ok: true, userKey: 'local-admin' };
  }

  const app = express();
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    const resolution = getServerPersistenceResolution();
    if (resolution.mode === 'misconfigured_production') {
      res.status(503).json({ ok: false, mode: resolution.mode, error: resolution.error });
      return;
    }
    res.json({ ok: true, service: 'delivery-plus-pilot', mode: resolution.mode });
  });

  app.get('/api/config-status', (_req, res) => {
    const resolution = getServerPersistenceResolution();
    res.status(resolution.mode === 'misconfigured_production' ? 503 : 200).json({
      mode: resolution.mode,
      isProduction: process.env.NODE_ENV === 'production',
      error: resolution.error ?? null,
    });
  });

  // Guard global para /api/*: en producción nunca cae al archivo local si falta Supabase
  app.use('/api', (req, res, next) => {
    if (req.path === '/health' || req.path === '/config-status') {
      next();
      return;
    }
    const resolution = getServerPersistenceResolution();
    if (resolution.mode === 'misconfigured_production') {
      res.status(503).json({ error: resolution.error });
      return;
    }
    next();
  });

  app.get('/api/state', async (req, res) => {
    const resolution = getServerPersistenceResolution();

    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida para consultar datos en Supabase.' });
        return;
      }

      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida o vencida.' });
        return;
      }

      const [profilesRes, ordersRes, eventsRes, weatherRes, publicRidersRes, locationsRes] =
        await Promise.all([
          supabase.from('profiles').select('*').order('created_at', { ascending: true }),
          supabase.from('orders').select('*').order('created_at', { ascending: false }),
          supabase.from('order_events').select('*').order('timestamp', { ascending: true }),
          supabase
            .from('weather_observations')
            .select('*')
            .order('observed_at', { ascending: false })
            .limit(1),
          supabase.from('rider_public_profiles').select('*'),
          supabase.from('rider_locations').select('*'),
        ]);

      if (
        profilesRes.error ||
        ordersRes.error ||
        eventsRes.error ||
        weatherRes.error ||
        publicRidersRes.error ||
        locationsRes.error
      ) {
        const msg =
          profilesRes.error?.message ||
          ordersRes.error?.message ||
          eventsRes.error?.message ||
          weatherRes.error?.message ||
          publicRidersRes.error?.message ||
          locationsRes.error?.message ||
          'Error al consultar Supabase.';
        res.status(500).json({ error: msg });
        return;
      }

      const rawProfiles = (profilesRes.data ?? []) as Record<string, unknown>[];
      const profiles = rawProfiles.map((row) => mapSupabaseProfileRow(row));
      const ownRawProfile =
        rawProfiles.find((row) => String(row.user_id) === authData.user.id) ?? null;
      const ownProfile = ownRawProfile ? mapSupabaseProfileRow(ownRawProfile) : null;
      const eventsByOrder = new Map<string, OrderEvent[]>();
      for (const rawEv of eventsRes.data ?? []) {
        const evRow = rawEv as Record<string, unknown>;
        const orderId = String(evRow.order_id);
        const list = eventsByOrder.get(orderId) ?? [];
        list.push({
          id: String(evRow.id),
          timestamp: String(evRow.timestamp),
          type: evRow.event_type as OrderEvent['type'],
          fromStatus: (evRow.from_status as OrderStatus | undefined) ?? undefined,
          toStatus: (evRow.to_status as OrderStatus | undefined) ?? undefined,
          actorRole: parseRole(evRow.actor_role),
          actorName: String(evRow.actor_name),
          note: String(evRow.note),
        });
        eventsByOrder.set(orderId, list);
      }

      const orders = (ordersRes.data ?? []).map((row) => {
        const r = row as Record<string, unknown>;
        return mapSupabaseOrderRow(r, eventsByOrder.get(String(r.id)) ?? []);
      });

      const riderPublicProfiles: RiderPublicProfileView[] = [];
      for (const rawPublic of publicRidersRes.data ?? []) {
        const r = rawPublic as Record<string, unknown>;
        const profileId = String(r.profile_id);
        const { data: countData } = await supabase.rpc('get_rider_completed_deliveries', {
          p_profile_id: profileId,
        });
        const realCount = typeof countData === 'number' ? countData : 0;
        const allowDraft =
          ownProfile?.role === 'admin' ||
          String(r.user_id) === authData.user.id;
        const view = buildPublicRiderProfile({
          profile: {
            id: profileId,
            name: String(r.display_name),
            role: 'repartidor',
            vehicle: (r.vehicle as VehicleType | undefined) ?? undefined,
            rainGearReady: Boolean(r.rain_gear_ready),
          },
          displayName: String(r.display_name),
          photoUrl: (r.photo_url as string | null) ?? null,
          publicConsent: Boolean(r.public_consent),
          consentUpdatedAt: (r.consent_updated_at as string | null) ?? null,
          realCompletedDeliveries: realCount,
          allowDraftForOwner: allowDraft,
        });
        if (view) {
          riderPublicProfiles.push(view);
        }
      }

      const latestWeather = weatherRes.data?.[0] as Record<string, unknown> | undefined;
      const weatherReport: WeatherReport | null = latestWeather
        ? {
            condition: latestWeather.condition as WeatherCondition,
            note: String(latestWeather.note ?? ''),
            updatedAt: String(latestWeather.observed_at),
            updatedBy: String(latestWeather.source ?? 'Observación'),
          }
        : null;

      const locations = buildSupabaseScopedLocations({
        rows: (locationsRes.data ?? []) as Record<string, unknown>[],
        profiles,
        orders,
        riderPublicProfiles,
      });

      res.json({
        currentProfileId: ownProfile?.id ?? null,
        profiles,
        orders,
        metrics: computePilotMetrics(profiles, orders),
        weatherReport,
        riderPublicProfiles,
        locations,
      });
      return;
    }

    // Modo desarrollo local (solo cuando NODE_ENV !== 'production' y Supabase no está configurado)
    const store = ensureStoreFile(storePath);
    const role = parseRole(req.query.role);
    const profileId =
      typeof req.query.profileId === 'string' && req.query.profileId.trim().length > 0
        ? req.query.profileId.trim()
        : undefined;

    const visibleOrders = filterOrdersForRole(store.orders, role, profileId);
    const metrics = computePilotMetrics(store.profiles, store.orders);
    const riderPublicProfiles = buildLocalScopedRiderPublicProfiles({
      store,
      actorRole: role,
      actorProfileId: profileId,
    });
    const locations = buildLocalScopedLocations({
      store,
      actorRole: role,
      actorProfileId: profileId,
    });

    res.json({
      profiles: store.profiles,
      orders: visibleOrders,
      metrics,
      weatherReport: store.weatherReport,
      riderPublicProfiles,
      locations,
    });
  });

  app.get('/api/locations', async (req, res) => {
    const resolution = getServerPersistenceResolution();

    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida para consultar ubicaciones.' });
        return;
      }
      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida.' });
        return;
      }

      const [locationsRes, profilesRes, ordersRes, publicRidersRes] = await Promise.all([
        supabase.from('rider_locations').select('*'),
        supabase.from('profiles').select('*'),
        supabase.from('orders').select('*'),
        supabase.from('rider_public_profiles').select('*'),
      ]);

      if (locationsRes.error) {
        res.status(403).json({ error: locationsRes.error.message });
        return;
      }

      const profiles = ((profilesRes.data ?? []) as Record<string, unknown>[]).map((r) =>
        mapSupabaseProfileRow(r)
      );
      const orders = ((ordersRes.data ?? []) as Record<string, unknown>[]).map((r) =>
        mapSupabaseOrderRow(r, [])
      );
      const riderPublicProfiles = ((publicRidersRes.data ?? []) as Record<string, unknown>[])
        .map((r) =>
          buildPublicRiderProfile({
            profile: {
              id: String(r.profile_id),
              name: String(r.display_name),
              role: 'repartidor',
              vehicle: (r.vehicle as VehicleType | undefined) ?? undefined,
              rainGearReady: Boolean(r.rain_gear_ready),
            },
            displayName: String(r.display_name),
            photoUrl: (r.photo_url as string | null) ?? null,
            publicConsent: Boolean(r.public_consent),
            consentUpdatedAt: (r.consent_updated_at as string | null) ?? null,
            realCompletedDeliveries: 0,
            allowDraftForOwner: true,
          })
        )
        .filter((v): v is RiderPublicProfileView => Boolean(v));

      const locations = buildSupabaseScopedLocations({
        rows: (locationsRes.data ?? []) as Record<string, unknown>[],
        profiles,
        orders,
        riderPublicProfiles,
      });

      res.json({ locations });
      return;
    }

    const store = ensureStoreFile(storePath);
    const actorRole = parseRole(req.query.role ?? req.header('x-pilot-role'));
    const actorProfileId =
      typeof req.query.profileId === 'string' && req.query.profileId.trim().length > 0
        ? req.query.profileId.trim()
        : req.header('x-pilot-profile-id')?.trim() || undefined;

    res.json({
      locations: buildLocalScopedLocations({ store, actorRole, actorProfileId }),
    });
  });

  app.put('/api/locations/me', async (req, res) => {
    const body = req.body ?? {};
    const validation = validateRiderLocationInput(body);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({ error: validation.errors.join(' ') });
      return;
    }

    const { lat, lng, accuracyMeters, trackingActive, permissionState, activeOrderId } =
      validation.normalized;
    const resolution = getServerPersistenceResolution();

    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida para actualizar ubicación.' });
        return;
      }
      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida.' });
        return;
      }

      const { data: myProfileRow, error: profErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('user_id', authData.user.id)
        .maybeSingle();

      if (profErr || !myProfileRow) {
        res.status(403).json({ error: 'Perfil autenticado no encontrado.' });
        return;
      }

      const myProfile = mapSupabaseProfileRow(myProfileRow as Record<string, unknown>);
      if (myProfile.role !== 'repartidor') {
        res.status(403).json({ error: 'Solo los repartidores pueden emitir ubicación operativa.' });
        return;
      }

      let verifiedOrderCode: string | null = null;
      if (activeOrderId) {
        const { data: orderRow, error: ordErr } = await supabase
          .from('orders')
          .select('id, code, status, assigned_rider_profile_id')
          .eq('id', activeOrderId)
          .maybeSingle();

        if (ordErr || !orderRow) {
          res.status(404).json({ error: 'Envío activo no encontrado o sin permisos.' });
          return;
        }
        if (String(orderRow.assigned_rider_profile_id ?? '') !== myProfile.id) {
          res.status(403).json({ error: 'Solo podés compartir ubicación para envíos asignados a vos.' });
          return;
        }
        if (!(ACTIVE_TRACKING_ORDER_STATUSES as readonly string[]).includes(String(orderRow.status))) {
          res.status(400).json({
            error: 'El seguimiento solo puede activarse en envíos en curso (no finalizados).',
          });
          return;
        }
        verifiedOrderCode = String(orderRow.code);
      }

      const now = new Date().toISOString();
      const { data: upserted, error: upsertErr } = await supabase
        .from('rider_locations')
        .upsert(
          {
            rider_profile_id: myProfile.id,
            rider_user_id: authData.user.id,
            active_order_id: trackingActive ? activeOrderId : null,
            lat,
            lng,
            accuracy_meters: accuracyMeters,
            tracking_active: trackingActive,
            permission_state: permissionState,
            recorded_at: now,
          },
          { onConflict: 'rider_profile_id' }
        )
        .select('*')
        .single();

      if (upsertErr || !upserted) {
        res.status(403).json({ error: upsertErr?.message ?? 'No se pudo guardar la ubicación.' });
        return;
      }

      const location: RiderLocationView = {
        riderProfileId: myProfile.id,
        activeOrderId: (upserted.active_order_id as string | null) ?? null,
        lat: Number(upserted.lat),
        lng: Number(upserted.lng),
        accuracyMeters:
          typeof upserted.accuracy_meters === 'number' ? Math.round(upserted.accuracy_meters) : null,
        trackingActive: Boolean(upserted.tracking_active),
        permissionState,
        recordedAt: String(upserted.recorded_at),
        riderName: myProfile.name,
        vehicle: myProfile.vehicle ?? null,
        activeOrderCode: trackingActive ? verifiedOrderCode : null,
        freshness: classifyLocationFreshness({
          permissionState,
          trackingActive: Boolean(upserted.tracking_active),
          recordedAt: String(upserted.recorded_at),
        }),
      };

      res.json({ location });
      return;
    }

    const store = ensureStoreFile(storePath);
    const actorRole = parseRole(body.actorRole ?? req.header('x-pilot-role'));
    const actorProfileId =
      typeof body.actorProfileId === 'string' && body.actorProfileId.trim().length > 0
        ? body.actorProfileId.trim()
        : req.header('x-pilot-profile-id')?.trim() || undefined;

    if (actorRole !== 'repartidor' || !actorProfileId) {
      res.status(403).json({
        error: 'Solo un repartidor identificado puede registrar su ubicación en tiempo real.',
      });
      return;
    }

    const riderProfile = store.profiles.find(
      (p) => p.id === actorProfileId && p.role === 'repartidor'
    );
    if (!riderProfile) {
      res.status(404).json({ error: 'Perfil de repartidor no encontrado.' });
      return;
    }

    let verifiedOrderCode: string | null = null;
    if (activeOrderId) {
      const order = store.orders.find((o) => o.id === activeOrderId);
      if (!order) {
        res.status(404).json({ error: 'Envío no encontrado.' });
        return;
      }
      if (order.assignedRiderId !== riderProfile.id) {
        res.status(403).json({
          error: 'Solo podés compartir ubicación para un envío asignado a tu perfil.',
        });
        return;
      }
      if (!(ACTIVE_TRACKING_ORDER_STATUSES as readonly string[]).includes(order.status)) {
        res.status(400).json({
          error: 'El seguimiento solo puede activarse en envíos en curso (no finalizados).',
        });
        return;
      }
      verifiedOrderCode = order.code;
    }

    const now = new Date().toISOString();
    const record: RiderLocationRecord = {
      riderProfileId: riderProfile.id,
      activeOrderId: trackingActive ? activeOrderId : null,
      lat,
      lng,
      accuracyMeters,
      trackingActive,
      permissionState,
      recordedAt: now,
    };

    if (!store.riderLocations) {
      store.riderLocations = {};
    }
    store.riderLocations[riderProfile.id] = record;
    saveStore(store, storePath);

    const location: RiderLocationView = {
      ...record,
      riderName: riderProfile.name,
      vehicle: riderProfile.vehicle ?? null,
      activeOrderCode: trackingActive ? verifiedOrderCode : null,
      freshness: classifyLocationFreshness({
        permissionState: record.permissionState,
        trackingActive: record.trackingActive,
        recordedAt: record.recordedAt,
      }),
    };

    res.json({ location });
  });

  app.post('/api/profiles', async (req, res) => {
    const body = req.body ?? {};
    const validation = validateCreateProfileInput(body);
    if (!validation.valid) {
      res.status(400).json({ error: validation.errors.join(' ') });
      return;
    }

    const resolution = getServerPersistenceResolution();
    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida.' });
        return;
      }
      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida.' });
        return;
      }
      const role = parseRole(body.role);
      if (role === 'admin') {
        res.status(403).json({
          error: 'No está permitido auto-asignarse rol de operación desde el registro.',
        });
        return;
      }

      const now = new Date().toISOString();
      const insertPayload = {
        user_id: authData.user.id,
        name: String(body.name).trim(),
        role,
        phone: String(body.phone).trim(),
        zone: String(body.zone).trim(),
        vehicle:
          role === 'repartidor' &&
          ['moto', 'bici', 'auto', 'pie'].includes(String(body.vehicle))
            ? (body.vehicle as VehicleType)
            : role === 'repartidor'
              ? 'moto'
              : null,
        rain_gear_ready: role === 'repartidor' ? Boolean(body.rainGearReady) : false,
        availability: role === 'repartidor' ? 'disponible' : null,
        availability_updated_at: role === 'repartidor' ? now : null,
      };

      const { data, error } = await supabase
        .from('profiles')
        .insert(insertPayload)
        .select('*')
        .single();

      if (error) {
        res.status(400).json({ error: error.message });
        return;
      }
      res.status(201).json({ profile: mapSupabaseProfileRow(data as Record<string, unknown>) });
      return;
    }

    const store = ensureStoreFile(storePath);
    const role = parseRole(body.role);
    const now = new Date().toISOString();

    const profile: PilotProfile = {
      id: `prof-${crypto.randomUUID().slice(0, 8)}`,
      name: String(body.name).trim(),
      role,
      phone: String(body.phone).trim(),
      zone: String(body.zone).trim(),
      vehicle:
        role === 'repartidor' &&
        ['moto', 'bici', 'auto', 'pie'].includes(String(body.vehicle))
          ? (body.vehicle as VehicleType)
          : role === 'repartidor'
            ? 'moto'
            : undefined,
      rainGearReady: role === 'repartidor' ? Boolean(body.rainGearReady) : undefined,
      availability: role === 'repartidor' ? 'disponible' : undefined,
      availabilityUpdatedAt: role === 'repartidor' ? now : undefined,
      active: true,
      isSandboxTest: false,
      createdAt: now,
    };

    store.profiles.push(profile);
    saveStore(store, storePath);
    res.status(201).json({ profile });
  });

  app.patch('/api/profiles/:id/availability', async (req, res) => {
    const { id } = req.params;
    const { availability, rainGearReady } = req.body ?? {};
    const validStates: RiderAvailability[] = [
      'disponible',
      'ocupado',
      'pausado',
      'desconectado',
    ];
    if (!validStates.includes(availability)) {
      res.status(400).json({ error: 'Estado de disponibilidad inválido.' });
      return;
    }

    const resolution = getServerPersistenceResolution();
    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida.' });
        return;
      }
      const supabase = createUserScopedSupabaseClient(token);
      const updateFields: Record<string, unknown> = {
        availability,
        availability_updated_at: new Date().toISOString(),
      };
      if (typeof rainGearReady === 'boolean') {
        updateFields.rain_gear_ready = rainGearReady;
      }
      const { data, error } = await supabase
        .from('profiles')
        .update(updateFields)
        .eq('id', id)
        .eq('role', 'repartidor')
        .select('*')
        .single();

      if (error || !data) {
        res.status(error ? 403 : 404).json({
          error: error?.message ?? 'Perfil de repartidor no encontrado.',
        });
        return;
      }
      res.json({ profile: mapSupabaseProfileRow(data as Record<string, unknown>) });
      return;
    }

    const store = ensureStoreFile(storePath);
    const profile = store.profiles.find((p) => p.id === id);
    if (!profile) {
      res.status(404).json({ error: 'Perfil no encontrado.' });
      return;
    }
    if (profile.role !== 'repartidor') {
      res.status(400).json({ error: 'Solo los repartidores tienen disponibilidad operativa.' });
      return;
    }

    profile.availability = availability;
    profile.availabilityUpdatedAt = new Date().toISOString();
    if (typeof rainGearReady === 'boolean') {
      profile.rainGearReady = rainGearReady;
    }
    saveStore(store, storePath);
    res.json({ profile });
  });

  app.get('/api/riders/:id/public-profile', async (req, res) => {
    const { id } = req.params;
    const resolution = getServerPersistenceResolution();

    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida.' });
        return;
      }
      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida.' });
        return;
      }

      const { data: row, error } = await supabase
        .from('rider_public_profiles')
        .select('profile_id, user_id, display_name, photo_url, vehicle, rain_gear_ready, public_consent, consent_updated_at')
        .eq('profile_id', id)
        .maybeSingle();

      if (error) {
        res.status(403).json({ error: error.message });
        return;
      }
      if (!row) {
        res.status(403).json({
          error:
            'Ficha pública no disponible: el repartidor no otorgó consentimiento o no tenés un envío asignado con él.',
        });
        return;
      }

      const { data: myProfile } = await supabase
        .from('profiles')
        .select('role')
        .eq('user_id', authData.user.id)
        .maybeSingle();
      const allowDraft =
        myProfile?.role === 'admin' || String(row.user_id) === authData.user.id;

      const { data: countData } = await supabase.rpc('get_rider_completed_deliveries', {
        p_profile_id: id,
      });

      const view = buildPublicRiderProfile({
        profile: {
          id: String(row.profile_id),
          name: String(row.display_name),
          role: 'repartidor',
          vehicle: (row.vehicle as VehicleType | undefined) ?? undefined,
          rainGearReady: Boolean(row.rain_gear_ready),
        },
        displayName: String(row.display_name),
        photoUrl: (row.photo_url as string | null) ?? null,
        publicConsent: Boolean(row.public_consent),
        consentUpdatedAt: (row.consent_updated_at as string | null) ?? null,
        realCompletedDeliveries: typeof countData === 'number' ? countData : 0,
        allowDraftForOwner: allowDraft,
      });

      if (!view) {
        res.status(403).json({ error: 'El repartidor no autorizó su ficha pública.' });
        return;
      }

      res.json({ publicProfile: view });
      return;
    }

    const store = ensureStoreFile(storePath);
    const target = store.profiles.find((p) => p.id === id && p.role === 'repartidor');
    if (!target) {
      res.status(404).json({ error: 'Repartidor no encontrado.' });
      return;
    }

    const actorRole = parseRole(req.query.role ?? req.header('x-pilot-role'));
    const actorProfileId =
      typeof req.query.profileId === 'string' && req.query.profileId.trim().length > 0
        ? req.query.profileId.trim()
        : req.header('x-pilot-profile-id')?.trim() || undefined;

    const record = store.riderPublicProfiles?.[id];
    const publicConsent = record?.publicConsent ?? false;
    const access = canViewRiderPublicProfile({
      actorRole,
      actorProfileId,
      targetProfileId: id,
      publicConsent,
      orders: store.orders,
    });

    if (!access.allowed) {
      res.status(403).json({ error: access.reason ?? 'Acceso denegado.' });
      return;
    }

    const allowDraft =
      actorRole === 'admin' || (actorRole === 'repartidor' && actorProfileId === id);
    const view = buildPublicRiderProfile({
      profile: target,
      displayName: record?.displayName ?? target.name,
      photoUrl: record?.photoUrl ?? null,
      publicConsent,
      consentUpdatedAt: record?.consentUpdatedAt ?? null,
      realCompletedDeliveries: countCompletedDeliveriesForRider(store.orders, id),
      allowDraftForOwner: allowDraft,
    });

    if (!view) {
      res.status(403).json({ error: 'El repartidor no autorizó su ficha pública.' });
      return;
    }

    res.json({ publicProfile: view });
  });

  app.put('/api/riders/:id/public-profile', async (req, res) => {
    const { id } = req.params;
    const body = req.body ?? {};
    const validation = validateRiderPublicProfileInput(body);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({ error: validation.errors.join(' ') });
      return;
    }

    const { displayName, photoUrl, publicConsent } = validation.normalized;
    const resolution = getServerPersistenceResolution();

    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida.' });
        return;
      }
      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida.' });
        return;
      }

      const [myProfRes, targetProfRes] = await Promise.all([
        supabase.from('profiles').select('*').eq('user_id', authData.user.id).maybeSingle(),
        supabase.from('profiles').select('*').eq('id', id).maybeSingle(),
      ]);

      if (myProfRes.error || !myProfRes.data) {
        res.status(403).json({ error: 'Perfil autenticado no encontrado.' });
        return;
      }
      if (targetProfRes.error || !targetProfRes.data) {
        res.status(403).json({ error: 'Sin permiso para editar esta ficha o perfil inexistente.' });
        return;
      }

      const actorProfile = mapSupabaseProfileRow(myProfRes.data as Record<string, unknown>);
      const targetProfile = mapSupabaseProfileRow(targetProfRes.data as Record<string, unknown>);
      const authz = canEditRiderPublicProfile({
        actorRole: actorProfile.role,
        actorProfileId: actorProfile.id,
        targetProfile,
      });

      if (!authz.allowed) {
        res.status(403).json({ error: authz.reason });
        return;
      }

      const { data: upserted, error: upsertErr } = await supabase
        .from('rider_public_profiles')
        .upsert(
          {
            profile_id: targetProfile.id,
            user_id: targetProfRes.data.user_id,
            display_name: displayName,
            photo_url: photoUrl,
            vehicle: targetProfile.vehicle ?? null,
            rain_gear_ready: Boolean(targetProfile.rainGearReady),
            public_consent: publicConsent,
          },
          { onConflict: 'profile_id' }
        )
        .select('*')
        .single();

      if (upsertErr || !upserted) {
        res.status(403).json({ error: upsertErr?.message ?? 'No se pudo guardar el consentimiento.' });
        return;
      }

      const { data: countData } = await supabase.rpc('get_rider_completed_deliveries', {
        p_profile_id: id,
      });

      const view = buildPublicRiderProfile({
        profile: targetProfile,
        displayName: String(upserted.display_name),
        photoUrl: (upserted.photo_url as string | null) ?? null,
        publicConsent: Boolean(upserted.public_consent),
        consentUpdatedAt: (upserted.consent_updated_at as string | null) ?? null,
        realCompletedDeliveries: typeof countData === 'number' ? countData : 0,
        allowDraftForOwner: true,
      });

      res.json({ publicProfile: view });
      return;
    }

    const store = ensureStoreFile(storePath);
    const target = store.profiles.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ error: 'Perfil no encontrado.' });
      return;
    }

    const actorRole = parseRole(body.actorRole);
    const actorProfileId =
      typeof body.actorProfileId === 'string' && body.actorProfileId.trim().length > 0
        ? body.actorProfileId.trim()
        : undefined;

    const authz = canEditRiderPublicProfile({
      actorRole,
      actorProfileId,
      targetProfile: target,
    });
    if (!authz.allowed) {
      res.status(403).json({ error: authz.reason });
      return;
    }

    const now = new Date().toISOString();
    const prev = store.riderPublicProfiles?.[id];
    const consentChanged = !prev || prev.publicConsent !== publicConsent;
    if (!store.riderPublicProfiles) {
      store.riderPublicProfiles = {};
    }

    store.riderPublicProfiles[id] = {
      profileId: id,
      displayName,
      photoUrl,
      publicConsent,
      consentUpdatedAt: consentChanged ? now : prev.consentUpdatedAt,
      updatedAt: now,
    };
    saveStore(store, storePath);

    const view = buildPublicRiderProfile({
      profile: target,
      displayName,
      photoUrl,
      publicConsent,
      consentUpdatedAt: store.riderPublicProfiles[id].consentUpdatedAt,
      realCompletedDeliveries: countCompletedDeliveriesForRider(store.orders, id),
      allowDraftForOwner: true,
    });

    res.json({ publicProfile: view });
  });

  app.delete('/api/profiles/:id', async (req, res) => {
    const { id } = req.params;
    const resolution = getServerPersistenceResolution();

    if (resolution.mode === 'supabase') {
      res.status(403).json({
        error: 'En Supabase los perfiles se desactivan bajo auditoría; no se borran desde el cliente.',
      });
      return;
    }

    const store = ensureStoreFile(storePath);
    const idx = store.profiles.findIndex((p) => p.id === id);
    if (idx === -1) {
      res.status(404).json({ error: 'Perfil no encontrado.' });
      return;
    }

    const hasActiveOrders = store.orders.some(
      (o) =>
        (o.requesterId === id || o.assignedRiderId === id) &&
        !['entregado', 'cancelado'].includes(o.status)
    );
    if (hasActiveOrders) {
      res.status(409).json({
        error: 'No se puede eliminar un perfil con envíos activos en curso.',
      });
      return;
    }

    store.profiles.splice(idx, 1);
    if (store.riderPublicProfiles && store.riderPublicProfiles[id]) {
      delete store.riderPublicProfiles[id];
    }
    if (store.riderLocations && store.riderLocations[id]) {
      delete store.riderLocations[id];
    }
    saveStore(store, storePath);
    res.json({ ok: true });
  });

  app.post('/api/orders', async (req, res) => {
    const body = req.body ?? {};
    const validation = validateCreateOrderInput(body);
    if (!validation.valid) {
      res.status(400).json({ error: validation.errors.join(' ') });
      return;
    }

    const resolution = getServerPersistenceResolution();
    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida para crear envíos.' });
        return;
      }
      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida.' });
        return;
      }

      const { data: requesterRow, error: reqErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', body.requesterId)
        .single();

      if (reqErr || !requesterRow) {
        res.status(404).json({ error: 'Perfil solicitante no encontrado o sin permiso.' });
        return;
      }
      if (requesterRow.role === 'repartidor') {
        res.status(400).json({ error: 'Un repartidor no puede figurar como solicitante.' });
        return;
      }

      const urgency: OrderUrgency = body.urgency === 'urgente' ? 'urgente' : 'normal';
      const weatherCondition: WeatherCondition =
        body.weatherCondition === 'lluvia_ligera' || body.weatherCondition === 'tormenta'
          ? body.weatherCondition
          : 'despejado';

      const { data: orderRow, error: orderErr } = await supabase
        .from('orders')
        .insert({
          requester_profile_id: requesterRow.id,
          requester_user_id: requesterRow.user_id,
          requester_name: requesterRow.name,
          requester_role: requesterRow.role,
          pickup_address: String(body.pickupAddress).trim(),
          dropoff_address: String(body.dropoffAddress).trim(),
          package_description: String(body.packageDescription).trim(),
          urgency,
          weather_condition: weatherCondition,
          notes: typeof body.notes === 'string' ? body.notes.trim() : '',
          status: 'pendiente',
        })
        .select('*')
        .single();

      if (orderErr || !orderRow) {
        res.status(403).json({ error: orderErr?.message ?? 'No se pudo crear el envío.' });
        return;
      }

      const { data: eventRow } = await supabase
        .from('order_events')
        .insert({
          order_id: orderRow.id,
          event_type: 'creacion',
          to_status: 'pendiente',
          actor_user_id: authData.user.id,
          actor_role: requesterRow.role,
          actor_name: requesterRow.name,
          note: `Envío creado (${urgency === 'urgente' ? 'urgente' : 'normal'}).`,
        })
        .select('*')
        .single();

      const events: OrderEvent[] = eventRow
        ? [
            {
              id: String(eventRow.id),
              timestamp: String(eventRow.timestamp),
              type: 'creacion',
              toStatus: 'pendiente',
              actorRole: parseRole(eventRow.actor_role),
              actorName: String(eventRow.actor_name),
              note: String(eventRow.note),
            },
          ]
        : [];

      res.status(201).json({
        order: mapSupabaseOrderRow(orderRow as Record<string, unknown>, events),
      });
      return;
    }

    const store = ensureStoreFile(storePath);
    const requester = store.profiles.find((p) => p.id === body.requesterId);
    if (!requester) {
      res.status(404).json({ error: 'El comercio o emprendedor solicitante no existe.' });
      return;
    }
    if (requester.role === 'repartidor') {
      res.status(400).json({ error: 'Un repartidor no puede figurar como comercio solicitante.' });
      return;
    }

    const now = new Date().toISOString();
    const code = `DP-${String(store.nextOrderSeq).padStart(4, '0')}`;
    store.nextOrderSeq += 1;

    const urgency: OrderUrgency = body.urgency === 'urgente' ? 'urgente' : 'normal';
    const weatherCondition: WeatherCondition =
      body.weatherCondition === 'lluvia_ligera' || body.weatherCondition === 'tormenta'
        ? body.weatherCondition
        : store.weatherReport?.condition ?? 'despejado';

    const order: DeliveryOrder = {
      id: `ord-${crypto.randomUUID().slice(0, 8)}`,
      code,
      requesterId: requester.id,
      requesterName: requester.name,
      requesterRole: requester.role as 'comercio' | 'emprendedor' | 'admin',
      pickupAddress: String(body.pickupAddress).trim(),
      dropoffAddress: String(body.dropoffAddress).trim(),
      packageDescription: String(body.packageDescription).trim(),
      urgency,
      weatherCondition,
      notes: typeof body.notes === 'string' ? body.notes.trim() : '',
      status: 'pendiente',
      assignedRiderId: null,
      assignedRiderName: null,
      isSandboxTest: Boolean(requester.isSandboxTest),
      createdAt: now,
      updatedAt: now,
      events: [
        {
          id: `evt-${crypto.randomUUID().slice(0, 8)}`,
          timestamp: now,
          type: 'creacion',
          toStatus: 'pendiente',
          actorRole: requester.role,
          actorName: requester.name,
          note: `Envío creado (${urgency === 'urgente' ? 'urgente' : 'normal'}).`,
        },
      ],
    };

    store.orders.unshift(order);
    saveStore(store, storePath);
    res.status(201).json({ order });
  });

  app.post('/api/orders/:id/assign', async (req, res) => {
    const { id } = req.params;
    const { riderId, actorRole, actorName, note } = req.body ?? {};
    const resolution = getServerPersistenceResolution();

    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida.' });
        return;
      }
      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida.' });
        return;
      }

      const { data: riderRow, error: riderErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', riderId)
        .eq('role', 'repartidor')
        .single();

      if (riderErr || !riderRow) {
        res.status(404).json({ error: 'Repartidor no encontrado o sin permisos.' });
        return;
      }

      const { data: currentOrder, error: curErr } = await supabase
        .from('orders')
        .select('*')
        .eq('id', id)
        .single();

      if (curErr || !currentOrder) {
        res.status(404).json({ error: 'Envío no encontrado.' });
        return;
      }

      const { data: updatedOrder, error: updErr } = await supabase
        .from('orders')
        .update({
          assigned_rider_profile_id: riderRow.id,
          assigned_rider_user_id: riderRow.user_id,
          assigned_rider_name: riderRow.name,
          status: 'asignado',
        })
        .eq('id', id)
        .select('*')
        .single();

      if (updErr || !updatedOrder) {
        res.status(403).json({ error: updErr?.message ?? 'No se pudo asignar el envío.' });
        return;
      }

      await supabase.from('order_events').insert({
        order_id: id,
        event_type: 'asignacion',
        from_status: currentOrder.status,
        to_status: 'asignado',
        actor_user_id: authData.user.id,
        actor_role: 'admin',
        actor_name: typeof actorName === 'string' && actorName.trim() ? actorName.trim() : 'Operación',
        note:
          typeof note === 'string' && note.trim()
            ? note.trim()
            : `Asignado a ${riderRow.name} (${riderRow.vehicle ?? 'repartidor'}).`,
      });

      res.json({ order: mapSupabaseOrderRow(updatedOrder as Record<string, unknown>, []) });
      return;
    }

    const role = parseRole(actorRole);
    if (role !== 'admin') {
      res.status(403).json({
        error: 'Solo Operación puede asignar o reasignar repartidores en este piloto.',
      });
      return;
    }

    const store = ensureStoreFile(storePath);
    const order = store.orders.find((o) => o.id === id);
    if (!order) {
      res.status(404).json({ error: 'Envío no encontrado.' });
      return;
    }
    if (!['pendiente', 'asignado', 'con_reclamo'].includes(order.status)) {
      res.status(400).json({
        error: 'Solo se puede asignar o reasignar un envío pendiente, asignado o con reclamo.',
      });
      return;
    }

    const rider = store.profiles.find((p) => p.id === riderId && p.role === 'repartidor');
    if (!rider) {
      res.status(404).json({ error: 'Repartidor seleccionado no encontrado.' });
      return;
    }

    const now = new Date().toISOString();
    const prevStatus = order.status;
    order.assignedRiderId = rider.id;
    order.assignedRiderName = rider.name;
    order.status = 'asignado';
    order.updatedAt = now;
    order.events.push({
      id: `evt-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: now,
      type: 'asignacion',
      fromStatus: prevStatus,
      toStatus: 'asignado',
      actorRole: 'admin',
      actorName: typeof actorName === 'string' && actorName.trim() ? actorName.trim() : 'Operación',
      note:
        typeof note === 'string' && note.trim()
          ? note.trim()
          : `Asignado a ${rider.name} (${rider.vehicle ?? 'repartidor'}).`,
    });

    saveStore(store, storePath);
    res.json({ order });
  });

  app.post('/api/orders/:id/transition', async (req, res) => {
    const { id } = req.params;
    const { toStatus, actorRole, actorProfileId, actorName, note, delayMinutes } = req.body ?? {};
    const resolution = getServerPersistenceResolution();

    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida.' });
        return;
      }
      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida.' });
        return;
      }

      const { data: myProfile, error: profErr } = await supabase
        .from('profiles')
        .select('*')
        .eq('user_id', authData.user.id)
        .single();
      if (profErr || !myProfile) {
        res.status(403).json({ error: 'Perfil autenticado no encontrado.' });
        return;
      }

      const { data: currentOrder, error: curErr } = await supabase
        .from('orders')
        .select('*')
        .eq('id', id)
        .single();
      if (curErr || !currentOrder) {
        res.status(404).json({ error: 'Envío no encontrado.' });
        return;
      }

      const realRole = parseRole(myProfile.role);
      const check = canRoleTransitionOrder({
        actorRole: realRole,
        actorProfileId: String(myProfile.id),
        order: {
          status: currentOrder.status as OrderStatus,
          requesterId: String(currentOrder.requester_profile_id),
          assignedRiderId: (currentOrder.assigned_rider_profile_id as string | null) ?? null,
        },
        toStatus: toStatus as OrderStatus,
        note: typeof note === 'string' ? note : undefined,
      });

      if (!check.allowed) {
        res.status(403).json({ error: check.reason });
        return;
      }

      const updateFields: Record<string, unknown> = { status: toStatus };
      if (typeof delayMinutes === 'number' && delayMinutes > 0) {
        updateFields.delay_minutes = delayMinutes;
      }
      if (toStatus === 'con_reclamo' || toStatus === 'cancelado') {
        updateFields.incident_reason = String(note).trim();
      }

      const { data: updatedOrder, error: updErr } = await supabase
        .from('orders')
        .update(updateFields)
        .eq('id', id)
        .select('*')
        .single();

      if (updErr || !updatedOrder) {
        res.status(403).json({ error: updErr?.message ?? 'No se pudo actualizar el estado.' });
        return;
      }

      await supabase.from('order_events').insert({
        order_id: id,
        event_type: toStatus === 'con_reclamo' ? 'incidente' : 'estado',
        from_status: currentOrder.status,
        to_status: toStatus,
        actor_user_id: authData.user.id,
        actor_role: realRole,
        actor_name: String(myProfile.name),
        note:
          typeof note === 'string' && note.trim()
            ? note.trim()
            : `Estado actualizado de ${currentOrder.status} a ${toStatus}.`,
      });

      if (
        (toStatus === 'entregado' || toStatus === 'cancelado') &&
        currentOrder.assigned_rider_user_id === authData.user.id
      ) {
        await supabase
          .from('rider_locations')
          .update({
            tracking_active: false,
            active_order_id: null,
            recorded_at: new Date().toISOString(),
          })
          .eq('rider_user_id', authData.user.id)
          .eq('active_order_id', id);
      }

      res.json({ order: mapSupabaseOrderRow(updatedOrder as Record<string, unknown>, []) });
      return;
    }

    const store = ensureStoreFile(storePath);
    const order = store.orders.find((o) => o.id === id);
    if (!order) {
      res.status(404).json({ error: 'Envío no encontrado.' });
      return;
    }

    const role = parseRole(actorRole);
    const check = canRoleTransitionOrder({
      actorRole: role,
      actorProfileId: typeof actorProfileId === 'string' ? actorProfileId : undefined,
      order,
      toStatus: toStatus as OrderStatus,
      note: typeof note === 'string' ? note : undefined,
    });

    if (!check.allowed) {
      res.status(403).json({ error: check.reason });
      return;
    }

    const now = new Date().toISOString();
    const prevStatus = order.status;
    order.status = toStatus as OrderStatus;
    order.updatedAt = now;

    if (typeof delayMinutes === 'number' && delayMinutes > 0) {
      order.delayMinutes = delayMinutes;
    }
    if (toStatus === 'con_reclamo' || toStatus === 'cancelado') {
      order.incidentReason = String(note).trim();
    }

    const resolvedActorName =
      typeof actorName === 'string' && actorName.trim()
        ? actorName.trim()
        : role === 'admin'
          ? 'Operación'
          : role;

    order.events.push({
      id: `evt-${crypto.randomUUID().slice(0, 8)}`,
      timestamp: now,
      type: toStatus === 'con_reclamo' ? 'incidente' : 'estado',
      fromStatus: prevStatus,
      toStatus: toStatus as OrderStatus,
      actorRole: role,
      actorName: resolvedActorName,
      note:
        typeof note === 'string' && note.trim()
          ? note.trim()
          : `Estado actualizado de ${prevStatus} a ${toStatus}.`,
    });

    if (
      (toStatus === 'entregado' || toStatus === 'cancelado') &&
      order.assignedRiderId &&
      store.riderLocations?.[order.assignedRiderId]?.activeOrderId === id
    ) {
      store.riderLocations[order.assignedRiderId] = {
        ...store.riderLocations[order.assignedRiderId],
        trackingActive: false,
        activeOrderId: null,
        recordedAt: now,
      };
    }

    saveStore(store, storePath);
    res.json({ order });
  });

  app.get('/api/weather', async (_req, res) => {
    const liveWeather = await weatherFetcher();
    res.json(liveWeather);
  });

  app.post('/api/weather', async (req, res) => {
    const { condition, note, actorRole, actorName } = req.body ?? {};
    if (!['despejado', 'lluvia_ligera', 'tormenta'].includes(condition)) {
      res.status(400).json({ error: 'Condición climática inválida.' });
      return;
    }

    const resolution = getServerPersistenceResolution();
    if (resolution.mode === 'supabase') {
      const token = extractBearerToken(req);
      if (!token) {
        res.status(401).json({ error: 'Sesión requerida.' });
        return;
      }
      const supabase = createUserScopedSupabaseClient(token);
      const { data: authData, error: authErr } = await supabase.auth.getUser();
      if (authErr || !authData.user) {
        res.status(401).json({ error: 'Sesión inválida.' });
        return;
      }

      const { data, error } = await supabase
        .from('weather_observations')
        .insert({
          zone: 'Villa Cabello, Posadas',
          condition,
          source: 'Declaración manual de Operación',
          note: typeof note === 'string' ? note.trim() : '',
          updated_by_user_id: authData.user.id,
        })
        .select('*')
        .single();

      if (error || !data) {
        res.status(403).json({ error: error?.message ?? 'Solo Operación puede actualizar clima.' });
        return;
      }

      res.json({
        weatherReport: {
          condition: data.condition as WeatherCondition,
          note: String(data.note ?? ''),
          updatedAt: String(data.observed_at),
          updatedBy: String(data.source),
        },
      });
      return;
    }

    if (parseRole(actorRole) !== 'admin') {
      res.status(403).json({ error: 'Solo Operación puede actualizar la observación climática.' });
      return;
    }

    const store = ensureStoreFile(storePath);
    store.weatherReport = {
      condition: condition as WeatherCondition,
      note: typeof note === 'string' ? note.trim() : '',
      updatedAt: new Date().toISOString(),
      updatedBy: typeof actorName === 'string' && actorName.trim() ? actorName.trim() : 'Operación',
    };
    saveStore(store, storePath);
    res.json({ weatherReport: store.weatherReport });
  });

  app.post('/api/sandbox/seed', (_req, res) => {
    const resolution = getServerPersistenceResolution();
    if (resolution.mode !== 'local_dev') {
      res.status(403).json({
        error: 'Los datos de prueba aislados solo están habilitados en desarrollo local.',
      });
      return;
    }

    const store = ensureStoreFile(storePath);
    const alreadySeeded = store.profiles.some((p) => p.isSandboxTest);
    if (alreadySeeded) {
      res.json({ ok: true, message: 'Los datos de prueba aislados ya están cargados.' });
      return;
    }

    const now = new Date().toISOString();
    const testProfiles: PilotProfile[] = [
      {
        id: 'test-com-1',
        name: 'Despensa San Marcos (Prueba)',
        role: 'comercio',
        phone: '3764-000101',
        zone: 'Chacra 149 · Av. López y Planes',
        active: true,
        isSandboxTest: true,
        createdAt: now,
      },
      {
        id: 'test-emp-1',
        name: 'Pastelería Misiones (Prueba)',
        role: 'emprendedor',
        phone: '3764-000102',
        zone: 'Chacra 148 · Villa Cabello',
        active: true,
        isSandboxTest: true,
        createdAt: now,
      },
      {
        id: 'test-rep-1',
        name: 'Lucas Fernández (Prueba)',
        role: 'repartidor',
        phone: '3764-000201',
        zone: 'Villa Cabello Oeste',
        vehicle: 'moto',
        rainGearReady: true,
        availability: 'disponible',
        availabilityUpdatedAt: now,
        active: true,
        isSandboxTest: true,
        createdAt: now,
      },
      {
        id: 'test-rep-2',
        name: 'Camila Benítez (Prueba)',
        role: 'repartidor',
        phone: '3764-000202',
        zone: 'Av. Tambor de Tacuarí',
        vehicle: 'auto',
        rainGearReady: true,
        availability: 'disponible',
        availabilityUpdatedAt: now,
        active: true,
        isSandboxTest: true,
        createdAt: now,
      },
      {
        id: 'test-rep-3',
        name: 'Nahuel Gómez (Prueba)',
        role: 'repartidor',
        phone: '3764-000203',
        zone: 'Chacra 150',
        vehicle: 'bici',
        rainGearReady: false,
        availability: 'pausado',
        availabilityUpdatedAt: now,
        active: true,
        isSandboxTest: true,
        createdAt: now,
      },
    ];

    const seq1 = `DP-${String(store.nextOrderSeq).padStart(4, '0')}`;
    store.nextOrderSeq += 1;
    const seq2 = `DP-${String(store.nextOrderSeq).padStart(4, '0')}`;
    store.nextOrderSeq += 1;

    const testOrders: DeliveryOrder[] = [
      {
        id: 'test-ord-1',
        code: seq1,
        requesterId: 'test-com-1',
        requesterName: 'Despensa San Marcos (Prueba)',
        requesterRole: 'comercio',
        pickupAddress: 'Av. López y Planes 5420, Chacra 149',
        dropoffAddress: 'Calle Eva Perón 2140, Chacra 147',
        packageDescription: '2 bolsas de compras de almacén (frágil: huevos)',
        urgency: 'urgente',
        weatherCondition: store.weatherReport?.condition ?? 'despejado',
        notes: 'Tocar timbre negro en el portón.',
        status: 'pendiente',
        assignedRiderId: null,
        assignedRiderName: null,
        isSandboxTest: true,
        createdAt: now,
        updatedAt: now,
        events: [
          {
            id: 'test-evt-1',
            timestamp: now,
            type: 'creacion',
            toStatus: 'pendiente',
            actorRole: 'comercio',
            actorName: 'Despensa San Marcos (Prueba)',
            note: 'Envío de prueba creado para validar asignación.',
          },
        ],
      },
      {
        id: 'test-ord-2',
        code: seq2,
        requesterId: 'test-emp-1',
        requesterName: 'Pastelería Misiones (Prueba)',
        requesterRole: 'emprendedor',
        pickupAddress: 'Chacra 148, Torre 4 PB',
        dropoffAddress: 'Av. Kolping 1890, Posadas',
        packageDescription: 'Caja con 12 chipás y budín artesanal',
        urgency: 'normal',
        weatherCondition: store.weatherReport?.condition ?? 'despejado',
        notes: 'Mantener caja horizontal.',
        status: 'asignado',
        assignedRiderId: 'test-rep-1',
        assignedRiderName: 'Lucas Fernández (Prueba)',
        isSandboxTest: true,
        createdAt: now,
        updatedAt: now,
        events: [
          {
            id: 'test-evt-2',
            timestamp: now,
            type: 'creacion',
            toStatus: 'pendiente',
            actorRole: 'emprendedor',
            actorName: 'Pastelería Misiones (Prueba)',
            note: 'Envío de prueba creado.',
          },
          {
            id: 'test-evt-3',
            timestamp: now,
            type: 'asignacion',
            fromStatus: 'pendiente',
            toStatus: 'asignado',
            actorRole: 'admin',
            actorName: 'Operación',
            note: 'Asignado a Lucas Fernández (Prueba).',
          },
        ],
      },
    ];

    store.profiles.push(...testProfiles);
    store.orders.unshift(...testOrders);
    saveStore(store, storePath);
    res.status(201).json({ ok: true });
  });

  app.post('/api/sandbox/clear', (_req, res) => {
    const resolution = getServerPersistenceResolution();
    if (resolution.mode !== 'local_dev') {
      res.status(403).json({
        error: 'Operación disponible solo en desarrollo local.',
      });
      return;
    }

    const store = ensureStoreFile(storePath);
    store.profiles = store.profiles.filter((p) => !p.isSandboxTest);
    store.orders = store.orders.filter((o) => !o.isSandboxTest);
    saveStore(store, storePath);
    res.json({ ok: true });
  });

  // --- MODO DE EVALUACIÓN TTS (aislado del flujo operativo, solo admin/operador) ---
  app.get('/api/tts/status', async (req, res) => {
    const auth = await requireAdminForTts(req, res);
    if (!auth.ok) return;

    res.json({
      providers: ttsRegistry.listProviders().map((p) => p.getConfigStatus()),
      metrics: ttsRegistry.getMetrics(),
      externalProbeNotice:
        'Ronda 1 recomendada: comparar Gemini TTS directo, ElevenLabs directo y VozSur (tts-delivery.onrender.com) como referencia aparte (usa Gemini 3.8 Flash TTS y 7 voces femeninas). Chatterbox queda para Ronda 2 cuando exista instancia propia.',
    });
  });

  app.get('/api/tts/elevenlabs/voices', async (req, res) => {
    const auth = await requireAdminForTts(req, res);
    if (!auth.ok) return;

    const apiKey = (process.env.ELEVENLABS_API_KEY ?? '').trim();
    if (!apiKey) {
      res.status(400).json({ error: 'ELEVENLABS_API_KEY no está configurada en el servidor.' });
      return;
    }

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) {
        controller.abort();
      }
    };
    res.on('close', onClose);

    try {
      const voices = await fetchElevenLabsAccountVoices(apiKey, controller.signal);
      res.json({ voices });
    } catch (err) {
      res.status(502).json({ error: sanitizeProviderErrorMessage(err) });
    } finally {
      res.off('close', onClose);
    }
  });

  app.post('/api/tts/evaluate', async (req, res) => {
    const auth = await requireAdminForTts(req, res);
    if (!auth.ok) return;

    const validation = validateTtsEvaluateInput(req.body);
    if (!validation.valid || !validation.normalized) {
      res.status(400).json({ error: validation.errors.join(' ') });
      return;
    }

    const rateCheck = ttsRateLimiter.check(auth.userKey);
    if (!rateCheck.allowed) {
      res.setHeader('Retry-After', String(rateCheck.retryAfterSeconds));
      res.status(429).json({
        error: `Límite de evaluación alcanzado (máximo 15 pruebas cada 10 minutos). Reintentá en ${rateCheck.retryAfterSeconds}s.`,
      });
      return;
    }

    const provider = ttsRegistry.getProvider(validation.normalized.provider);
    if (!provider) {
      res.status(400).json({ error: 'Proveedor TTS no soportado.' });
      return;
    }

    const controller = new AbortController();
    const onClose = () => {
      if (!res.writableFinished) {
        controller.abort();
      }
    };
    res.on('close', onClose);

    try {
      const result = await provider.synthesize(
        {
          persona: validation.normalized.persona,
          text: validation.normalized.text,
          comparisonMode: validation.normalized.comparisonMode,
          modelOverride: validation.normalized.modelOverride,
          voiceIdOverride: validation.normalized.voiceIdOverride,
        },
        controller.signal
      );

      ttsRegistry.recordMetric(result);
      res.json({ result });
    } finally {
      res.off('close', onClose);
    }
  });

  // Rutas /api inexistentes: responder JSON 404 en vez de caer en el catch-all
  // del SPA (antes devolvía index.html con 200 y rompía el parseo del cliente).
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: `Endpoint no encontrado: ${req.method} /api${req.path}`,
    });
  });

  // Frontend: en desarrollo lo sirve Vite; en producción, el build de dist/.
  // El servido de dist/ NO depende de enableVite (antes quedaba inactivo en producción
  // y la app devolvía 404 en la raíz).
  const distDir = path.resolve(process.cwd(), 'dist');
  const hasBuild = fs.existsSync(path.join(distDir, 'index.html'));

  if (enableVite && process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (hasBuild) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const isMainEntry =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isMainEntry) {
  const port = Number(process.env.PORT ?? 3000);
  createAppServer().then((app) => {
    app.listen(port, '0.0.0.0', () => {
      const resolution = getServerPersistenceResolution();
      console.log(
        `Delivery Plus escuchando en http://0.0.0.0:${port} (modo: ${resolution.mode})`
      );
    });
  });
}
