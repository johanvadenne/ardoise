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

function fakeImageFile(bytes = 4): File {
  return new File([new Uint8Array(bytes).fill(7)], 'photo.webp', { type: 'image/webp' });
}

describe('attachments', () => {
  let store: InMemoryEventStore;
  let storage: InMemoryStorage;
  let app: ReturnType<typeof createApp>;
  let groupId: string;
  let token: string;

  beforeEach(async () => {
    store = new InMemoryEventStore();
    storage = new InMemoryStorage();
    app = createApp({
      eventStore: store,
      inviteStore: new InMemoryInviteStore(),
      storage,
      subscriptionStore: new InMemorySubscriptionStore(),
      paymentProvider: new InMemoryPaymentProvider(),
      deviceTokenSecret: SECRET,
    });
    groupId = randomUUID();
    token = await signDeviceToken({ sub: randomUUID(), groupId, memberId: randomUUID() }, SECRET);
  });

  async function upload(expenseId: string, file: File = fakeImageFile()) {
    const form = new FormData();
    form.append('expenseId', expenseId);
    form.append('file', file);
    return app.request(`/v1/groups/${groupId}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
  }

  it('requires a device token', async () => {
    const form = new FormData();
    form.append('expenseId', 'e1');
    form.append('file', fakeImageFile());
    const res = await app.request(`/v1/groups/${groupId}/attachments`, { method: 'POST', body: form });
    expect(res.status).toBe(401);
  });

  it('uploads a file and stores it under a group-namespaced key', async () => {
    const res = await upload('e1');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.attachmentId).toEqual(expect.any(String));
    expect(body.storageKey).toBe(`${groupId}/${body.attachmentId}.webp`);
    expect(await storage.get(body.storageKey)).not.toBeNull();
  });

  it('rejects a request missing the file', async () => {
    const form = new FormData();
    form.append('expenseId', 'e1');
    const res = await app.request(`/v1/groups/${groupId}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    expect(res.status).toBe(400);
  });

  it('rejects a request missing the expenseId', async () => {
    const form = new FormData();
    form.append('file', fakeImageFile());
    const res = await app.request(`/v1/groups/${groupId}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
    });
    expect(res.status).toBe(400);
  });

  it('rejects a file over the size safety net', async () => {
    const res = await upload('e1', fakeImageFile(6 * 1024 * 1024));
    expect(res.status).toBe(413);
  });

  it('serves the uploaded bytes back with their content type', async () => {
    const expenseId = randomUUID();
    const uploadRes = await upload(expenseId);
    const { attachmentId } = await uploadRes.json();

    // The attachment only exists once the journal knows about it — the
    // upload alone stores bytes, it doesn't create the projection entry.
    await app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            id: randomUUID(),
            type: 'attachment.added',
            clientTs: new Date().toISOString(),
            payload: { v: 1, attachmentId, expenseId, storageKey: `${groupId}/${attachmentId}.webp` },
          },
        ],
      }),
    });

    const getRes = await app.request(`/v1/groups/${groupId}/attachments/${attachmentId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('content-type')).toBe('image/webp');
    const bytes = new Uint8Array(await getRes.arrayBuffer());
    expect(bytes).toEqual(new Uint8Array(4).fill(7));
  });

  /**
   * La régression qui rendait les justificatifs inutilisables : le client
   * téléverse, met `attachment.added` dans sa file locale, puis demande
   * aussitôt l'image. Le journal du serveur ne connaît pas encore
   * l'identifiant — et l'image doit malgré tout s'afficher.
   */
  it('serves a freshly uploaded file before its event has synced', async () => {
    const uploadRes = await upload(randomUUID());
    const { attachmentId } = await uploadRes.json();

    // Aucun POST /events ici, volontairement.
    const getRes = await app.request(`/v1/groups/${groupId}/attachments/${attachmentId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });

    expect(getRes.status).toBe(200);
    expect(getRes.headers.get('content-type')).toBe('image/webp');
    expect(new Uint8Array(await getRes.arrayBuffer())).toEqual(new Uint8Array(4).fill(7));
  });

  it('404s a GET for an attachment the journal does not know about', async () => {
    const res = await app.request(`/v1/groups/${groupId}/attachments/${randomUUID()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(res.status).toBe(404);
  });

  it('deletes the stored bytes for a known attachment', async () => {
    const uploadRes = await upload(randomUUID());
    const { attachmentId, storageKey } = await uploadRes.json();
    await app.request(`/v1/groups/${groupId}/events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        events: [
          {
            id: randomUUID(),
            type: 'attachment.added',
            clientTs: new Date().toISOString(),
            payload: { v: 1, attachmentId, expenseId: randomUUID(), storageKey },
          },
        ],
      }),
    });

    const deleteRes = await app.request(`/v1/groups/${groupId}/attachments/${attachmentId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(deleteRes.status).toBe(204);
    expect(await storage.get(storageKey)).toBeNull();
  });

  it('accepts an upload comfortably under the per-group quota', async () => {
    const events = Array.from({ length: 3 }, (_, i) => ({
      id: randomUUID(),
      type: 'attachment.added' as const,
      clientTs: new Date().toISOString(),
      payload: { v: 1 as const, attachmentId: randomUUID(), expenseId: 'e1', storageKey: `${groupId}/f${i}.webp` },
    }));
    await store.append(groupId, events, { deviceId: randomUUID() });

    const res = await upload('e1');
    expect(res.status).toBe(200);
  });

  it('rejects an upload once the per-group quota is reached', async () => {
    // MAX_ATTACHMENTS_PER_GROUP in app.ts — kept in sync here since it's not
    // exported; a real quota test needs to actually reach the ceiling.
    const QUOTA = 500;
    const events = Array.from({ length: QUOTA }, (_, i) => ({
      id: randomUUID(),
      type: 'attachment.added' as const,
      clientTs: new Date().toISOString(),
      payload: { v: 1 as const, attachmentId: randomUUID(), expenseId: 'e1', storageKey: `${groupId}/f${i}.webp` },
    }));
    await store.append(groupId, events, { deviceId: randomUUID() });

    const res = await upload('e1');
    expect(res.status).toBe(403);
  });
});
