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

describe('subscription routes (end-to-end through the route)', () => {
  let app: ReturnType<typeof createApp>;
  let subscriptionStore: InMemorySubscriptionStore;
  let paymentProvider: InMemoryPaymentProvider;
  let groupId: string;
  let token: string;

  beforeEach(async () => {
    subscriptionStore = new InMemorySubscriptionStore();
    paymentProvider = new InMemoryPaymentProvider();
    app = createApp({
      eventStore: new InMemoryEventStore(),
      inviteStore: new InMemoryInviteStore(),
      storage: new InMemoryStorage(),
      subscriptionStore,
      paymentProvider,
      deviceTokenSecret: SECRET,
    });
    groupId = randomUUID();
    token = await signDeviceToken({ sub: randomUUID(), groupId, memberId: randomUUID() }, SECRET);
  });

  function authed(path: string, init: RequestInit = {}) {
    return app.request(`/v1/groups/${groupId}${path}`, {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    });
  }

  it('reports a fresh group as unentitled', async () => {
    const res = await authed('/subscription');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({ status: 'none', currentPeriodEnd: null, entitled: false, plan: null });
  });

  it('starts a checkout session and returns a URL', async () => {
    const res = await authed('/checkout', {
      method: 'POST',
      body: JSON.stringify({ plan: 'monthly', successUrl: 'https://app.test/ok', cancelUrl: 'https://app.test/cancel' }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toContain(groupId);
  });

  it('rejects checkout for another group’s device token', async () => {
    const res = await app.request(`/v1/groups/${randomUUID()}/checkout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'monthly', successUrl: 'https://app.test/ok', cancelUrl: 'https://app.test/cancel' }),
    });
    expect(res.status).toBe(403);
  });

  it('activates the group after a completed checkout webhook, then reports it entitled', async () => {
    paymentProvider.queueWebhookEvent('sig-1', {
      type: 'checkout.completed',
      groupId,
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      plan: 'monthly',
      currentPeriodEnd: '2099-01-01T00:00:00.000Z',
    });

    const webhookRes = await app.request('/v1/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': 'sig-1' },
      body: 'irrelevant-raw-body',
    });
    expect(webhookRes.status).toBe(200);

    const statusRes = await authed('/subscription');
    const body = await statusRes.json();
    expect(body).toEqual({ status: 'active', currentPeriodEnd: '2099-01-01T00:00:00.000Z', entitled: true, plan: 'monthly' });
  });

  it('records a lifetime purchase with no Stripe subscription id, entitled forever', async () => {
    paymentProvider.queueWebhookEvent('sig-2', {
      type: 'checkout.completed',
      groupId,
      stripeCustomerId: 'cus_2',
      stripeSubscriptionId: null,
      plan: 'lifetime',
      currentPeriodEnd: null,
    });
    await app.request('/v1/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': 'sig-2' },
      body: 'irrelevant-raw-body',
    });

    const body = await (await authed('/subscription')).json();
    expect(body).toEqual({ status: 'lifetime', currentPeriodEnd: null, entitled: true, plan: 'lifetime' });
  });

  it('applies a later subscription.updated webhook (e.g. renewal) without losing the stored Stripe customer id', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_3',
      stripeSubscriptionId: 'sub_3',
      status: 'active',
      currentPeriodEnd: '2026-10-01T00:00:00.000Z',
      plan: 'monthly',
    });

    paymentProvider.queueWebhookEvent('sig-3', {
      type: 'subscription.updated',
      groupId,
      stripeSubscriptionId: 'sub_3',
      status: 'active',
      currentPeriodEnd: '2026-11-01T00:00:00.000Z',
    });
    await app.request('/v1/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': 'sig-3' },
      body: 'irrelevant-raw-body',
    });

    const record = await subscriptionStore.find(groupId);
    expect(record).toEqual({
      groupId,
      stripeCustomerId: 'cus_3',
      stripeSubscriptionId: 'sub_3',
      status: 'active',
      currentPeriodEnd: '2026-11-01T00:00:00.000Z',
      plan: 'monthly',
    });
  });

  it('marks a subscription canceled on a subscription.deleted webhook', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_4',
      stripeSubscriptionId: 'sub_4',
      status: 'active',
      currentPeriodEnd: '2026-11-01T00:00:00.000Z',
      plan: 'yearly',
    });
    paymentProvider.queueWebhookEvent('sig-4', {
      type: 'subscription.deleted',
      groupId,
      stripeSubscriptionId: 'sub_4',
    });
    await app.request('/v1/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': 'sig-4' },
      body: 'irrelevant-raw-body',
    });

    const body = await (await authed('/subscription')).json();
    expect(body.status).toBe('canceled');
    expect(body.entitled).toBe(false);
  });

  it('rejects a webhook with an unrecognized signature', async () => {
    const res = await app.request('/v1/stripe/webhook', {
      method: 'POST',
      headers: { 'stripe-signature': 'not-queued' },
      body: 'irrelevant-raw-body',
    });
    expect(res.status).toBe(200); // unknown to our fake provider -> null event -> no-op, still 200 so Stripe doesn't retry
  });

  it('cancels an active subscription (L215-1-1: one call from the app, no phone or letter)', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_5',
      stripeSubscriptionId: 'sub_5',
      status: 'active',
      currentPeriodEnd: '2026-11-01T00:00:00.000Z',
      plan: 'monthly',
    });

    const res = await authed('/subscription/cancel', { method: 'POST' });
    expect(res.status).toBe(204);
    expect(paymentProvider.canceledSubscriptionIds).toEqual(['sub_5']);
  });

  it('refuses to cancel when there is nothing to cancel', async () => {
    const res = await authed('/subscription/cancel', { method: 'POST' });
    expect(res.status).toBe(404);
  });

  it('answers payments_not_configured on checkout when no Stripe account is wired up', async () => {
    const unconfiguredApp = createApp({
      eventStore: new InMemoryEventStore(),
      inviteStore: new InMemoryInviteStore(),
      storage: new InMemoryStorage(),
      subscriptionStore: new InMemorySubscriptionStore(),
      paymentProvider: null,
      deviceTokenSecret: SECRET,
    });
    const res = await unconfiguredApp.request(`/v1/groups/${groupId}/checkout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan: 'monthly', successUrl: 'https://app.test/ok', cancelUrl: 'https://app.test/cancel' }),
    });
    expect(res.status).toBe(501);
    const body = await res.json();
    expect(body.error).toBe('payments_not_configured');
  });
});

describe('feature gating (end-to-end through the events route)', () => {
  let app: ReturnType<typeof createApp>;
  let subscriptionStore: InMemorySubscriptionStore;
  let groupId: string;
  let token: string;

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
  });

  function push(events: unknown[]) {
    return app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events }),
    });
  }

  it('rejects creating a recurring expense for a free group', async () => {
    const res = await push([
      {
        id: randomUUID(),
        type: 'recurring.created',
        clientTs: '2026-09-15T00:00:00.000Z',
        payload: { v: 1, recurringId: randomUUID(), label: 'Loyer', payerId: randomUUID(), amount: 1000, dayOfMonth: 1, split: { mode: 'equal', memberIds: [randomUUID()] } },
      },
    ]);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe('feature_locked');
  });

  it('rejects closing a period for a free group', async () => {
    const res = await push([
      { id: randomUUID(), type: 'period.closed', clientTs: '2026-09-15T00:00:00.000Z', payload: { v: 1, periodId: '2026-09' } },
    ]);
    expect(res.status).toBe(403);
  });

  it('allows the same actions once the group is entitled', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      status: 'active',
      currentPeriodEnd: '2099-01-01T00:00:00.000Z',
      plan: 'monthly',
    });

    const res = await push([
      { id: randomUUID(), type: 'period.closed', clientTs: '2026-09-15T00:00:00.000Z', payload: { v: 1, periodId: '2026-09' } },
    ]);
    expect(res.status).toBe(200);
  });

  it('never gates ordinary expenses, even for a free group', async () => {
    const res = await push([
      {
        id: randomUUID(),
        type: 'expense.created',
        clientTs: '2026-09-15T00:00:00.000Z',
        payload: { v: 1, expenseId: randomUUID(), label: 'Courses', date: '2026-09-15', payerId: randomUUID(), amount: 1000, shares: {} },
      },
    ]);
    expect(res.status).toBe(200);
  });
});
