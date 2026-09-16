import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryInviteStore } from '../src/invite-store.memory.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';
import { verifyDeviceToken } from '../src/auth/device-token.js';
import { hashInviteToken } from '../src/auth/invite-token.js';
import { signDeviceToken } from '../src/auth/device-token.js';

const SECRET = 'test-secret';

describe('invites', () => {
  let store: InMemoryEventStore;
  let inviteStore: InMemoryInviteStore;
  let app: ReturnType<typeof createApp>;
  let groupId: string;
  let memberId: string;
  let ownerToken: string;

  beforeEach(async () => {
    store = new InMemoryEventStore();
    inviteStore = new InMemoryInviteStore();
    app = createApp({
      eventStore: store,
      inviteStore,
      storage: new InMemoryStorage(),
      subscriptionStore: new InMemorySubscriptionStore(),
      paymentProvider: new InMemoryPaymentProvider(),
      deviceTokenSecret: SECRET,
    });

    groupId = randomUUID();
    memberId = randomUUID();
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
          payload: { v: 1, memberId, name: 'Alice' },
        },
      ],
      { deviceId: randomUUID() },
    );

    ownerToken = await signDeviceToken({ sub: randomUUID(), groupId, memberId }, SECRET);
  });

  async function createInvite() {
    const res = await app.request(`/v1/groups/${groupId}/invites`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { token: string; expiresAt: string };
  }

  it('requires a device token of the group to create an invite', async () => {
    const res = await app.request(`/v1/groups/${groupId}/invites`, { method: 'POST' });
    expect(res.status).toBe(401);
  });

  it('creates an invite whose hash — not the raw token — is what gets stored', async () => {
    const { token } = await createInvite();
    const stored = await inviteStore.find(hashInviteToken(token));
    expect(stored?.groupId).toBe(groupId);
  });

  it('previews the group and its live members without requiring a device token', async () => {
    const { token } = await createInvite();

    const res = await app.request(`/v1/invites/${token}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.groupId).toBe(groupId);
    expect(body.groupName).toBe('La Coloc');
    expect(body.members).toMatchObject([
      { memberId, name: 'Alice', removed: false },
    ]);
  });

  it('404s a preview for an unknown token', async () => {
    const res = await app.request('/v1/invites/not-a-real-token');
    expect(res.status).toBe(404);
  });

  it('excludes a removed member from the preview', async () => {
    const { token } = await createInvite();
    await store.append(groupId, [
      {
        id: randomUUID(),
        type: 'member.removed',
        clientTs: new Date().toISOString(),
        payload: { v: 1, memberId },
      },
    ], { deviceId: randomUUID() });

    const res = await app.request(`/v1/invites/${token}`);
    const body = await res.json();
    expect(body.members).toMatchObject([]);
  });

  it('redeems an invite into a device token scoped to the chosen member', async () => {
    const { token } = await createInvite();

    const res = await app.request(`/v1/invites/${token}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();

    const payload = await verifyDeviceToken(body.deviceToken, SECRET);
    expect(payload.groupId).toBe(groupId);
    expect(payload.memberId).toBe(memberId);
    expect(payload.sub).toBe(body.deviceId);
  });

  it('records the device link as an auditable event in the journal', async () => {
    const { token } = await createInvite();
    const res = await app.request(`/v1/invites/${token}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId }),
    });
    const { deviceId } = await res.json();

    const events = await store.listAll(groupId);
    const linkEvent = events.find((event) => event.type === 'device.linked');
    expect(linkEvent?.payload).toMatchObject({ deviceId, memberId });
  });

  it('rejects redemption for a member that does not belong to the group', async () => {
    const { token } = await createInvite();
    const res = await app.request(`/v1/invites/${token}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId: randomUUID() }),
    });
    expect(res.status).toBe(404);
  });

  it('rejects redemption after the invite has been revoked', async () => {
    const { token } = await createInvite();
    await app.request(`/v1/groups/${groupId}/invites/${token}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${ownerToken}` },
    });

    const res = await app.request(`/v1/invites/${token}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId }),
    });
    expect(res.status).toBe(404);
  });

  it('lets the resulting device token authenticate a normal sync request', async () => {
    const { token } = await createInvite();
    const redeemRes = await app.request(`/v1/invites/${token}/redeem`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberId }),
    });
    const { deviceToken } = await redeemRes.json();

    const snapshotRes = await app.request(`/v1/groups/${groupId}/snapshot`, {
      headers: { Authorization: `Bearer ${deviceToken}` },
    });
    expect(snapshotRes.status).toBe(200);
  });
});
