export type UserRole = 'admin' | 'comercio' | 'emprendedor' | 'repartidor';

export type RiderAvailability = 'disponible' | 'ocupado' | 'pausado' | 'desconectado';

export type OrderStatus =
  | 'pendiente'
  | 'asignado'
  | 'en_camino_retiro'
  | 'retirado'
  | 'en_camino_entrega'
  | 'entregado'
  | 'cancelado'
  | 'con_reclamo';

export type OrderUrgency = 'normal' | 'urgente';

export type WeatherCondition = 'despejado' | 'lluvia_ligera' | 'tormenta';

export type VehicleType = 'moto' | 'bici' | 'auto' | 'pie';

export interface PilotProfile {
  id: string;
  name: string;
  role: UserRole;
  phone: string;
  zone: string;
  vehicle?: VehicleType;
  rainGearReady?: boolean;
  availability?: RiderAvailability;
  availabilityUpdatedAt?: string | null;
  active: boolean;
  isSandboxTest?: boolean;
  createdAt: string;
}

export interface OrderEvent {
  id: string;
  timestamp: string;
  type: 'creacion' | 'asignacion' | 'estado' | 'demora' | 'incidente' | 'resolucion';
  fromStatus?: OrderStatus;
  toStatus?: OrderStatus;
  actorRole: UserRole;
  actorName: string;
  note: string;
}

export interface DeliveryOrder {
  id: string;
  code: string;
  requesterId: string;
  requesterName: string;
  requesterRole: 'comercio' | 'emprendedor' | 'admin';
  pickupAddress: string;
  dropoffAddress: string;
  packageDescription: string;
  urgency: OrderUrgency;
  weatherCondition: WeatherCondition;
  notes: string;
  status: OrderStatus;
  assignedRiderId?: string | null;
  assignedRiderName?: string | null;
  delayMinutes?: number;
  incidentReason?: string | null;
  isSandboxTest?: boolean;
  createdAt: string;
  updatedAt: string;
  events: OrderEvent[];
}

export interface WeatherReport {
  condition: WeatherCondition;
  note: string;
  updatedAt: string;
  updatedBy: string;
}

export interface PilotMetrics {
  totalProfiles: number;
  ridersAvailable: number;
  ridersTotal: number;
  businessesTotal: number;
  entrepreneursTotal: number;
  ordersTotal: number;
  ordersPending: number;
  ordersInProgress: number;
  ordersDelivered: number;
  ordersIncidents: number;
  ordersCancelled: number;
  sandboxCount: number;
}

export const ROLE_LABELS: Record<UserRole, string> = {
  admin: 'Operación',
  comercio: 'Comercio',
  emprendedor: 'Emprendedor',
  repartidor: 'Repartidor',
};

export const STATUS_LABELS: Record<OrderStatus, string> = {
  pendiente: 'Pendiente de asignación',
  asignado: 'Asignado a repartidor',
  en_camino_retiro: 'En camino al retiro',
  retirado: 'Paquete retirado',
  en_camino_entrega: 'En camino a entrega',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
  con_reclamo: 'Demora o reclamo',
};

export const AVAILABILITY_LABELS: Record<RiderAvailability, string> = {
  disponible: 'Disponible',
  ocupado: 'En reparto',
  pausado: 'En pausa',
  desconectado: 'Desconectado',
};

export const WEATHER_LABELS: Record<WeatherCondition, string> = {
  despejado: 'Despejado',
  lluvia_ligera: 'Lluvia ligera',
  tormenta: 'Tormenta / alerta',
};

export const VEHICLE_LABELS: Record<VehicleType, string> = {
  moto: 'Moto',
  bici: 'Bicicleta',
  auto: 'Auto',
  pie: 'A pie',
};

export const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  pendiente: ['asignado', 'cancelado'],
  asignado: ['en_camino_retiro', 'pendiente', 'cancelado', 'con_reclamo'],
  en_camino_retiro: ['retirado', 'con_reclamo', 'cancelado'],
  retirado: ['en_camino_entrega', 'con_reclamo'],
  en_camino_entrega: ['entregado', 'con_reclamo'],
  entregado: ['con_reclamo'],
  cancelado: [],
  con_reclamo: ['asignado', 'en_camino_entrega', 'entregado', 'cancelado'],
};

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateCreateProfileInput(input: {
  name?: string;
  role?: string;
  phone?: string;
  zone?: string;
}): ValidationResult {
  const errors: string[] = [];
  if (!input.name || input.name.trim().length < 2) {
    errors.push('Ingresá un nombre válido (al menos 2 caracteres).');
  }
  if (!input.role || !['admin', 'comercio', 'emprendedor', 'repartidor'].includes(input.role)) {
    errors.push('Seleccioná un rol válido del piloto.');
  }
  if (!input.phone || input.phone.trim().length < 6) {
    errors.push('Ingresá un teléfono de contacto válido.');
  }
  if (!input.zone || input.zone.trim().length < 3) {
    errors.push('Indicá la zona o dirección de referencia en Villa Cabello / Posadas.');
  }
  return { valid: errors.length === 0, errors };
}

export function validateCreateOrderInput(input: {
  requesterId?: string;
  pickupAddress?: string;
  dropoffAddress?: string;
  packageDescription?: string;
}): ValidationResult {
  const errors: string[] = [];
  if (!input.requesterId || input.requesterId.trim().length === 0) {
    errors.push('Seleccioná el comercio o emprendedor que solicita el envío.');
  }
  if (!input.pickupAddress || input.pickupAddress.trim().length < 4) {
    errors.push('Ingresá la dirección de retiro.');
  }
  if (!input.dropoffAddress || input.dropoffAddress.trim().length < 4) {
    errors.push('Ingresá la dirección de entrega.');
  }
  if (!input.packageDescription || input.packageDescription.trim().length < 3) {
    errors.push('Describí qué se envía para orientar al repartidor.');
  }
  return { valid: errors.length === 0, errors };
}

export function canRoleTransitionOrder(params: {
  actorRole: UserRole;
  actorProfileId?: string;
  order: Pick<DeliveryOrder, 'status' | 'requesterId' | 'assignedRiderId'>;
  toStatus: OrderStatus;
  note?: string;
}): { allowed: boolean; reason?: string } {
  const { actorRole, actorProfileId, order, toStatus, note } = params;

  const allowedNext = ALLOWED_TRANSITIONS[order.status] ?? [];
  if (!allowedNext.includes(toStatus)) {
    return {
      allowed: false,
      reason: `No se puede pasar un envío de "${STATUS_LABELS[order.status]}" a "${STATUS_LABELS[toStatus]}".`,
    };
  }

  if ((toStatus === 'cancelado' || toStatus === 'con_reclamo') && (!note || note.trim().length < 4)) {
    return {
      allowed: false,
      reason: 'Indicá un motivo claro (al menos 4 caracteres) para registrar la cancelación o el reclamo.',
    };
  }

  if (actorRole === 'admin') {
    return { allowed: true };
  }

  if (actorRole === 'repartidor') {
    if (!actorProfileId || order.assignedRiderId !== actorProfileId) {
      return {
        allowed: false,
        reason: 'Solo el repartidor asignado puede actualizar este envío.',
      };
    }
    const riderAllowedTargets: OrderStatus[] = [
      'en_camino_retiro',
      'retirado',
      'en_camino_entrega',
      'entregado',
      'con_reclamo',
    ];
    if (!riderAllowedTargets.includes(toStatus)) {
      return {
        allowed: false,
        reason: 'El perfil repartidor no tiene permiso para realizar esta transición.',
      };
    }
    return { allowed: true };
  }

  if (actorRole === 'comercio' || actorRole === 'emprendedor') {
    if (!actorProfileId || order.requesterId !== actorProfileId) {
      return {
        allowed: false,
        reason: 'Solo podés gestionar envíos creados por tu propio perfil.',
      };
    }
    if (toStatus === 'cancelado' && (order.status === 'pendiente' || order.status === 'asignado')) {
      return { allowed: true };
    }
    if (toStatus === 'con_reclamo' && (order.status === 'en_camino_entrega' || order.status === 'entregado')) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: 'Como solicitante solo podés cancelar envíos sin retirar o reportar un reclamo en entrega.',
    };
  }

  return { allowed: false, reason: 'Rol sin permisos para esta acción.' };
}

export function filterOrdersForRole(
  orders: DeliveryOrder[],
  role: UserRole,
  profileId?: string
): DeliveryOrder[] {
  if (role === 'admin') {
    return orders;
  }
  if (!profileId) {
    return [];
  }
  if (role === 'repartidor') {
    return orders.filter((o) => o.assignedRiderId === profileId);
  }
  return orders.filter((o) => o.requesterId === profileId);
}

export function recommendBestRider(
  profiles: PilotProfile[],
  urgency: OrderUrgency,
  weather: WeatherCondition
): { rider: PilotProfile; reason: string } | null {
  const availableRiders = profiles.filter(
    (p) => p.role === 'repartidor' && p.active && p.availability === 'disponible'
  );
  if (availableRiders.length === 0) {
    return null;
  }

  const scored = availableRiders.map((rider) => {
    let score = 0;
    const reasons: string[] = [];

    if (weather === 'tormenta' || weather === 'lluvia_ligera') {
      if (rider.vehicle === 'auto') {
        score += 40;
        reasons.push('vehículo cerrado ante lluvia');
      } else if (rider.rainGearReady) {
        score += 25;
        reasons.push('equipo de lluvia listo');
      } else if (rider.vehicle === 'moto') {
        score += 10;
      }
    } else {
      if (rider.vehicle === 'moto') {
        score += 25;
        reasons.push('moto ágil en el barrio');
      } else if (rider.vehicle === 'bici') {
        score += 15;
      } else if (rider.vehicle === 'auto') {
        score += 15;
      }
    }

    if (urgency === 'urgente' && (rider.vehicle === 'moto' || rider.vehicle === 'auto')) {
      score += 15;
      reasons.push('respuesta rápida para urgencia');
    }

    return { rider, score, reasons };
  });

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  return {
    rider: top.rider,
    reason:
      top.reasons.length > 0
        ? `Sugerido por ${top.reasons.join(' y ')}.`
        : 'Disponible en zona de cobertura.',
  };
}

export function computePilotMetrics(
  profiles: PilotProfile[],
  orders: DeliveryOrder[]
): PilotMetrics {
  const riders = profiles.filter((p) => p.role === 'repartidor' && p.active);
  const inProgressStatuses: OrderStatus[] = [
    'asignado',
    'en_camino_retiro',
    'retirado',
    'en_camino_entrega',
  ];

  return {
    totalProfiles: profiles.length,
    ridersAvailable: riders.filter((r) => r.availability === 'disponible').length,
    ridersTotal: riders.length,
    businessesTotal: profiles.filter((p) => p.role === 'comercio' && p.active).length,
    entrepreneursTotal: profiles.filter((p) => p.role === 'emprendedor' && p.active).length,
    ordersTotal: orders.length,
    ordersPending: orders.filter((o) => o.status === 'pendiente').length,
    ordersInProgress: orders.filter((o) => inProgressStatuses.includes(o.status)).length,
    ordersDelivered: orders.filter((o) => o.status === 'entregado').length,
    ordersIncidents: orders.filter((o) => o.status === 'con_reclamo').length,
    ordersCancelled: orders.filter((o) => o.status === 'cancelado').length,
    sandboxCount:
      profiles.filter((p) => p.isSandboxTest).length +
      orders.filter((o) => o.isSandboxTest).length,
  };
}

export function formatLocalDateTime(isoString?: string | null): string {
  if (!isoString) return 'Sin registro';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Fecha inválida';
  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}
