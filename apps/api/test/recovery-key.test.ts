import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryInviteStore } from '../src/invite-store.memory.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';
import { signDeviceToken, verifyDeviceToken } from '../src/auth/device-token.js';

const SECRET = 'test-secret';

describe('clé de secours', () => {
  let store: InMemoryEventStore;
  let app: ReturnType<typeof createApp>;
  let groupId: string;
  let alice: string;
  let bob: string;
  let aliceToken: string;

  beforeEach(async () => {
    store = new InMemoryEventStore();
    app = createApp({
      eventStore: store,
      inviteStore: new InMemoryInviteStore(),
      storage: new InMemoryStorage(),
      subscriptionStore: new InMemorySubscriptionStore(),
      paymentProvider: new InMemoryPaymentProvider(),
      deviceTokenSecret: SECRET,
    });

    groupId = randomUUID();
    alice = randomUUID();
    bob = randomUUID();
    await store.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'group.created',
          clientTs: new Date().toISOString(),
          payload: { v: 1, groupId, name: 'La Coloc', currency: 'EUR' },
        },
        {
          id: randomUUID(),
          type: 'member.added',
          clientTs: new Date().toISOString(),
          payload: { v: 1, memberId: alice, name: 'Alice' },
        },
        {
          id: randomUUID(),
          type: 'member.added',
          clientTs: new Date().toISOString(),
          payload: { v: 1, memberId: bob, name: 'Bob' },
        },
      ],
      { deviceId: randomUUID() },
    );

    aliceToken = await signDeviceToken({ sub: randomUUID(), groupId, memberId: alice }, SECRET);
  });

  async function issueKey(token = aliceToken) {
    const res = await app.request(`/v1/groups/${groupId}/recovery-key`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    return { status: res.status, body: (await res.json()) as { token: string; expiresAt: string } };
  }

  async function redeem(token: string, memberId: string) {
    return app.request(`/v1/invites/${token}/redeem`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ memberId }),
    });
  }

  it('exige un jeton d’appareil du groupe', async () => {
    const res = await app.request(`/v1/groups/${groupId}/recovery-key`, { method: 'POST' });
    expect(res.status).toBe(401);
  });

  it('rend un jeton valable des années, pas des jours', async () => {
    const { status, body } = await issueKey();
    expect(status).toBe(200);
    const years = (new Date(body.expiresAt).getTime() - Date.now()) / (365 * 24 * 60 * 60 * 1000);
    expect(years).toBeGreaterThan(5);
  });

  it('rouvre l’accès à son propriétaire, avec un jeton d’appareil neuf', async () => {
    const { body } = await issueKey();
    const res = await redeem(body.token, alice);
    expect(res.status).toBe(200);

    const redeemed = (await res.json()) as { deviceToken: string; memberId: string };
    expect(redeemed.memberId).toBe(alice);
    const claims = await verifyDeviceToken(redeemed.deviceToken, SECRET);
    expect(claims?.memberId).toBe(alice);
    expect(claims?.groupId).toBe(groupId);
  });

  it('REFUSE de faire entrer sous une autre identité', async () => {
    const { body } = await issueKey();
    const res = await redeem(body.token, bob);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('wrong_member');
  });

  it('une invitation ordinaire laisse toujours choisir son identité', async () => {
    const created = await app.request(`/v1/groups/${groupId}/invites`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${aliceToken}` },
    });
    const { token } = (await created.json()) as { token: string };
    expect((await redeem(token, bob)).status).toBe(200);
  });
});
