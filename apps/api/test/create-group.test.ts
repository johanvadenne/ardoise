import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryInviteStore } from '../src/invite-store.memory.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';
import { verifyDeviceToken } from '../src/auth/device-token.js';

const SECRET = 'test-secret';

function buildApp() {
  const store = new InMemoryEventStore();
  const inviteStore = new InMemoryInviteStore();
  const app = createApp({
    eventStore: store,
    inviteStore,
    storage: new InMemoryStorage(),
    subscriptionStore: new InMemorySubscriptionStore(),
    paymentProvider: new InMemoryPaymentProvider(),
    deviceTokenSecret: SECRET,
  });
  return { app, store };
}

describe('POST /v1/groups', () => {
  it('needs no prior device token — it mints the founder\'s own', async () => {
    const { app } = buildApp();
    const res = await app.request('/v1/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'La Coloc', currency: 'EUR', founderName: 'Alice' }),
    });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body).toMatchObject({ groupId: expect.any(String), memberId: expect.any(String) });

    const payload = await verifyDeviceToken(body.deviceToken, SECRET);
    expect(payload.groupId).toBe(body.groupId);
    expect(payload.memberId).toBe(body.memberId);
  });

  it('rejects an invalid currency code', async () => {
    const { app } = buildApp();
    const res = await app.request('/v1/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'La Coloc', currency: 'euros', founderName: 'Alice' }),
    });
    expect(res.status).toBe(400);
  });

  it('rejects a missing founder name', async () => {
    const { app } = buildApp();
    const res = await app.request('/v1/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'La Coloc', currency: 'EUR', founderName: '' }),
    });
    expect(res.status).toBe(400);
  });

  it('immediately usable: the returned token authenticates a snapshot request', async () => {
    const { app } = buildApp();
    const createRes = await app.request('/v1/groups', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'La Coloc', currency: 'EUR', founderName: 'Alice' }),
    });
    const { groupId, memberId, deviceToken } = await createRes.json();

    const snapshotRes = await app.request(`/v1/groups/${groupId}/snapshot`, {
      headers: { Authorization: `Bearer ${deviceToken}` },
    });
    expect(snapshotRes.status).toBe(200);

    const { projections } = await snapshotRes.json();
    expect(projections.groups).toEqual([{ groupId, name: 'La Coloc', currency: 'EUR' }]);
    // Le fondateur entre le jour où le groupe naît (V1.1 § 2 : `effective_date`
    // vaut par défaut la date de création du groupe).
    expect(projections.members).toMatchObject([
      {
        memberId,
        name: 'Alice',
        removed: false,
        joinedOn: new Date().toISOString().slice(0, 10),
        leftOn: null,
      },
    ]);
  });

  it('produces a distinct group each time it is called', async () => {
    const { app } = buildApp();
    const create = async () => {
      const res = await app.request('/v1/groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Coloc', currency: 'EUR', founderName: 'A' }),
      });
      return res.json();
    };

    const [first, second] = await Promise.all([create(), create()]);
    expect(first.groupId).not.toBe(second.groupId);
  });
});
