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

function expenseCreatedEvent(groupId: string, overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: randomUUID(),
    type: 'expense.created' as const,
    clientTs: new Date().toISOString(),
    payload: {
      v: 1,
      expenseId: randomUUID(),
      label: 'Courses',
      date: '2026-09-13',
      payerId: randomUUID(),
      amount: 1000,
      shares: { alice: 500, bob: 500 },
    },
    ...overrides,
  };
}

describe('Ardoise API', () => {
  let store: InMemoryEventStore;
  let inviteStore: InMemoryInviteStore;
  let app: ReturnType<typeof createApp>;
  let groupId: string;
  let token: string;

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
    token = await signDeviceToken(
      { sub: randomUUID(), groupId, memberId: randomUUID() },
      SECRET,
    );
  });

  it('rejects requests without a bearer token', async () => {
    const res = await app.request(`/v1/groups/${groupId}/snapshot`);
    expect(res.status).toBe(401);
  });

  it('rejects a token issued for a different group', async () => {
    const otherGroupToken = await signDeviceToken(
      { sub: randomUUID(), groupId: randomUUID(), memberId: randomUUID() },
      SECRET,
    );
    const res = await app.request(`/v1/groups/${groupId}/snapshot`, {
      headers: { Authorization: `Bearer ${otherGroupToken}` },
    });
    expect(res.status).toBe(403);
  });

  it('rejects a token signed with the wrong secret', async () => {
    const forged = await signDeviceToken(
      { sub: randomUUID(), groupId, memberId: randomUUID() },
      'wrong-secret',
    );
    const res = await app.request(`/v1/groups/${groupId}/snapshot`, {
      headers: { Authorization: `Bearer ${forged}` },
    });
    expect(res.status).toBe(401);
  });

  it('rejects a malformed event batch', async () => {
    const res = await app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [{ nonsense: true }] }),
    });
    expect(res.status).toBe(400);
  });

  it('rejects an expense missing its label or date', async () => {
    const event = expenseCreatedEvent(groupId, {
      payload: { ...expenseCreatedEvent(groupId).payload, label: undefined, date: undefined },
    });
    const res = await app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [event] }),
    });
    expect(res.status).toBe(400);
  });

  it('rejects an empty batch', async () => {
    const res = await app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [] }),
    });
    expect(res.status).toBe(400);
  });

  it('accepts a valid event and assigns it a seq', async () => {
    const event = expenseCreatedEvent(groupId);
    const res = await app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [event] }),
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.results).toEqual([{ id: event.id, seq: 1 }]);
  });

  it('is idempotent: replaying the same event id returns the original seq', async () => {
    const event = expenseCreatedEvent(groupId);
    const push = () =>
      app.request(`/v1/groups/${groupId}/events`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: [event] }),
      });

    const first = await (await push()).json();
    const second = await (await push()).json();
    expect(first.results).toEqual(second.results);

    const listRes = await app.request(`/v1/groups/${groupId}/events?since=0`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { events } = await listRes.json();
    expect(events).toHaveLength(1);
  });

  it('pulls only events strictly after the given cursor', async () => {
    const e1 = expenseCreatedEvent(groupId);
    const e2 = expenseCreatedEvent(groupId);
    await app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [e1, e2] }),
    });

    const res = await app.request(`/v1/groups/${groupId}/events?since=1`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const { events } = await res.json();
    expect(events).toHaveLength(1);
    expect(events[0].id).toBe(e2.id);
  });

  it('rejects a negative or non-numeric since cursor', async () => {
    const res = await app.request(`/v1/groups/${groupId}/events?since=-1`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(400);
  });

  it('builds a snapshot that reflects every pushed event, with the current seq', async () => {
    const memberId = randomUUID();
    const memberAdded = {
      id: randomUUID(),
      type: 'member.added' as const,
      clientTs: new Date().toISOString(),
      payload: { v: 1, memberId, name: 'Alice' },
    };
    const expense = {
      id: randomUUID(),
      type: 'expense.created' as const,
      clientTs: new Date().toISOString(),
      payload: {
        v: 1,
        expenseId: randomUUID(),
        label: 'Loyer',
        date: '2026-09-13',
        payerId: memberId,
        amount: 2000,
        shares: { [memberId]: 2000 },
      },
    };

    await app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [memberAdded, expense] }),
    });

    const res = await app.request(`/v1/groups/${groupId}/snapshot`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const body = await res.json();
    expect(body.seq).toBe(2);
    expect(body.projections.members).toMatchObject([
      { memberId, name: 'Alice', removed: false },
    ]);
    expect(body.projections.expenses[0].shares).toEqual({ [memberId]: 2000 });
  });

  it('keeps groups isolated from one another', async () => {
    const otherGroupId = randomUUID();
    const otherToken = await signDeviceToken(
      { sub: randomUUID(), groupId: otherGroupId, memberId: randomUUID() },
      SECRET,
    );

    await app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ events: [expenseCreatedEvent(groupId)] }),
    });

    const res = await app.request(`/v1/groups/${otherGroupId}/snapshot`, {
      headers: { Authorization: `Bearer ${otherToken}` },
    });
    const body = await res.json();
    expect(body.seq).toBe(0);
    expect(body.projections.expenses).toEqual([]);
  });
});

describe('CORS', () => {
  // Local dev runs the web app and API on different ports (see the "how to
  // test on your phone" walkthrough) — without CORS headers, every fetch
  // from the browser fails with a generic "NetworkError", never even
  // reaching this server's logs. There are no cookies anywhere in this app
  // (auth is a bearer token the client attaches itself), so a permissive
  // origin carries no CSRF risk.
  function buildApp() {
    return createApp({
      eventStore: new InMemoryEventStore(),
      inviteStore: new InMemoryInviteStore(),
      storage: new InMemoryStorage(),
      subscriptionStore: new InMemorySubscriptionStore(),
      paymentProvider: new InMemoryPaymentProvider(),
      deviceTokenSecret: SECRET,
    });
  }

  it('answers a preflight OPTIONS request with permissive CORS headers', async () => {
    const app = buildApp();
    const res = await app.request('/v1/groups', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://192.168.1.50:5173',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });

  it('includes the CORS header on a real cross-origin response', async () => {
    const app = buildApp();
    const res = await app.request('/v1/groups', {
      method: 'POST',
      headers: { Origin: 'http://192.168.1.50:5173', 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Coloc', currency: 'EUR', founderName: 'Alice' }),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
  });
});
