import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/app.js';
import { generateEncryptionKey, parseEncryptionKey } from '../src/crypto/secret-box.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryInviteStore } from '../src/invite-store.memory.js';
import { InMemoryMemberIbanStore } from '../src/member-iban-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';
import { signDeviceToken } from '../src/auth/device-token.js';

const SECRET = 'test-secret';
const IBAN = 'FR7630006000011234567890189';

describe('IBAN synchronisé', () => {
  let store: InMemoryEventStore;
  let ibans: InMemoryMemberIbanStore;
  let groupId: string;
  let memberId: string;
  let token: string;

  function build(withKey = true) {
    return createApp({
      eventStore: store,
      inviteStore: new InMemoryInviteStore(),
      storage: new InMemoryStorage(),
      subscriptionStore: new InMemorySubscriptionStore(),
      paymentProvider: new InMemoryPaymentProvider(),
      deviceTokenSecret: SECRET,
      memberIbanStore: ibans,
      ibanEncryptionKey: withKey ? parseEncryptionKey(generateEncryptionKey()) : null,
    });
  }

  beforeEach(async () => {
    store = new InMemoryEventStore();
    ibans = new InMemoryMemberIbanStore();
    groupId = randomUUID();
    memberId = randomUUID();
    token = await signDeviceToken({ sub: randomUUID(), groupId, memberId }, SECRET);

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
  });

  const auth = () => ({ Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' });

  function put(app: ReturnType<typeof createApp>, iban: string) {
    return app.request(`/v1/groups/${groupId}/members/${memberId}/iban`, {
      method: 'PUT',
      headers: auth(),
      body: JSON.stringify({ iban }),
    });
  }

  it('stores and reads back an IBAN', async () => {
    const app = build();
    expect((await put(app, IBAN)).status).toBe(204);

    const res = await app.request(`/v1/groups/${groupId}/members/${memberId}/iban`, {
      headers: auth(),
    });
    expect(await res.json()).toEqual({ iban: IBAN });
  });

  /** Ce que « chiffré » doit vouloir dire concrètement : rien de lisible en base. */
  it('never keeps the IBAN readable in storage', async () => {
    await put(build(), IBAN);
    const record = await ibans.find(groupId, memberId);

    expect(record?.sealedIban).toBeDefined();
    expect(record?.sealedIban).not.toContain(IBAN);
    expect(record?.sealedIban).not.toContain('FR76');
    expect(record?.sealedIban.startsWith('v1.')).toBe(true);
  });

  it('accepts a spaced, lower-case IBAN and normalises it', async () => {
    const app = build();
    expect((await put(app, 'fr76 3000 6000 0112 3456 7890 189')).status).toBe(204);

    const res = await app.request(`/v1/groups/${groupId}/members/${memberId}/iban`, {
      headers: auth(),
    });
    expect(await res.json()).toEqual({ iban: IBAN });
  });

  /** La clé modulo 97 est vérifiée avant chiffrement : un IBAN faux chiffré reste faux. */
  it('rejects an IBAN whose check digits do not add up', async () => {
    const res = await put(build(), 'FR7630006000011234567890188');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('invalid_iban');
  });

  it('refuses an IBAN for someone who is not in the group', async () => {
    const app = build();
    const res = await app.request(`/v1/groups/${groupId}/members/${randomUUID()}/iban`, {
      method: 'PUT',
      headers: auth(),
      body: JSON.stringify({ iban: IBAN }),
    });
    expect(res.status).toBe(404);
  });

  it('requires a device token', async () => {
    const res = await build().request(`/v1/groups/${groupId}/members/${memberId}/iban`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ iban: IBAN }),
    });
    expect(res.status).toBe(401);
  });

  /** Sans clé, on refuse d'écrire plutôt que de stocker une donnée bancaire en clair. */
  it('refuses to store anything when no encryption key is configured', async () => {
    const res = await put(build(false), IBAN);
    expect(res.status).toBe(501);
    expect(await ibans.find(groupId, memberId)).toBeNull();
  });

  it('reports an unreadable record rather than returning doubtful digits', async () => {
    await put(build(), IBAN);
    // Simule une clé changée ou une ligne altérée en base.
    const record = (await ibans.find(groupId, memberId))!;
    await ibans.upsert({ ...record, sealedIban: 'v1.AAAAAAAAAAAAAAAA.AAAAAAAAAAAAAAAAAAAAAA==.AAAA' });

    const res = await build().request(`/v1/groups/${groupId}/members/${memberId}/iban`, {
      headers: auth(),
    });
    expect(res.status).toBe(409);
  });

  it('removes the IBAN on request', async () => {
    const app = build();
    await put(app, IBAN);

    const res = await app.request(`/v1/groups/${groupId}/members/${memberId}/iban`, {
      method: 'DELETE',
      headers: auth(),
    });
    expect(res.status).toBe(204);
    expect(await ibans.find(groupId, memberId)).toBeNull();
  });

  it('wipes every IBAN when the group is deleted', async () => {
    const app = build();
    await put(app, IBAN);

    const res = await app.request(`/v1/groups/${groupId}`, {
      method: 'DELETE',
      headers: auth(),
    });
    expect(res.status).toBe(204);
    expect(await ibans.listForGroup(groupId)).toEqual([]);
  });
});
