import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryInviteStore } from '../src/invite-store.memory.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';
import { signDeviceToken } from '../src/auth/device-token.js';

const SECRET = 'test-secret';

describe('period closure locking (end-to-end through the route)', () => {
  let app: ReturnType<typeof createApp>;
  let subscriptionStore: InMemorySubscriptionStore;
  let groupId: string;
  let token: string;
  let expenseId: string;

  beforeEach(async () => {
    subscriptionStore = new InMemorySubscriptionStore();
    app = createApp({
      eventStore: new InMemoryEventStore(),
      inviteStore: new InMemoryInviteStore(),
      storage: new InMemoryStorage(),
      subscriptionStore,
      paymentProvider: new InMemoryPaymentProvider(),
      deviceTokenSecret: SECRET,
    });
    groupId = randomUUID();
    token = await signDeviceToken({ sub: randomUUID(), groupId, memberId: randomUUID() }, SECRET);
    expenseId = randomUUID();

    // This suite exercises period-lock behavior specifically, not the Lot 4
    // paywall — grant the group premium access so `period.closed` itself
    // isn't the thing under test getting rejected.
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_test',
      stripeSubscriptionId: 'sub_test',
      status: 'active',
      currentPeriodEnd: '2099-01-01T00:00:00.000Z',
      plan: 'monthly',
    });

    const push = (events: unknown[]) =>
      app.request(`/v1/groups/${groupId}/events`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ events }),
      });

    await push([
      {
        id: randomUUID(),
        type: 'expense.created',
        clientTs: '2026-09-01T00:00:00.000Z',
        payload: { v: 1, expenseId, label: 'Courses', date: '2026-09-01', payerId: randomUUID(), amount: 1000, shares: {} },
      },
    ]);
  });

  async function push(events: unknown[]) {
    return app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events }),
    });
  }

  it('allows editing the expense before the period closes', async () => {
    const res = await push([
      {
        id: randomUUID(),
        type: 'expense.updated',
        clientTs: '2026-09-02T00:00:00.000Z',
        payload: { v: 1, expenseId, label: 'Courses 2', date: '2026-09-01', payerId: randomUUID(), amount: 1200, shares: {} },
      },
    ]);
    expect(res.status).toBe(200);
  });

  it('rejects editing the expense once the period is closed', async () => {
    await push([
      { id: randomUUID(), type: 'period.closed', clientTs: '2026-09-30T00:00:00.000Z', payload: { v: 1, periodId: '2026-09' } },
    ]);

    const res = await push([
      {
        id: randomUUID(),
        type: 'expense.updated',
        clientTs: '2026-10-01T00:00:00.000Z',
        payload: { v: 1, expenseId, label: 'Courses 2', date: '2026-09-01', payerId: randomUUID(), amount: 1200, shares: {} },
      },
    ]);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toBe('period_locked');
  });

  it('rejects deleting the expense once the period is closed', async () => {
    await push([
      { id: randomUUID(), type: 'period.closed', clientTs: '2026-09-30T00:00:00.000Z', payload: { v: 1, periodId: '2026-09' } },
    ]);

    const res = await push([
      { id: randomUUID(), type: 'expense.deleted', clientTs: '2026-10-01T00:00:00.000Z', payload: { v: 1, expenseId } },
    ]);
    expect(res.status).toBe(409);
  });

  it('rejects the whole batch if any one event in it is locked', async () => {
    await push([
      { id: randomUUID(), type: 'period.closed', clientTs: '2026-09-30T00:00:00.000Z', payload: { v: 1, periodId: '2026-09' } },
    ]);

    const okEventId = randomUUID();
    const res = await push([
      { id: okEventId, type: 'member.added', clientTs: '2026-10-01T00:00:00.000Z', payload: { v: 1, memberId: randomUUID(), name: 'Bob' } },
      { id: randomUUID(), type: 'expense.deleted', clientTs: '2026-10-01T00:00:00.000Z', payload: { v: 1, expenseId } },
    ]);
    expect(res.status).toBe(409);

    // Confirm the batch was fully rejected, not partially applied.
    const eventsRes = await app.request(`/v1/groups/${groupId}/events?since=0`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { events } = await eventsRes.json();
    expect(events.some((e: { id: string }) => e.id === okEventId)).toBe(false);
  });

  it('allows editing again after the period is reopened', async () => {
    await push([
      { id: randomUUID(), type: 'period.closed', clientTs: '2026-09-30T00:00:00.000Z', payload: { v: 1, periodId: '2026-09' } },
      { id: randomUUID(), type: 'period.reopened', clientTs: '2026-10-02T00:00:00.000Z', payload: { v: 1, periodId: '2026-09' } },
    ]);

    const res = await push([
      {
        id: randomUUID(),
        type: 'expense.updated',
        clientTs: '2026-10-03T00:00:00.000Z',
        payload: { v: 1, expenseId, label: 'Courses 2', date: '2026-09-01', payerId: randomUUID(), amount: 1200, shares: {} },
      },
    ]);
    expect(res.status).toBe(200);
  });
});
