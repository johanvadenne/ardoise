import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { InMemoryEmailProvider } from '../src/email-provider.memory.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryInviteStore } from '../src/invite-store.memory.js';
import { InMemoryMemberEmailStore } from '../src/member-email-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';
import { signDeviceToken } from '../src/auth/device-token.js';

const SECRET = 'test-secret';

describe('récapitulatif par email', () => {
  let store: InMemoryEventStore;
  let emails: InMemoryMemberEmailStore;
  let mailer: InMemoryEmailProvider;
  let app: ReturnType<typeof createApp>;
  let groupId: string;
  let alice: string;
  let bob: string;
  let token: string;

  beforeEach(async () => {
    store = new InMemoryEventStore();
    emails = new InMemoryMemberEmailStore();
    mailer = new InMemoryEmailProvider();

    groupId = randomUUID();

    // Clôturer une période est réservé aux groupes abonnés (section 8) : sans
    // cette ligne, la clôture partirait en 403 et rien ne serait envoyé.
    const subscriptions = new InMemorySubscriptionStore();
    await subscriptions.upsert({
      groupId,
      stripeCustomerId: 'cus_test',
      stripeSubscriptionId: 'sub_test',
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 30 * 24 * 3600 * 1000).toISOString(),
      plan: 'monthly',
    });

    app = createApp({
      eventStore: store,
      inviteStore: new InMemoryInviteStore(),
      storage: new InMemoryStorage(),
      subscriptionStore: subscriptions,
      paymentProvider: new InMemoryPaymentProvider(),
      deviceTokenSecret: SECRET,
      memberEmailStore: emails,
      emailProvider: mailer,
      publicAppUrl: 'https://zero.example',
    });

    alice = randomUUID();
    bob = randomUUID();
    token = await signDeviceToken({ sub: randomUUID(), groupId, memberId: alice }, SECRET);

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
        {
          id: randomUUID(),
          type: 'expense.created',
          clientTs: new Date().toISOString(),
          payload: {
            v: 1,
            expenseId: randomUUID(),
            label: 'Courses',
            date: '2026-09-04',
            payerId: alice,
            amount: 100_00,
            shares: { [alice]: 50_00, [bob]: 50_00 },
          },
        },
      ],
      { deviceId: randomUUID() },
    );
  });

  const auth = () => ({ Authorization: `Bearer ${token}` });

  async function linkEmail(memberId: string, email: string) {
    return app.request(`/v1/groups/${groupId}/members/${memberId}/email`, {
      method: 'PUT',
      headers: { ...auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
  }

  async function closeSeptember() {
    return app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { ...auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            id: randomUUID(),
            type: 'period.closed',
            clientTs: new Date().toISOString(),
            payload: { v: 1, periodId: '2026-09' },
          },
        ],
      }),
    });
  }

  it('links an email to a member and reads it back', async () => {
    expect((await linkEmail(bob, 'bob@example.com')).status).toBe(204);

    const res = await app.request(`/v1/groups/${groupId}/members/${bob}/email`, { headers: auth() });
    expect(await res.json()).toEqual({ email: 'bob@example.com' });
  });

  it('rejects a malformed address', async () => {
    expect((await linkEmail(bob, 'pas-une-adresse')).status).toBe(400);
  });

  it('refuses to link an address to someone who is not in the group', async () => {
    expect((await linkEmail(randomUUID(), 'x@example.com')).status).toBe(404);
  });

  it('sends a recap to every linked member when a period is closed', async () => {
    await linkEmail(alice, 'alice@example.com');
    await linkEmail(bob, 'bob@example.com');

    expect((await closeSeptember()).status).toBe(200);
    // L'envoi ne bloque pas la réponse : on laisse la micro-tâche s'exécuter.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mailer.recaps.map((r) => r.to).sort()).toEqual([
      'alice@example.com',
      'bob@example.com',
    ]);
    const toBob = mailer.recaps.find((r) => r.to === 'bob@example.com');
    expect(toBob?.details).toMatchObject({
      groupName: 'La Coloc',
      memberName: 'Bob',
      month: '2026-09',
      balanceCents: -50_00,
      owedCents: 50_00,
      groupTotalCents: 100_00,
    });
    expect(toBob?.details.unsubscribeUrl).toContain('https://zero.example/recap/');
  });

  it('sends nothing to a member who asked for no notifications', async () => {
    await linkEmail(bob, 'bob@example.com');
    await app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { ...auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            id: randomUUID(),
            type: 'member.notification_prefs_updated',
            clientTs: new Date().toISOString(),
            payload: { v: 1, memberId: bob, level: 'none' },
          },
        ],
      }),
    });

    await closeSeptember();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mailer.recaps).toHaveLength(0);
  });

  /** Le lien de consultation : sans compte, sans application, en lecture seule. */
  it('serves a read-only recap from the link token alone, with no device token', async () => {
    await linkEmail(bob, 'bob@example.com');
    const record = await emails.find(groupId, bob);

    const res = await app.request(`/v1/recap/${record!.token}?mois=2026-09`);
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body.groupName).toBe('La Coloc');
    expect(body.recap.memberName).toBe('Bob');
    expect(body.recap.lines).toHaveLength(1);
    expect(body.recap.balance).toBe(-50_00);
  });

  it('404s an unknown link token', async () => {
    expect((await app.request('/v1/recap/nimportequoi')).status).toBe(404);
  });

  it('unsubscribes in one click, and stops sending afterwards', async () => {
    await linkEmail(bob, 'bob@example.com');
    const record = await emails.find(groupId, bob);

    const res = await app.request(`/v1/recap/${record!.token}/unsubscribe`, { method: 'POST' });
    expect(res.status).toBe(204);
    expect(await emails.find(groupId, bob)).toBeNull();

    await closeSeptember();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mailer.recaps).toHaveLength(0);
  });

  /** Se désinscrire deux fois ne doit pas ressembler à une erreur. */
  it('answers 204 to an unsubscribe with an unknown token', async () => {
    const res = await app.request('/v1/recap/deja-parti/unsubscribe', { method: 'POST' });
    expect(res.status).toBe(204);
  });

  it('issues a fresh token when the address changes, invalidating the old link', async () => {
    await linkEmail(bob, 'bob@example.com');
    const first = (await emails.find(groupId, bob))!.token;

    await linkEmail(bob, 'bob.new@example.com');
    const second = (await emails.find(groupId, bob))!.token;

    expect(second).not.toBe(first);
    expect((await app.request(`/v1/recap/${first}`)).status).toBe(404);
  });

  it('wipes the addresses when the group is deleted', async () => {
    await linkEmail(bob, 'bob@example.com');
    const res = await app.request(`/v1/groups/${groupId}`, { method: 'DELETE', headers: auth() });
    expect(res.status).toBe(204);
    expect(await emails.listForGroup(groupId)).toEqual([]);
  });
});
