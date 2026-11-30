import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPublicRiderProfile,
  classifyLocationFreshness,
  resolvePersistenceMode,
} from './pilotPolicy';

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
