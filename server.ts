import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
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
  createUserScopedSupabaseClient,
  getServerPersistenceResolution,
} from './src/infrastructure/supabaseServer.ts';

interface PilotStore {
  nextOrderSeq: number;
  profiles: PilotProfile[];
  orders: DeliveryOrder[];
  weatherReport: WeatherReport | null;
}

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'pilot-store.json');

function ensureStoreFile(): PilotStore {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(STORE_PATH)) {
    const initial: PilotStore = {
      nextOrderSeq: 1,
      profiles: [],
      orders: [],
      weatherReport: null,
    };
    fs.writeFileSync(STORE_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  const raw = fs.readFileSync(STORE_PATH, 'utf8');
  return JSON.parse(raw) as PilotStore;
}

function saveStore(store: PilotStore): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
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

export async function createAppServer() {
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

      const [profilesRes, ordersRes, eventsRes, weatherRes] = await Promise.all([
        supabase.from('profiles').select('*').order('created_at', { ascending: true }),
        supabase.from('orders').select('*').order('created_at', { ascending: false }),
        supabase.from('order_events').select('*').order('timestamp', { ascending: true }),
        supabase
          .from('weather_observations')
          .select('*')
          .order('observed_at', { ascending: false })
          .limit(1),
      ]);

      if (profilesRes.error || ordersRes.error || eventsRes.error || weatherRes.error) {
        const msg =
          profilesRes.error?.message ||
          ordersRes.error?.message ||
          eventsRes.error?.message ||
          weatherRes.error?.message ||
          'Error al consultar Supabase.';
        res.status(500).json({ error: msg });
        return;
      }

      const profiles = (profilesRes.data ?? []).map((row) =>
        mapSupabaseProfileRow(row as Record<string, unknown>)
      );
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

      const latestWeather = weatherRes.data?.[0] as Record<string, unknown> | undefined;
      const weatherReport: WeatherReport | null = latestWeather
        ? {
            condition: latestWeather.condition as WeatherCondition,
            note: String(latestWeather.note ?? ''),
            updatedAt: String(latestWeather.observed_at),
            updatedBy: String(latestWeather.source ?? 'Observación'),
          }
        : null;

      res.json({
        profiles,
        orders,
        metrics: computePilotMetrics(profiles, orders),
        weatherReport,
      });
      return;
    }

    // Modo desarrollo local (solo cuando NODE_ENV !== 'production' y Supabase no está configurado)
    const store = ensureStoreFile();
    const role = parseRole(req.query.role);
    const profileId =
      typeof req.query.profileId === 'string' && req.query.profileId.trim().length > 0
        ? req.query.profileId.trim()
        : undefined;

    const visibleOrders = filterOrdersForRole(store.orders, role, profileId);
    const metrics = computePilotMetrics(store.profiles, store.orders);

    res.json({
      profiles: store.profiles,
      orders: visibleOrders,
      metrics,
      weatherReport: store.weatherReport,
    });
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

    const store = ensureStoreFile();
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
    saveStore(store);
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

    const store = ensureStoreFile();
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
    saveStore(store);
    res.json({ profile });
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

    const store = ensureStoreFile();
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
    saveStore(store);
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

    const store = ensureStoreFile();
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
    saveStore(store);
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

    const store = ensureStoreFile();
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

    saveStore(store);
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

      res.json({ order: mapSupabaseOrderRow(updatedOrder as Record<string, unknown>, []) });
      return;
    }

    const store = ensureStoreFile();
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

    saveStore(store);
    res.json({ order });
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

    const store = ensureStoreFile();
    store.weatherReport = {
      condition: condition as WeatherCondition,
      note: typeof note === 'string' ? note.trim() : '',
      updatedAt: new Date().toISOString(),
      updatedBy: typeof actorName === 'string' && actorName.trim() ? actorName.trim() : 'Operación',
    };
    saveStore(store);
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

    const store = ensureStoreFile();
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
    saveStore(store);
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

    const store = ensureStoreFile();
    store.profiles = store.profiles.filter((p) => !p.isSandboxTest);
    store.orders = store.orders.filter((o) => !o.isSandboxTest);
    saveStore(store);
    res.json({ ok: true });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  return app;
}

const port = Number(process.env.PORT ?? 3000);
createAppServer().then((app) => {
  app.listen(port, '0.0.0.0', () => {
    const resolution = getServerPersistenceResolution();
    console.log(
      `Delivery Plus escuchando en http://0.0.0.0:${port} (modo: ${resolution.mode})`
    );
  });
});
