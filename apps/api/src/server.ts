import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createDatabase } from './db/client.js';
import { PostgresEventStore } from './event-store.postgres.js';
import { PostgresInviteStore } from './invite-store.postgres.js';
import type { PaymentProvider } from './payment-provider.js';
import { StripePaymentProvider } from './payment-provider.stripe.js';
import { initSentry } from './sentry.js';
import { FilesystemStorage } from './storage.filesystem.js';
import { PostgresSubscriptionStore } from './subscription-store.postgres.js';

initSentry();

const databaseUrl = process.env['DATABASE_URL'];
const deviceTokenSecret = process.env['DEVICE_TOKEN_SECRET'];
const attachmentsDir = process.env['ATTACHMENTS_DIR'] ?? '/data/attachments';
const port = Number(process.env['PORT'] ?? '3000');

if (!databaseUrl) throw new Error('DATABASE_URL is required');
if (!deviceTokenSecret) throw new Error('DEVICE_TOKEN_SECRET is required');

// No Stripe account exists yet (Lot 4 wiring-only): unset until a real one
// is created, same posture as Sentry's DSN. The API still boots — checkout
// and webhook routes just answer `payments_not_configured` in the meantime.
const stripeSecretKey = process.env['STRIPE_SECRET_KEY'];
const stripeWebhookSecret = process.env['STRIPE_WEBHOOK_SECRET'];
const stripePriceMonthly = process.env['STRIPE_PRICE_MONTHLY'];
const stripePriceYearly = process.env['STRIPE_PRICE_YEARLY'];
const stripePriceLifetime = process.env['STRIPE_PRICE_LIFETIME'];

const paymentProvider: PaymentProvider | null =
  stripeSecretKey && stripeWebhookSecret && stripePriceMonthly && stripePriceYearly && stripePriceLifetime
    ? new StripePaymentProvider({
        secretKey: stripeSecretKey,
        webhookSecret: stripeWebhookSecret,
        priceIds: { monthly: stripePriceMonthly, yearly: stripePriceYearly, lifetime: stripePriceLifetime },
      })
    : null;

const db = createDatabase(databaseUrl);
const app = createApp({
  eventStore: new PostgresEventStore(db),
  inviteStore: new PostgresInviteStore(db),
  storage: new FilesystemStorage(attachmentsDir),
  subscriptionStore: new PostgresSubscriptionStore(db),
  paymentProvider,
  deviceTokenSecret,
});

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Zéro API listening on http://localhost:${info.port}`);
});
