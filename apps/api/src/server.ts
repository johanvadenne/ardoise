import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { createDatabase } from './db/client.js';
import { PostgresEventStore } from './event-store.postgres.js';
import { PostgresInviteStore } from './invite-store.postgres.js';
import type { EmailProvider } from './email-provider.js';
import { ResendEmailProvider } from './email-provider.resend.js';
import { PostgresMemberEmailStore } from './member-email-store.postgres.js';
import { PostgresMemberIbanStore } from './member-iban-store.postgres.js';
import { parseEncryptionKey } from './crypto/secret-box.js';
import { createEcbRateProvider } from './rate-provider.ecb.js';
import { PostgresDeviceRevocationStore } from './device-revocation-store.postgres.js';
import { PostgresPushSubscriptionStore } from './push-subscription-store.postgres.js';
import { PostgresFcmTokenStore } from './fcm-token-store.postgres.js';
import { createWebPushSender, noopPushSender, type PushSender } from './push-sender.js';
import { combinePushSenders, createFcmSender, parseServiceAccountJson } from './fcm-sender.js';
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

// Resend non plus n'a pas de compte réel : sans clé, le récapitulatif
// mensuel n'est simplement pas envoyé, et rien d'autre ne change.
const resendApiKey = process.env['RESEND_API_KEY'];
const resendFrom = process.env['RESEND_FROM_ADDRESS'];
const publicAppUrl = process.env['PUBLIC_APP_URL'] ?? '';

const emailProvider: EmailProvider | null =
  resendApiKey && resendFrom
    ? new ResendEmailProvider({ apiKey: resendApiKey, fromAddress: resendFrom })
    : null;

// Sans cette clé, le stockage partagé d'IBAN est refusé par l'API — on ne
// range jamais une coordonnée bancaire en clair. Générer une clé :
//   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
const ibanKeyRaw = process.env['IBAN_ENCRYPTION_KEY'];
const ibanEncryptionKey = ibanKeyRaw ? parseEncryptionKey(ibanKeyRaw) : null;

// Les notifications du téléphone. Sans paire de clés VAPID, rien n'est envoyé
// et l'écran de réglage le dit : l'application tourne exactement comme avant.
// Générer une paire :
//   npx web-push generate-vapid-keys
const vapidPublicKey = process.env['VAPID_PUBLIC_KEY'] ?? '';
const vapidPrivateKey = process.env['VAPID_PRIVATE_KEY'] ?? '';
const vapidSubject = process.env['VAPID_SUBJECT'] ?? 'mailto:contact@vad-n.fr';

// Second transport, pour l'application Android (Capacitor) : voir
// `fcm-sender.ts`. Sans compte de service, ce canal reste silencieux — le
// Web Push ci-dessus continue de fonctionner pour le site. Le fichier
// `google-services.json` téléchargé depuis la console Firebase contient déjà
// tout, y compris pour le client ; le compte de service est un fichier
// distinct, généré dans Paramètres du projet → Comptes de service → Générer
// une nouvelle clé privée, collé tel quel dans cette variable.
const fcmServiceAccountJson = process.env['FCM_SERVICE_ACCOUNT_JSON'];

const db = createDatabase(databaseUrl);
const pushSubscriptionStore = new PostgresPushSubscriptionStore(db);
const fcmTokenStore = new PostgresFcmTokenStore(db);

const webPushSender: PushSender =
  vapidPublicKey && vapidPrivateKey
    ? createWebPushSender(
        pushSubscriptionStore,
        { publicKey: vapidPublicKey, privateKey: vapidPrivateKey, subject: vapidSubject },
        publicAppUrl,
      )
    : noopPushSender;

const fcmSender: PushSender = fcmServiceAccountJson
  ? createFcmSender(fcmTokenStore, parseServiceAccountJson(fcmServiceAccountJson), publicAppUrl)
  : noopPushSender;

const app = createApp({
  eventStore: new PostgresEventStore(db),
  inviteStore: new PostgresInviteStore(db),
  storage: new FilesystemStorage(attachmentsDir),
  subscriptionStore: new PostgresSubscriptionStore(db),
  paymentProvider,
  deviceTokenSecret,
  memberEmailStore: new PostgresMemberEmailStore(db),
  memberIbanStore: new PostgresMemberIbanStore(db),
  ibanEncryptionKey,
  emailProvider,
  publicAppUrl,
  // Les taux de change (V2, lot B2). Aucune clé, aucun compte : la BCE publie
  // ses taux de référence en accès libre. Injoignable, la route répond
  // « indisponible » et la saisie manuelle prend le relais.
  rateProvider: createEcbRateProvider(),
  deviceRevocationStore: new PostgresDeviceRevocationStore(db),
  pushSubscriptionStore,
  fcmTokenStore,
  pushSender: combinePushSenders([webPushSender, fcmSender]),
  vapidPublicKey,
});

serve({ fetch: app.fetch, port }, (info) => {
  console.log(`Ardoise API listening on http://localhost:${info.port}`);
});
