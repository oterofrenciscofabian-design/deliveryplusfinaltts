import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canRoleTransitionOrder,
  computePilotMetrics,
  filterOrdersForRole,
  recommendBestRider,
  validateCreateOrderInput,
  validateCreateProfileInput,
  type DeliveryOrder,
  type PilotProfile,
} from './dispatch';

const sampleProfiles: PilotProfile[] = [
  {
    id: 'p-com-1',
    name: 'Autoservicio Villa Cabello',
    role: 'comercio',
    phone: '3764000001',
    zone: 'Chacra 149, Villa Cabello',
    active: true,
    createdAt: '2026-11-29T10:00:00.000Z',
  },
  {
    id: 'p-rep-1',
    name: 'Lucas Fernández',
    role: 'repartidor',
    phone: '3764000002',
    zone: 'Villa Cabello Oeste',
    vehicle: 'moto',
    rainGearReady: true,
    availability: 'disponible',
    availabilityUpdatedAt: '2026-11-29T10:05:00.000Z',
    active: true,
    createdAt: '2026-11-29T10:00:00.000Z',
  },
  {
    id: 'p-rep-2',
    name: 'Camila Benítez',
    role: 'repartidor',
    phone: '3764000003',
    zone: 'Av. Tambor de Tacuarí',
    vehicle: 'auto',
    rainGearReady: true,
    availability: 'disponible',
    availabilityUpdatedAt: '2026-11-29T10:05:00.000Z',
    active: true,
    createdAt: '2026-11-29T10:00:00.000Z',
  },
];

const baseOrder: DeliveryOrder = {
  id: 'ord-1',
  code: 'DP-0001',
  requesterId: 'p-com-1',
  requesterName: 'Autoservicio Villa Cabello',
  requesterRole: 'comercio',
  pickupAddress: 'Av. López y Planes 5400',
  dropoffAddress: 'Chacra 148 Casa 12',
  packageDescription: 'Bolsa de almacén',
  urgency: 'normal',
  weatherCondition: 'despejado',
  notes: '',
  status: 'asignado',
  assignedRiderId: 'p-rep-1',
  assignedRiderName: 'Lucas Fernández',
  createdAt: '2026-11-29T10:10:00.000Z',
  updatedAt: '2026-11-29T10:10:00.000Z',
  events: [],
};

test('validateCreateOrderInput rejects missing required fields', () => {
  const res = validateCreateOrderInput({
    requesterId: '',
    pickupAddress: 'Ab',
    dropoffAddress: '',
    packageDescription: 'X',
  });
  assert.equal(res.valid, false);
  assert.equal(res.errors.length, 4);
});

test('validateCreateProfileInput accepts valid rider input', () => {
  const res = validateCreateProfileInput({
    name: 'Mateo Díaz',
    role: 'repartidor',
    phone: '3764112233',
    zone: 'Chacra 150',
  });
  assert.equal(res.valid, true);
  assert.equal(res.errors.length, 0);
});

test('assigned rider can advance their own order, unassigned rider cannot', () => {
  const allowed = canRoleTransitionOrder({
    actorRole: 'repartidor',
    actorProfileId: 'p-rep-1',
    order: baseOrder,
    toStatus: 'en_camino_retiro',
  });
  assert.equal(allowed.allowed, true);

  const denied = canRoleTransitionOrder({
    actorRole: 'repartidor',
    actorProfileId: 'p-rep-2',
    order: baseOrder,
    toStatus: 'en_camino_retiro',
  });
  assert.equal(denied.allowed, false);
});

test('cancellation and claim require an explicit reason note', () => {
  const denied = canRoleTransitionOrder({
    actorRole: 'admin',
    order: baseOrder,
    toStatus: 'cancelado',
    note: 'no',
  });
  assert.equal(denied.allowed, false);

  const allowed = canRoleTransitionOrder({
    actorRole: 'admin',
    order: baseOrder,
    toStatus: 'cancelado',
    note: 'El comercio cerró antes de retirar.',
  });
  assert.equal(allowed.allowed, true);
});

test('filterOrdersForRole restricts visibility to own records for non-admin roles', () => {
  const otherOrder: DeliveryOrder = {
    ...baseOrder,
    id: 'ord-2',
    requesterId: 'p-emp-99',
    assignedRiderId: 'p-rep-2',
  };
  const all = [baseOrder, otherOrder];

  assert.equal(filterOrdersForRole(all, 'admin').length, 2);
  assert.equal(filterOrdersForRole(all, 'comercio', 'p-com-1').length, 1);
  assert.equal(filterOrdersForRole(all, 'repartidor', 'p-rep-1').length, 1);
  assert.equal(filterOrdersForRole(all, 'repartidor').length, 0);
});

test('recommendBestRider favors closed vehicle during storm without blocking others', () => {
  const stormChoice = recommendBestRider(sampleProfiles, 'normal', 'tormenta');
  assert.equal(stormChoice?.rider.id, 'p-rep-2');

  const clearUrgentChoice = recommendBestRider(sampleProfiles, 'urgente', 'despejado');
  assert.equal(clearUrgentChoice?.rider.id, 'p-rep-1');
});

test('computePilotMetrics calculates exact counts from persisted records', () => {
  const metrics = computePilotMetrics(sampleProfiles, [
    baseOrder,
    { ...baseOrder, id: 'ord-2', status: 'entregado' },
  ]);
  assert.equal(metrics.ridersAvailable, 2);
  assert.equal(metrics.ordersInProgress, 1);
  assert.equal(metrics.ordersDelivered, 1);
  assert.equal(metrics.sandboxCount, 0);
});
