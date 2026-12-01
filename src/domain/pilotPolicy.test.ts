import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicRiderProfile,
  canEditRiderPublicProfile,
  canViewRiderLocation,
  canViewRiderPublicProfile,
  classifyLocationFreshness,
  resolvePersistenceMode,
  validateRiderLocationInput,
  validateRiderPublicProfileInput,
} from './pilotPolicy';
import { resolvePilotMapAdapter } from '../infrastructure/mapAdapter';

test('resolvePersistenceMode fails in production without Supabase config', () => {
  const prodMissing = resolvePersistenceMode({
    isProduction: true,
    supabaseUrl: '',
    supabaseAnonKey: '',
  });
  assert.equal(prodMissing.mode, 'misconfigured_production');
  assert.ok(prodMissing.error?.includes('Configuración de Supabase faltante'));

  const devFallback = resolvePersistenceMode({
    isProduction: false,
    supabaseUrl: '',
    supabaseAnonKey: '',
  });
  assert.equal(devFallback.mode, 'local_dev');

  const configured = resolvePersistenceMode({
    isProduction: true,
    supabaseUrl: 'https://demo.supabase.co',
    supabaseAnonKey: 'sb_publishable_demo',
  });
  assert.equal(configured.mode, 'supabase');
});

test('buildPublicRiderProfile enforces consent, strips private fields, and withholds low-count stats', () => {
  const baseProfile = {
    id: 'rep-1',
    name: 'Lucas Fernández',
    role: 'repartidor' as const,
    vehicle: 'moto' as const,
    rainGearReady: true,
  };

  const withoutConsent = buildPublicRiderProfile({
    profile: baseProfile,
    publicConsent: false,
    realCompletedDeliveries: 12,
  });
  assert.equal(withoutConsent, null);

  const lowHistory = buildPublicRiderProfile({
    profile: baseProfile,
    publicConsent: true,
    realCompletedDeliveries: 2,
    photoUrl: 'javascript:alert(1)',
  });
  assert.ok(lowHistory);
  assert.equal(lowHistory.completedDeliveriesCount, null);
  assert.equal(lowHistory.photoUrl, null);
  assert.equal('phone' in lowHistory, false);

  const enoughHistory = buildPublicRiderProfile({
    profile: baseProfile,
    displayName: 'Lucas F.',
    photoUrl: 'https://cdn.example.com/avatar.jpg',
    publicConsent: true,
    realCompletedDeliveries: 7,
  });
  assert.ok(enoughHistory);
  assert.equal(enoughHistory.displayName, 'Lucas F.');
  assert.equal(enoughHistory.completedDeliveriesCount, 7);
  assert.equal(enoughHistory.photoUrl, 'https://cdn.example.com/avatar.jpg');
});

test('validateRiderPublicProfileInput rejects unsafe photo URLs and missing consent boolean', () => {
  const invalid = validateRiderPublicProfileInput({
    displayName: 'A',
    photoUrl: 'http://insecure.example.com/pic.jpg',
    publicConsent: 'yes',
  });
  assert.equal(invalid.valid, false);
  assert.equal(invalid.errors.length, 3);

  const valid = validateRiderPublicProfileInput({
    displayName: '  Lucas F. ',
    photoUrl: 'https://example.com/avatar.png',
    publicConsent: true,
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized?.displayName, 'Lucas F.');
  assert.equal(valid.normalized?.photoUrl, 'https://example.com/avatar.png');
});

test('canEditRiderPublicProfile and canViewRiderPublicProfile enforce strict role and order scope', () => {
  const rider = { id: 'rep-1', role: 'repartidor' as const };
  assert.equal(
    canEditRiderPublicProfile({ actorRole: 'repartidor', actorProfileId: 'rep-1', targetProfile: rider }).allowed,
    true
  );
  assert.equal(
    canEditRiderPublicProfile({ actorRole: 'repartidor', actorProfileId: 'rep-2', targetProfile: rider }).allowed,
    false
  );
  assert.equal(
    canEditRiderPublicProfile({ actorRole: 'comercio', actorProfileId: 'com-1', targetProfile: rider }).allowed,
    false
  );
  assert.equal(
    canEditRiderPublicProfile({ actorRole: 'admin', targetProfile: rider }).allowed,
    true
  );

  const orders = [
    { requesterId: 'com-1', assignedRiderId: 'rep-1', status: 'asignado' as const },
    { requesterId: 'emp-1', assignedRiderId: 'rep-1', status: 'cancelado' as const },
  ];

  // Sin consentimiento público, comercio con envío asignado NO puede ver la ficha
  assert.equal(
    canViewRiderPublicProfile({
      actorRole: 'comercio',
      actorProfileId: 'com-1',
      targetProfileId: 'rep-1',
      publicConsent: false,
      orders,
    }).allowed,
    false
  );

  // Con consentimiento, comercio con envío asignado SÍ puede; emprendedor con envío cancelado NO puede
  assert.equal(
    canViewRiderPublicProfile({
      actorRole: 'comercio',
      actorProfileId: 'com-1',
      targetProfileId: 'rep-1',
      publicConsent: true,
      orders,
    }).allowed,
    true
  );
  assert.equal(
    canViewRiderPublicProfile({
      actorRole: 'emprendedor',
      actorProfileId: 'emp-1',
      targetProfileId: 'rep-1',
      publicConsent: true,
      orders,
    }).allowed,
    false
  );
});

test('classifyLocationFreshness distinguishes live, stale, denied, and unavailable signals', () => {
  const now = Date.parse('2026-11-30T12:05:00.000Z');

  assert.equal(
    classifyLocationFreshness({
      permissionState: 'denied',
      trackingActive: true,
      recordedAt: '2026-11-30T12:04:50.000Z',
      nowMs: now,
    }).state,
    'denied'
  );

  assert.equal(
    classifyLocationFreshness({
      permissionState: 'granted',
      trackingActive: false,
      recordedAt: '2026-11-30T12:04:50.000Z',
      nowMs: now,
    }).state,
    'unavailable'
  );

  assert.equal(
    classifyLocationFreshness({
      permissionState: 'granted',
      trackingActive: true,
      recordedAt: '2026-11-30T12:04:30.000Z',
      nowMs: now,
    }).state,
    'live'
  );

  const stale = classifyLocationFreshness({
    permissionState: 'granted',
    trackingActive: true,
    recordedAt: '2026-11-30T12:00:00.000Z',
    nowMs: now,
  });
  assert.equal(stale.state, 'stale');
  assert.ok(stale.label.includes('Señal vencida'));
});

test('validateRiderLocationInput and canViewRiderLocation enforce coordinate validity and active-order scope', () => {
  const invalidCoords = validateRiderLocationInput({
    lat: 120,
    lng: -55.9,
    trackingActive: true,
    permissionState: 'granted',
  });
  assert.equal(invalidCoords.valid, false);

  const deniedClearsTracking = validateRiderLocationInput({
    lat: 0,
    lng: 0,
    trackingActive: true,
    permissionState: 'denied',
  });
  assert.equal(deniedClearsTracking.valid, true);
  assert.equal(deniedClearsTracking.normalized?.trackingActive, false);

  const valid = validateRiderLocationInput({
    lat: -27.3671,
    lng: -55.936,
    accuracyMeters: 18.4,
    trackingActive: true,
    permissionState: 'granted',
    activeOrderId: 'ord-1',
  });
  assert.equal(valid.valid, true);
  assert.equal(valid.normalized?.accuracyMeters, 18);

  const location = {
    riderProfileId: 'rep-1',
    activeOrderId: 'ord-1',
    trackingActive: true,
  };
  const orders = [
    { id: 'ord-1', requesterId: 'emp-1', assignedRiderId: 'rep-1', status: 'en_camino_entrega' as const },
    { id: 'ord-2', requesterId: 'com-1', assignedRiderId: 'rep-2', status: 'asignado' as const },
  ];

  assert.equal(canViewRiderLocation({ actorRole: 'admin', location, orders }).allowed, true);
  assert.equal(
    canViewRiderLocation({ actorRole: 'repartidor', actorProfileId: 'rep-1', location, orders }).allowed,
    true
  );
  assert.equal(
    canViewRiderLocation({ actorRole: 'repartidor', actorProfileId: 'rep-2', location, orders }).allowed,
    false
  );
  assert.equal(
    canViewRiderLocation({ actorRole: 'emprendedor', actorProfileId: 'emp-1', location, orders }).allowed,
    true
  );
  assert.equal(
    canViewRiderLocation({ actorRole: 'comercio', actorProfileId: 'com-1', location, orders }).allowed,
    false
  );

  // Al entregarse el pedido, el solicitante ya no debe ver coordenadas
  const deliveredOrders = [
    { id: 'ord-1', requesterId: 'emp-1', assignedRiderId: 'rep-1', status: 'entregado' as const },
  ];
  assert.equal(
    canViewRiderLocation({
      actorRole: 'emprendedor',
      actorProfileId: 'emp-1',
      location,
      orders: deliveredOrders,
    }).allowed,
    false
  );
});

test('resolvePilotMapAdapter stays disabled until explicitTilesEnabled=true and a non-placeholder key exist', () => {
  const lockedEvenWithKey = resolvePilotMapAdapter('pk_test_maptiler_123', false);
  assert.equal(lockedEvenWithKey.enabled, false);
  assert.equal(lockedEvenWithKey.tileUrlTemplate, null);

  const missing = resolvePilotMapAdapter('', true);
  assert.equal(missing.enabled, false);
  assert.equal(missing.tileUrlTemplate, null);

  const placeholder = resolvePilotMapAdapter('YOUR_MAPTILER_PUBLIC_KEY', true);
  assert.equal(placeholder.enabled, false);

  const configured = resolvePilotMapAdapter('pk_test_maptiler_123', true);
  assert.equal(configured.enabled, true);
  assert.ok(configured.tileUrlTemplate?.includes('api.maptiler.com/maps/streets-v2-dark'));
  assert.ok(configured.attribution?.includes('MapTiler'));
});

