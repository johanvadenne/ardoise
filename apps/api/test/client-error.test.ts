import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryInviteStore } from '../src/invite-store.memory.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';

/**
 * Ce que le service worker d'un appareil rapporte de lui-même quand il
 * plante — la seule fenêtre accessible à distance sur une exception qui,
 * autrement, n'apparaît nulle part.
 */
describe('POST /v1/client-error', () => {
  function buildApp() {
    return createApp({
      eventStore: new InMemoryEventStore(),
      inviteStore: new InMemoryInviteStore(),
      storage: new InMemoryStorage(),
      subscriptionStore: new InMemorySubscriptionStore(),
      paymentProvider: new InMemoryPaymentProvider(),
      deviceTokenSecret: 'test-secret',
    });
  }

  it('accepte un rapport sans aucune authentification', async () => {
    // Sans jeton d'appareil : un worker qui plante peut n'avoir jamais eu de
    // session valide à joindre. Une route qui exigerait une authentification
    // perdrait exactement les rapports les plus utiles.
    const res = await buildApp().request('/v1/client-error', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'non-precached-url :: [{"url":"/"}]', context: 'error' }),
    });
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('accepte un rapport minimal, sans pile ni contexte', async () => {
    const res = await buildApp().request('/v1/client-error', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'erreur' }),
    });
    expect(res.status).toBe(202);
  });

  it('refuse un corps qui ne colle pas au schéma, sans planter', async () => {
    const res = await buildApp().request('/v1/client-error', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ notAMessage: true }),
    });
    expect(res.status).toBe(400);
  });

  it('refuse un corps qui n’est pas du JSON valide, sans planter', async () => {
    const res = await buildApp().request('/v1/client-error', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'ceci n’est pas du JSON',
    });
    expect(res.status).toBe(400);
  });
});
