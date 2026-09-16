import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryInviteStore } from '../src/invite-store.memory.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';
import { InMemoryDeviceRevocationStore } from '../src/device-revocation-store.memory.js';
import { signDeviceToken } from '../src/auth/device-token.js';
import { permissionFor } from '../src/role-gate.js';

const SECRET = 'test-secret';

describe('rôles à la frontière de l’API', () => {
  let store: InMemoryEventStore;
  let revocations: InMemoryDeviceRevocationStore;
  let app: ReturnType<typeof createApp>;
  let groupId: string;
  let adminId: string;
  let readerId: string;
  let adminDeviceId: string;
  let readerDeviceId: string;

  /** Un jeton pour un membre et un appareil donnés. */
  async function tokenFor(memberId: string, deviceId: string) {
    return signDeviceToken({ sub: deviceId, groupId, memberId }, SECRET);
  }

  async function post(token: string, payload: Record<string, unknown>, type: string) {
    return app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        events: [{ id: randomUUID(), type, clientTs: new Date().toISOString(), payload }],
      }),
    });
  }

  function expensePayload() {
    return {
      v: 2,
      expenseId: randomUUID(),
      label: 'Courses',
      date: '2026-09-15',
      payers: { [adminId]: 1000 },
      amount: 1000,
      shares: { [adminId]: 1000 },
    };
  }

  beforeEach(async () => {
    store = new InMemoryEventStore();
    revocations = new InMemoryDeviceRevocationStore();
    app = createApp({
      eventStore: store,
      inviteStore: new InMemoryInviteStore(),
      storage: new InMemoryStorage(),
      subscriptionStore: new InMemorySubscriptionStore(),
      paymentProvider: new InMemoryPaymentProvider(),
      deviceTokenSecret: SECRET,
      deviceRevocationStore: revocations,
    });

    groupId = randomUUID();
    adminId = randomUUID();
    readerId = randomUUID();
    adminDeviceId = randomUUID();
    readerDeviceId = randomUUID();

    const clientTs = new Date().toISOString();
    await store.append(groupId, [
      {
        id: randomUUID(),
        type: 'member.added',
        clientTs,
        payload: { v: 1, memberId: adminId, name: 'Alice' },
      },
      {
        id: randomUUID(),
        type: 'member.added',
        clientTs,
        payload: { v: 1, memberId: readerId, name: 'Bob' },
      },
      {
        id: randomUUID(),
        type: 'member.role_set',
        clientTs,
        payload: { v: 1, memberId: adminId, role: 'admin' },
      },
      {
        id: randomUUID(),
        type: 'member.role_set',
        clientTs,
        payload: { v: 1, memberId: readerId, role: 'reader' },
      },
      {
        id: randomUUID(),
        type: 'device.linked',
        clientTs,
        payload: { v: 1, deviceId: readerDeviceId, memberId: readerId },
      },
    ], { deviceId: adminDeviceId });
  });

  it('lets an admin write anything', async () => {
    const token = await tokenFor(adminId, adminDeviceId);
    expect((await post(token, expensePayload(), 'expense.created')).status).toBe(200);
  });

  it('refuses every write from a read-only member', async () => {
    const token = await tokenFor(readerId, readerDeviceId);
    const res = await post(token, expensePayload(), 'expense.created');

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toBe('forbidden_role');
    expect(body.message).toContain('lecture seule');
  });

  /** Ce qui n'arrive que dans sa propre boîte mail reste son affaire. */
  it('still lets a read-only member silence their own emails', async () => {
    const token = await tokenFor(readerId, readerDeviceId);
    const res = await post(
      token,
      { v: 1, memberId: readerId, level: 'none' },
      'member.notification_prefs_updated',
    );
    expect(res.status).toBe(200);
  });

  it('refuses a period closure from a contributor', async () => {
    const contributorId = randomUUID();
    await store.append(groupId, [
      {
        id: randomUUID(),
        type: 'member.added',
        clientTs: new Date().toISOString(),
        payload: { v: 1, memberId: contributorId, name: 'Chloé' },
      },
      {
        id: randomUUID(),
        type: 'member.role_set',
        clientTs: new Date().toISOString(),
        payload: { v: 1, memberId: contributorId, role: 'contributor' },
      },
    ], { deviceId: adminDeviceId });

    const token = await tokenFor(contributorId, randomUUID());
    expect((await post(token, expensePayload(), 'expense.created')).status).toBe(200);

    const closure = await post(token, { v: 1, periodId: '2026-09' }, 'period.closed');
    expect(closure.status).toBe(403);
    expect((await closure.json()).message).toContain('clôturer');
  });

  it('refuses a contributor trying to hand themselves the keys', async () => {
    const contributorId = randomUUID();
    await store.append(groupId, [
      {
        id: randomUUID(),
        type: 'member.added',
        clientTs: new Date().toISOString(),
        payload: { v: 1, memberId: contributorId, name: 'Chloé' },
      },
      {
        id: randomUUID(),
        type: 'member.role_set',
        clientTs: new Date().toISOString(),
        payload: { v: 1, memberId: contributorId, role: 'contributor' },
      },
    ], { deviceId: adminDeviceId });

    const token = await tokenFor(contributorId, randomUUID());
    const res = await post(
      token,
      { v: 1, memberId: contributorId, role: 'admin' },
      'member.role_set',
    );
    expect(res.status).toBe(403);
  });

  /**
   * Tous les groupes antérieurs à ce lot n'ont aucun événement de rôle. Ils
   * doivent continuer de fonctionner exactement comme avant — c'est le test
   * qui verrouille le choix de `DEFAULT_ROLE`.
   */
  it('changes nothing for a group that never set any role', async () => {
    const plainGroup = randomUUID();
    const memberId = randomUUID();
    await store.append(plainGroup, [
      {
        id: randomUUID(),
        type: 'member.added',
        clientTs: new Date().toISOString(),
        payload: { v: 1, memberId, name: 'Alice' },
      },
    ], { deviceId: randomUUID() });

    const token = await signDeviceToken(
      { sub: randomUUID(), groupId: plainGroup, memberId },
      SECRET,
    );
    const res = await app.request(`/v1/groups/${plainGroup}/events`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            id: randomUUID(),
            // Un geste d'administrateur qui n'est pas verrouillé par
            // l'abonnement : on teste ici le rôle, pas la facturation.
            type: 'member.added',
            clientTs: new Date().toISOString(),
            payload: { v: 1, memberId: randomUUID(), name: 'Bob' },
          },
        ],
      }),
    });
    expect(res.status).toBe(200);
  });

  describe('au moins un administrateur', () => {
    it('refuses the last admin demoting themselves', async () => {
      const token = await tokenFor(adminId, adminDeviceId);
      const res = await post(token, { v: 1, memberId: adminId, role: 'reader' }, 'member.role_set');

      expect(res.status).toBe(403);
      expect((await res.json()).message).toContain('au moins un administrateur');
    });

    it('refuses removing the last admin', async () => {
      const token = await tokenFor(adminId, adminDeviceId);
      const res = await post(token, { v: 1, memberId: adminId }, 'member.removed');
      expect(res.status).toBe(403);
    });

    /**
     * Nommer son successeur puis se retirer, dans un seul envoi : le contrôle
     * doit rejouer le lot dans l'ordre, sinon un transfert atomique serait
     * refusé alors qu'il laisse bien un administrateur.
     */
    it('accepts a hand-over sent as one batch, in order', async () => {
      const token = await tokenFor(adminId, adminDeviceId);
      const clientTs = new Date().toISOString();
      const res = await app.request(`/v1/groups/${groupId}/events`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          events: [
            {
              id: randomUUID(),
              type: 'member.role_set',
              clientTs,
              payload: { v: 1, memberId: readerId, role: 'admin' },
            },
            {
              id: randomUUID(),
              type: 'member.role_set',
              clientTs,
              payload: { v: 1, memberId: adminId, role: 'reader' },
            },
          ],
        }),
      });
      expect(res.status).toBe(200);
    });

    it('refuses the same batch sent the wrong way round', async () => {
      const token = await tokenFor(adminId, adminDeviceId);
      const clientTs = new Date().toISOString();
      const res = await app.request(`/v1/groups/${groupId}/events`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          events: [
            {
              id: randomUUID(),
              type: 'member.role_set',
              clientTs,
              payload: { v: 1, memberId: adminId, role: 'reader' },
            },
            {
              id: randomUUID(),
              type: 'member.role_set',
              clientTs,
              payload: { v: 1, memberId: readerId, role: 'admin' },
            },
          ],
        }),
      });
      expect(res.status).toBe(403);
    });
  });

  describe('révocation d’appareil', () => {
    it('stops the revoked device from writing anything more', async () => {
      const adminToken = await tokenFor(adminId, adminDeviceId);
      const revoke = await post(
        adminToken,
        { v: 1, deviceId: readerDeviceId },
        'device.revoked',
      );
      expect(revoke.status).toBe(200);

      const readerToken = await tokenFor(readerId, readerDeviceId);
      const after = await post(
        readerToken,
        { v: 1, memberId: readerId, level: 'none' },
        'member.notification_prefs_updated',
      );
      // 401 et non 403 : c'est le jeton qui ne vaut plus rien, réessayer
      // la même requête ne servirait à rien.
      expect(after.status).toBe(401);
      expect((await after.json()).error).toBe('device_revoked');
    });

    it('closes every route to it, not only the write one', async () => {
      const adminToken = await tokenFor(adminId, adminDeviceId);
      await post(adminToken, { v: 1, deviceId: readerDeviceId }, 'device.revoked');

      const readerToken = await tokenFor(readerId, readerDeviceId);
      const snapshot = await app.request(`/v1/groups/${groupId}/snapshot`, {
        headers: { authorization: `Bearer ${readerToken}` },
      });
      expect(snapshot.status).toBe(401);
    });

    it('leaves every other device alone', async () => {
      const adminToken = await tokenFor(adminId, adminDeviceId);
      await post(adminToken, { v: 1, deviceId: readerDeviceId }, 'device.revoked');

      expect((await post(adminToken, expensePayload(), 'expense.created')).status).toBe(200);
    });

    it('refuses a revocation asked by someone who is not an admin', async () => {
      const readerToken = await tokenFor(readerId, readerDeviceId);
      const res = await post(readerToken, { v: 1, deviceId: adminDeviceId }, 'device.revoked');

      expect(res.status).toBe(403);
      expect(await revocations.isRevoked(adminDeviceId)).toBe(false);
    });
  });
});

describe('permissionFor', () => {
  const event = (type: string) =>
    ({ id: 'e', type, clientTs: '', payload: {} }) as unknown as Parameters<
      typeof permissionFor
    >[0];

  it('puts roles and device revocation behind the strongest permission', () => {
    expect(permissionFor(event('member.role_set'))).toBe('manage_roles');
    expect(permissionFor(event('device.revoked'))).toBe('manage_roles');
  });

  it('treats anything unlisted as ordinary contribution', () => {
    expect(permissionFor(event('expense.created'))).toBe('contribute');
    expect(permissionFor(event('settlement.created'))).toBe('contribute');
    expect(permissionFor(event('loan.created'))).toBe('contribute');
    expect(permissionFor(event('deposit.paid'))).toBe('contribute');
  });

  /**
   * Un poids relatif pèse sur toutes les répartitions au prorata à venir : c'est
   * un réglage personnel avec un effet collectif, donc pas un réglage de
   * lecteur. Le niveau de notification, lui, ne regarde que sa propre boîte.
   */
  it('separates a personal setting with a collective effect from one without', () => {
    expect(permissionFor(event('member.weight_set'))).toBe('contribute');
    expect(permissionFor(event('member.notification_prefs_updated'))).toBeNull();
  });
});
