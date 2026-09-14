import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryInviteStore } from '../src/invite-store.memory.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';
import { hashInviteToken } from '../src/auth/invite-token.js';
import { signDeviceToken } from '../src/auth/device-token.js';

const SECRET = 'test-secret';

describe('DELETE /v1/groups/:id (GDPR erasure, end-to-end through the route)', () => {
  let app: ReturnType<typeof createApp>;
  let eventStore: InMemoryEventStore;
  let inviteStore: InMemoryInviteStore;
  let storage: InMemoryStorage;
  let subscriptionStore: InMemorySubscriptionStore;
  let paymentProvider: InMemoryPaymentProvider;
  let groupId: string;
  let token: string;

  beforeEach(async () => {
    eventStore = new InMemoryEventStore();
    inviteStore = new InMemoryInviteStore();
    storage = new InMemoryStorage();
    subscriptionStore = new InMemorySubscriptionStore();
    paymentProvider = new InMemoryPaymentProvider();
    app = createApp({
      eventStore,
      inviteStore,
      storage,
      subscriptionStore,
      paymentProvider,
      deviceTokenSecret: SECRET,
    });
    groupId = randomUUID();
    token = await signDeviceToken({ sub: randomUUID(), groupId, memberId: randomUUID() }, SECRET);

    await eventStore.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'group.created',
          clientTs: '2026-09-01T00:00:00.000Z',
          payload: { v: 1, groupId, name: 'Coloc', currency: 'EUR' },
        },
      ],
      { deviceId: 'device-a' },
    );
  });

  function del() {
    return app.request(`/v1/groups/${groupId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
  }

  it('rejects deletion for another group’s device token', async () => {
    const res = await app.request(`/v1/groups/${randomUUID()}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(403);
  });

  it('wipes the event journal — the group behaves as if it never existed', async () => {
    const res = await del();
    expect(res.status).toBe(204);

    const remaining = await eventStore.listAll(groupId);
    expect(remaining).toEqual([]);
  });

  it('revokes every invite for the group', async () => {
    const inviteRes = await app.request(`/v1/groups/${groupId}/invites`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    const { token: inviteToken } = await inviteRes.json();

    await del();

    const previewRes = await app.request(`/v1/invites/${inviteToken}`);
    expect(previewRes.status).toBe(404);
    expect(await inviteStore.find(hashInviteToken(inviteToken))).toBeNull();
  });

  it('deletes every attachment file belonging to the group', async () => {
    const expenseId = randomUUID();
    await eventStore.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'expense.created',
          clientTs: '2026-09-02T00:00:00.000Z',
          payload: { v: 1, expenseId, label: 'Courses', date: '2026-09-02', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
        },
      ],
      { deviceId: 'device-a' },
    );

    const form = new FormData();
    form.append('expenseId', expenseId);
    form.append('file', new File([new Uint8Array([1, 2, 3])], 'r.webp', { type: 'image/webp' }));
    const uploadRes = await app.request(`/v1/groups/${groupId}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    const { attachmentId, storageKey } = await uploadRes.json();
    expect(await storage.get(storageKey)).not.toBeNull();

    // Uploading only stores the bytes — the client is responsible for
    // separately recording the `attachment.added` event (see
    // `commands/attachments.ts`), which is what projections (and therefore
    // this deletion route) actually walk.
    await eventStore.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'attachment.added',
          clientTs: '2026-09-02T00:00:01.000Z',
          payload: { v: 1, attachmentId, expenseId, storageKey },
        },
      ],
      { deviceId: 'device-a' },
    );

    await del();

    expect(await storage.get(storageKey)).toBeNull();
  });

  it('cancels any active Stripe subscription and deletes the local record', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      status: 'active',
      currentPeriodEnd: '2099-01-01T00:00:00.000Z',
      plan: 'monthly',
    });

    await del();

    expect(paymentProvider.canceledSubscriptionIds).toEqual(['sub_1']);
    expect(await subscriptionStore.find(groupId)).toBeNull();
  });

  it('still deletes the group even if canceling the Stripe subscription fails', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      status: 'active',
      currentPeriodEnd: '2099-01-01T00:00:00.000Z',
      plan: 'monthly',
    });
    paymentProvider.cancelSubscription = async () => {
      throw new Error('Stripe unreachable');
    };

    const res = await del();
    expect(res.status).toBe(204);
    expect(await eventStore.listAll(groupId)).toEqual([]);
  });

  it('does not error when there is nothing to cancel (free group)', async () => {
    const res = await del();
    expect(res.status).toBe(204);
  });
});
