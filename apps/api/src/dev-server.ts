import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { InMemoryEventStore } from './event-store.memory.js';
import { InMemoryInviteStore } from './invite-store.memory.js';
import { InMemoryPaymentProvider } from './payment-provider.memory.js';
import { InMemoryEmailProvider } from './email-provider.memory.js';
import { InMemoryMemberEmailStore } from './member-email-store.memory.js';
import { demoRates, InMemoryRateProvider } from './rate-provider.memory.js';
import { InMemoryStorage } from './storage.memory.js';
import { InMemorySubscriptionStore } from './subscription-store.memory.js';

// Local development only: no Postgres required. Data lives in process
// memory and is lost on restart — never use this for anything but poking
// at the API by hand while Docker/Postgres isn't set up yet.
const deviceTokenSecret = process.env['DEVICE_TOKEN_SECRET'] ?? 'dev-secret-do-not-use-in-prod';
const port = Number(process.env['PORT'] ?? '3000');

const app = createApp({
  eventStore: new InMemoryEventStore(),
  inviteStore: new InMemoryInviteStore(),
  storage: new InMemoryStorage(),
  subscriptionStore: new InMemorySubscriptionStore(),
  // Fake Stripe by default in dev too, so the checkout/webhook routes are pokeable by hand.
  paymentProvider: new InMemoryPaymentProvider(),
  deviceTokenSecret,
  // Faux envoyeur : les récapitulatifs s'empilent en mémoire au lieu de partir.
  memberEmailStore: new InMemoryMemberEmailStore(),
  emailProvider: new InMemoryEmailProvider(),
  publicAppUrl: 'http://localhost:5173',
  // Des taux fixes plutôt que la vraie BCE : on peut travailler hors ligne, et
  // les montants ne changent pas d'un jour à l'autre pendant qu'on teste.
  rateProvider: new InMemoryRateProvider([demoRates(new Date().toISOString().slice(0, 10))]),
});

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Ardoise API (in-memory, dev only) listening on http://localhost:${info.port}`);
});
