// Invoked once a day by a plain OS crontab entry on the VPS, e.g.:
//   0 8 * * * cd /opt/zero && node apps/api/dist/renewal-reminder-cron.js >> /var/log/zero-renewal.log 2>&1
// Not an always-on scheduler — see `renewal-reminder.ts` for why this is
// safe to run more than once a day (it only ever matches one specific day
// per subscription's billing cycle).
import { createDatabase } from './db/client.js';
import { PostgresEventStore } from './event-store.postgres.js';
import { ResendEmailProvider } from './email-provider.resend.js';
import { StripePaymentProvider } from './payment-provider.stripe.js';
import { sendDueRenewalReminders } from './renewal-reminder.js';
import { PostgresSubscriptionStore } from './subscription-store.postgres.js';

const databaseUrl = process.env['DATABASE_URL'];
const stripeSecretKey = process.env['STRIPE_SECRET_KEY'];
const stripeWebhookSecret = process.env['STRIPE_WEBHOOK_SECRET'];
const stripePriceMonthly = process.env['STRIPE_PRICE_MONTHLY'];
const stripePriceYearly = process.env['STRIPE_PRICE_YEARLY'];
const stripePriceLifetime = process.env['STRIPE_PRICE_LIFETIME'];
const resendApiKey = process.env['RESEND_API_KEY'];
const resendFromAddress = process.env['RESEND_FROM_ADDRESS'];

if (!databaseUrl) throw new Error('DATABASE_URL is required');
if (!stripeSecretKey || !stripeWebhookSecret || !stripePriceMonthly || !stripePriceYearly || !stripePriceLifetime) {
  console.log('Stripe is not configured yet — nothing to remind. Skipping.');
  process.exit(0);
}
if (!resendApiKey || !resendFromAddress) {
  console.log('Resend is not configured yet — nothing to send. Skipping.');
  process.exit(0);
}

const db = createDatabase(databaseUrl);
const eventStore = new PostgresEventStore(db);
const subscriptionStore = new PostgresSubscriptionStore(db);
const paymentProvider = new StripePaymentProvider({
  secretKey: stripeSecretKey,
  webhookSecret: stripeWebhookSecret,
  priceIds: { monthly: stripePriceMonthly, yearly: stripePriceYearly, lifetime: stripePriceLifetime },
});
const emailProvider = new ResendEmailProvider({ apiKey: resendApiKey, fromAddress: resendFromAddress });

const sent = await sendDueRenewalReminders(eventStore, subscriptionStore, paymentProvider, emailProvider);
console.log(`Sent ${sent.length} renewal reminder(s).`, sent);
