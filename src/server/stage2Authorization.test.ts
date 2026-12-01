import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { createAppServer } from '../../server.ts';

async function withIsolatedServer(
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dp-stage2-'));
  const storePath = path.join(tempDir, 'pilot-store.json');
  const app = await createAppServer({
    storePath,
    enableVite: false,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

test('Stage 2 server enforces consent, field projection, role authorization, and delivery threshold', async () => {
  await withIsolatedServer(async (baseUrl) => {
    // 1. Seed isolated store
    const seedRes = await fetch(`${baseUrl}/api/sandbox/seed`, { method: 'POST' });
    assert.equal(seedRes.status, 201);

    // 2. Comercio cannot edit rider public profile (403)
    const forbiddenEdit = await fetch(`${baseUrl}/api/riders/test-rep-1/public-profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Hackeado',
        photoUrl: null,
        publicConsent: true,
        actorRole: 'comercio',
        actorProfileId: 'test-com-1',
      }),
    });
    assert.equal(forbiddenEdit.status, 403);

    // 3. Another rider cannot edit test-rep-1 (403)
    const otherRiderEdit = await fetch(`${baseUrl}/api/riders/test-rep-1/public-profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Otro',
        photoUrl: null,
        publicConsent: true,
        actorRole: 'repartidor',
        actorProfileId: 'test-rep-2',
      }),
    });
    assert.equal(otherRiderEdit.status, 403);

    // 4. Before consent, requester with assigned order (test-emp-1 -> test-ord-2 -> test-rep-1) gets 403
    const beforeConsentRes = await fetch(
      `${baseUrl}/api/riders/test-rep-1/public-profile?role=emprendedor&profileId=test-emp-1`
    );
    assert.equal(beforeConsentRes.status, 403);

    // 5. Rider test-rep-1 gives explicit consent with https URL and displayName
    const riderGrant = await fetch(`${baseUrl}/api/riders/test-rep-1/public-profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Lucas F.',
        photoUrl: 'https://example.com/lucas.jpg',
        publicConsent: true,
        actorRole: 'repartidor',
        actorProfileId: 'test-rep-1',
      }),
    });
    assert.equal(riderGrant.status, 200);
    const grantJson = (await riderGrant.json()) as { publicProfile: Record<string, unknown> };
    assert.equal(grantJson.publicProfile.displayName, 'Lucas F.');
    assert.equal(grantJson.publicProfile.completedDeliveriesCount, null);
    assert.equal('phone' in grantJson.publicProfile, false);
    assert.equal('zone' in grantJson.publicProfile, false);

    // 6. Requester WITH assigned order (test-emp-1) CAN view sanitized public profile
    const empAllowed = await fetch(
      `${baseUrl}/api/riders/test-rep-1/public-profile?role=emprendedor&profileId=test-emp-1`
    );
    assert.equal(empAllowed.status, 200);
    const empJson = (await empAllowed.json()) as { publicProfile: Record<string, unknown> };
    assert.equal(empJson.publicProfile.displayName, 'Lucas F.');
    assert.equal('phone' in empJson.publicProfile, false);
    assert.equal('zone' in empJson.publicProfile, false);

    // 7. Requester WITHOUT assigned order to test-rep-1 (test-com-1 has only pending test-ord-1) gets 403
    const comDenied = await fetch(
      `${baseUrl}/api/riders/test-rep-1/public-profile?role=comercio&profileId=test-com-1`
    );
    assert.equal(comDenied.status, 403);

    // 8. Scoped /api/state reflects strict filtering per role
    const stateCom = await fetch(`${baseUrl}/api/state?role=comercio&profileId=test-com-1`);
    const stateComJson = (await stateCom.json()) as { riderPublicProfiles: unknown[] };
    assert.equal(stateComJson.riderPublicProfiles.length, 0);

    const stateEmp = await fetch(`${baseUrl}/api/state?role=emprendedor&profileId=test-emp-1`);
    const stateEmpJson = (await stateEmp.json()) as { riderPublicProfiles: unknown[] };
    assert.equal(stateEmpJson.riderPublicProfiles.length, 1);

    // 9. Rider revokes consent -> test-emp-1 immediately loses access (403)
    const riderRevoke = await fetch(`${baseUrl}/api/riders/test-rep-1/public-profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Lucas F.',
        photoUrl: null,
        publicConsent: false,
        actorRole: 'repartidor',
        actorProfileId: 'test-rep-1',
      }),
    });
    assert.equal(riderRevoke.status, 200);

    const afterRevoke = await fetch(
      `${baseUrl}/api/riders/test-rep-1/public-profile?role=emprendedor&profileId=test-emp-1`
    );
    assert.equal(afterRevoke.status, 403);

    // 10. Weather endpoint returns explicit Clima no disponible when OPENWEATHER_API_KEY is unset
    const weatherRes = await fetch(`${baseUrl}/api/weather`);
    assert.equal(weatherRes.status, 200);
    const weatherJson = (await weatherRes.json()) as { status: string; displayLabel: string };
    assert.equal(weatherJson.status, 'unavailable');
    assert.equal(weatherJson.displayLabel, 'Clima no disponible');

    // 11. Stage 3: Rider live location authorization & auto-stop upon delivery
    const nonRiderLocRes = await fetch(`${baseUrl}/api/locations/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: -27.3671,
        lng: -55.936,
        accuracyMeters: 15,
        trackingActive: true,
        permissionState: 'granted',
        activeOrderId: 'test-ord-2',
        actorRole: 'comercio',
        actorProfileId: 'test-com-1',
      }),
    });
    assert.equal(nonRiderLocRes.status, 403);

    const wrongOrderLocRes = await fetch(`${baseUrl}/api/locations/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: -27.3671,
        lng: -55.936,
        accuracyMeters: 15,
        trackingActive: true,
        permissionState: 'granted',
        activeOrderId: 'test-ord-2',
        actorRole: 'repartidor',
        actorProfileId: 'test-rep-2',
      }),
    });
    assert.equal(wrongOrderLocRes.status, 403);

    const validLocRes = await fetch(`${baseUrl}/api/locations/me`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: -27.3671,
        lng: -55.936,
        accuracyMeters: 12,
        trackingActive: true,
        permissionState: 'granted',
        activeOrderId: 'test-ord-2',
        actorRole: 'repartidor',
        actorProfileId: 'test-rep-1',
      }),
    });
    assert.equal(validLocRes.status, 200);

    // Assigned requester (test-emp-1) sees location; unrelated requester (test-com-1) and other rider (test-rep-2) do not
    const empLocs = (await (
      await fetch(`${baseUrl}/api/locations?role=emprendedor&profileId=test-emp-1`)
    ).json()) as { locations: unknown[] };
    assert.equal(empLocs.locations.length, 1);

    const comLocs = (await (
      await fetch(`${baseUrl}/api/locations?role=comercio&profileId=test-com-1`)
    ).json()) as { locations: unknown[] };
    assert.equal(comLocs.locations.length, 0);

    const otherRiderLocs = (await (
      await fetch(`${baseUrl}/api/locations?role=repartidor&profileId=test-rep-2`)
    ).json()) as { locations: unknown[] };
    assert.equal(otherRiderLocs.locations.length, 0);

    const adminLocs = (await (await fetch(`${baseUrl}/api/locations?role=admin`)).json()) as {
      locations: unknown[];
    };
    assert.equal(adminLocs.locations.length, 1);

    // Complete delivery flow and verify tracking auto-stops
    for (const nextStatus of ['en_camino_retiro', 'retirado', 'en_camino_entrega', 'entregado']) {
      const trRes = await fetch(`${baseUrl}/api/orders/test-ord-2/transition`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toStatus: nextStatus,
          actorRole: 'repartidor',
          actorProfileId: 'test-rep-1',
          actorName: 'Lucas Fernández (Prueba)',
        }),
      });
      assert.equal(trRes.status, 200);
    }

    const empLocsAfterDelivery = (await (
      await fetch(`${baseUrl}/api/locations?role=emprendedor&profileId=test-emp-1`)
    ).json()) as { locations: unknown[] };
    assert.equal(empLocsAfterDelivery.locations.length, 0);

    const adminLocsAfterDelivery = (await (
      await fetch(`${baseUrl}/api/locations?role=admin`)
    ).json()) as { locations: { trackingActive: boolean; activeOrderId: string | null }[] };
    assert.equal(adminLocsAfterDelivery.locations[0]?.trackingActive, false);
    assert.equal(adminLocsAfterDelivery.locations[0]?.activeOrderId, null);
  });
});

