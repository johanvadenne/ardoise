import { randomBytes, randomUUID } from 'node:crypto';
import {
  computeBalances,
  computeLoans,
  computeMonthlyRecap,
  computeProjections,
  generateEventId,
  gateAttachmentUpload,
  isEntitled,
  isLoanActive,
  isValidIban,
  memberCan,
  permissionDenialReason,
  normalizeIban,
  projectionsToJSON,
  type Subscription,
  type WireEvent,
} from '@zero/core';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { z } from 'zod';
import { hashInviteToken, issueInviteToken } from './auth/invite-token.js';
import type { AuthVariables } from './auth/middleware.js';
import { deviceAuth } from './auth/middleware.js';
import { signDeviceToken } from './auth/device-token.js';
import type { EmailProvider } from './email-provider.js';
import type { EventStore } from './event-store.js';
import type { InviteStore } from './invite-store.js';
import { InMemoryMemberEmailStore } from './member-email-store.memory.js';
import { InMemoryMemberIbanStore } from './member-iban-store.memory.js';
import type { MemberIbanStore } from './member-iban-store.js';
import { open, seal, SecretBoxError } from './crypto/secret-box.js';
import type { MemberEmailStore } from './member-email-store.js';
import { sendClosureRecaps } from './recap-mailer.js';
import { WebhookSignatureError, type PaymentProvider, type PricingPlan } from './payment-provider.js';
import { findLockedIncomingEvent } from './period-lock.js';
import { captureError } from './sentry.js';
import { InMemoryDeviceRevocationStore } from './device-revocation-store.memory.js';
import { InMemoryPushSubscriptionStore } from './push-subscription-store.memory.js';
import type { PushSubscriptionStore } from './push-subscription-store.js';
import { InMemoryFcmTokenStore } from './fcm-token-store.memory.js';
import type { FcmTokenStore } from './fcm-token-store.js';
import { planPushMessages } from './push-notifications.js';
import { noopPushSender, type PushSender } from './push-sender.js';
import type { DeviceRevocationStore } from './device-revocation-store.js';
import type { RateProvider } from './rate-provider.js';
import type { Storage } from './storage.js';
import type { SubscriptionRecord, SubscriptionStore } from './subscription-store.js';
import { actorOrDefault, findRoleDenial } from './role-gate.js';
import { findGatedIncomingEvent } from './subscription-gate.js';
import { incomingEventSchema, toDomainEvent } from './wire.js';

export interface AppDeps {
  readonly eventStore: EventStore;
  readonly inviteStore: InviteStore;
  readonly storage: Storage;
  readonly subscriptionStore: SubscriptionStore;
  /** `null` when Stripe isn't configured yet — checkout/webhook routes answer `payments_not_configured` instead of crashing. */
  readonly paymentProvider: PaymentProvider | null;
  readonly deviceTokenSecret: string;
  /** Les adresses email rattachées (V1.1, lot C). Par défaut en mémoire : sans `emailProvider`, rien n'est jamais envoyé, donc rien n'est perdu. `server.ts` passe l'adaptateur Postgres. */
  readonly memberEmailStore?: MemberEmailStore;
  /** `null` quand Resend n'est pas configuré — le récapitulatif n'est simplement pas envoyé, comme Stripe absent n'empêche pas l'application de tourner. */
  readonly emailProvider?: EmailProvider | null;
  /** Racine publique de l'application web, pour bâtir les liens de consultation et de désinscription. */
  readonly publicAppUrl?: string;
  /** Les IBAN synchronisés (V1.1, lot A), toujours chiffrés au repos. */
  readonly memberIbanStore?: MemberIbanStore;
  /** `null` sans clé configurée : le stockage synchronisé d'IBAN est alors refusé, plutôt que d'écrire en clair. */
  readonly ibanEncryptionKey?: Buffer | null;
  /**
   * La source des taux de change (V2, lot B2). Absente, la route répond
   * « indisponible » et l'écran demande le taux à la main : aucune
   * fonctionnalité ne s'arrête, aucune conversion n'est inventée.
   */
  readonly rateProvider?: RateProvider | null;
  /**
   * Les appareils révoqués (V2, lot B5). Index dérivé du journal — par défaut
   * en mémoire, ce qui suffit aux tests mais **ne survit pas à un redémarrage** :
   * `server.ts` passe l'adaptateur Postgres.
   */
  readonly deviceRevocationStore?: DeviceRevocationStore;
  /** Les abonnements aux notifications du téléphone. Hors journal : donnée personnelle. */
  readonly pushSubscriptionStore?: PushSubscriptionStore;
  /**
   * Les jetons Firebase Cloud Messaging de l'application Android (Capacitor).
   * Second transport, distinct des abonnements Web Push ci-dessus : voir
   * `fcm-token-store.ts`.
   */
  readonly fcmTokenStore?: FcmTokenStore;
  /**
   * L'envoi des notifications. Par défaut, celui qui ne fait rien : sans clés
   * VAPID ni compte de service Firebase configurés, l'application tourne
   * exactement comme avant, et personne ne reçoit rien — plutôt qu'une erreur
   * à chaque dépense.
   */
  readonly pushSender?: PushSender;
  /** La clé publique VAPID, servie au client. Vide : aucune notification possible. */
  readonly vapidPublicKey?: string;
}

const MAX_EVENTS_PER_BATCH = 500;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/**
 * Dix ans. Une clé de secours ne sert qu'un jour, et ce jour-là il ne faut pas
 * découvrir qu'elle a expiré. Elle reste révocable comme n'importe quelle
 * invitation, et n'ouvre l'accès qu'à un seul membre.
 */
const RECOVERY_KEY_TTL_MS = 10 * 365 * 24 * 60 * 60 * 1000;
/** Client targets ~150 KB (compression spec); this is only a safety net. */
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
/** A technical cap, not the Lot 4 "20 free" billing tier — just anti-abuse. */
const MAX_ATTACHMENTS_PER_GROUP = 500;

const batchSchema = z.object({
  events: z.array(incomingEventSchema).min(1).max(MAX_EVENTS_PER_BATCH),
});

const sinceQuerySchema = z.coerce.number().int().min(0);
const redeemBodySchema = z.object({ memberId: z.string().uuid() });
const createGroupSchema = z.object({
  name: z.string().min(1),
  currency: z.string().length(3),
  founderName: z.string().min(1),
  /** Étiquette de type (coloc, vacances…). Purement descriptive. */
  kind: z.string().min(1).max(40).optional(),
  /**
   * Les autres membres, nommés dès la création. Ils n'ont ni compte ni
   * appareil : ce sont des places dans le groupe, qu'une invitation reliera
   * plus tard à un téléphone — ou jamais.
   */
  memberNames: z.array(z.string().min(1).max(80)).max(30).optional(),
});
const checkoutBodySchema = z.object({
  plan: z.enum(['monthly', 'yearly', 'lifetime']) satisfies z.ZodType<PricingPlan>,
  successUrl: z.string().url(),
  cancelUrl: z.string().url(),
});
const emailBodySchema = z.object({ email: z.string().email().max(254) });
const ibanBodySchema = z.object({ iban: z.string().min(15).max(42) });
// Le rôle porté par un lien d'invitation (V2, lot B5). Facultatif : un lien
// sans rôle laisse le nouveau venu au rôle par défaut, comme avant ce lot.
const inviteBodySchema = z.object({ role: z.enum(['admin', 'contributor', 'reader']).optional() });
// L'abonnement aux notifications, tel que le navigateur le rend. Le membre
// n'y figure pas : il vient du jeton d'appareil, sans quoi n'importe qui
// s'abonnerait aux notifications de n'importe qui.
const pushSubscriptionSchema = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(200) }),
});
// Le jeton FCM de l'application Android. Comme pour l'abonnement Web Push
// ci-dessus, le membre vient du jeton d'appareil, jamais du corps de la
// requête.
const fcmTokenSchema = z.object({ token: z.string().min(1).max(4096) });

// Volontairement permissif : un appareil qui plante n'est pas en état de
// respecter un format strict, et l'objectif est de voir l'erreur, pas de la
// rejeter pour une virgule de trop.
const clientErrorSchema = z.object({
  message: z.string().max(2000),
  stack: z.string().max(4000).optional(),
  context: z.string().max(200).optional(),
  url: z.string().max(500).optional(),
  userAgent: z.string().max(300).optional(),
});

/**
 * Le jeton d'un lien de consultation. 256 bits d'aléa : il ouvre les données
 * d'un groupe en lecture, il ne doit donc pas pouvoir se deviner, et il n'a
 * aucune raison d'être court — personne ne le tape à la main, il est cliqué
 * depuis un email.
 */
function issueRecapToken(): string {
  return randomBytes(32).toString('base64url');
}

async function loadGroupProjections(eventStore: EventStore, groupId: string) {
  const stored = await eventStore.listAll(groupId);
  return computeProjections(stored.map(toDomainEvent));
}

/** The group's `'none'` status (section 8) is simply the absence of a row — no explicit free-tier record is ever written. */
function toSubscription(record: SubscriptionRecord | null): Subscription {
  if (!record) return { status: 'none', currentPeriodEnd: null };
  return { status: record.status, currentPeriodEnd: record.currentPeriodEnd };
}

export function createApp({
  eventStore,
  inviteStore,
  storage,
  subscriptionStore,
  paymentProvider,
  deviceTokenSecret,
  memberEmailStore = new InMemoryMemberEmailStore(),
  memberIbanStore = new InMemoryMemberIbanStore(),
  ibanEncryptionKey = null,
  emailProvider = null,
  publicAppUrl = '',
  rateProvider = null,
  deviceRevocationStore = new InMemoryDeviceRevocationStore(),
  pushSubscriptionStore = new InMemoryPushSubscriptionStore(),
  fcmTokenStore = new InMemoryFcmTokenStore(),
  pushSender = noopPushSender,
  vapidPublicKey = '',
}: AppDeps) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.onError((err, c) => {
    captureError(err);
    return c.json({ error: 'internal_error', message: 'Une erreur interne est survenue.' }, 500);
  });

  // No cookies are ever used (auth is a bearer device token the client
  // attaches itself), so there's no CSRF surface to protect by restricting
  // origin — real security is the token, not where the request came from.
  // Same-origin deployment (see infra/Caddyfile) never even hits this path;
  // it only matters for local dev, where the web app and API run on
  // different ports.
  app.use('*', cors());

  app.use(
    '/v1/groups/:id/*',
    deviceAuth(deviceTokenSecret, (deviceId) => deviceRevocationStore.isRevoked(deviceId)),
  );

  // Public: a device token scoped to the group can't exist before the group
  // does. "Un seul membre doit pouvoir faire fonctionner le groupe" (section
  // 4): filling this form is the founder's entire signup.
  app.post('/v1/groups', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsedBody = createGroupSchema.safeParse(body);
    if (!parsedBody.success) {
      return c.json(
        { error: 'invalid_body', message: 'Nom, devise ou nom du fondateur invalide.', details: parsedBody.error.flatten() },
        400,
      );
    }

    const groupId = randomUUID();
    const memberId = randomUUID();
    const deviceId = randomUUID();
    const clientTs = new Date().toISOString();
    const { name, currency, founderName, kind, memberNames } = parsedBody.data;

    const events: WireEvent[] = [
      {
        id: generateEventId(),
        type: 'group.created',
        clientTs,
        payload: { v: 1, groupId, name, currency, ...(kind ? { kind } : {}) },
      },
      {
        id: generateEventId(),
        type: 'member.added',
        clientTs,
        // Le fondateur entre le jour où le groupe naît — c'est très exactement
        // la valeur par défaut que demande la V1.1 (§ 2) pour `effective_date`.
        payload: { v: 1, memberId, name: founderName, effectiveDate: clientTs.slice(0, 10) },
      },
      {
        id: generateEventId(),
        type: 'device.linked',
        clientTs,
        payload: { v: 1, deviceId, memberId },
      },
      // Les autres membres nommés à la création. Ils entrent le même jour que
      // le groupe, comme le fondateur : c'est la valeur par défaut que demande
      // la V1.1 (§ 2), et elle est exacte ici.
      ...(memberNames ?? []).map(
        (memberName): WireEvent => ({
          id: generateEventId(),
          type: 'member.added',
          clientTs,
          payload: {
            v: 1,
            memberId: randomUUID(),
            name: memberName,
            effectiveDate: clientTs.slice(0, 10),
          },
        }),
      ),
    ];
    await eventStore.append(groupId, events, { deviceId });

    const deviceToken = await signDeviceToken({ sub: deviceId, groupId, memberId }, deviceTokenSecret);
    return c.json({ groupId, memberId, deviceId, deviceToken });
  });

  /**
   * Les taux de référence d'un jour donné (V2, lot B2).
   *
   * Publique et sans jeton : elle ne dit rien d'un groupe ni de personne, elle
   * recopie une publication de la Banque centrale européenne. L'exposer ici
   * plutôt que de laisser le navigateur appeler la BCE évite un appel
   * inter-origines que la BCE n'autorise pas, et mutualise le cache entre tous
   * les clients.
   *
   * Répond 503 quand aucun taux n'est disponible — source absente, injoignable,
   * ou date antérieure à l'historique publié. Ce n'est pas une panne : l'écran
   * bascule sur la saisie manuelle, qui de toute façon prime.
   */
  app.get('/v1/rates', async (c) => {
    const date = c.req.query('date') ?? new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return c.json({ error: 'invalid_query', message: 'Date attendue au format AAAA-MM-JJ.' }, 400);
    }

    const table = rateProvider ? await rateProvider.ratesOn(date) : null;
    if (!table) {
      return c.json(
        {
          error: 'rate_unavailable',
          message: 'Aucun taux de référence disponible pour cette date. Saisissez-le à la main.',
        },
        503,
      );
    }

    return c.json({
      base: table.base,
      asOf: table.asOf,
      rates: Object.fromEntries(table.rates),
    });
  });

  // Publiques, authentifiées par le seul jeton du lien : elles servent
  // quelqu'un qui n'a ni compte, ni application, ni jeton d'appareil. Elles
  // vivent donc hors du préfixe protégé par `deviceAuth`.
  app.get('/v1/recap/:token', async (c) => {
    const record = await memberEmailStore.findByToken(c.req.param('token'));
    if (!record) {
      return c.json({ error: 'link_not_found', message: 'Ce lien n’est plus valide.' }, 404);
    }

    const month = c.req.query('mois') ?? new Date().toISOString().slice(0, 7);
    const stored = await eventStore.listAll(record.groupId);
    const events = stored.map(toDomainEvent);
    const projections = computeProjections(events);
    const group = [...projections.groups.values()][0];
    const recap = computeMonthlyRecap(projections, computeBalances(events), record.memberId, month);
    if (!group || !recap) {
      return c.json({ error: 'link_not_found', message: 'Ce lien n’est plus valide.' }, 404);
    }

    // Strictement en lecture, et strictement ce membre-là : le jeton n'ouvre
    // jamais le groupe entier ni la moindre écriture.
    return c.json({
      groupName: group.name,
      currency: group.currency,
      email: record.email,
      recap,
    });
  });

  // « Désinscription en un clic, obligatoire » (V1.1, lot C). Aucune
  // confirmation, aucun formulaire, aucune question : un clic et c'est fini.
  app.post('/v1/recap/:token/unsubscribe', async (c) => {
    const record = await memberEmailStore.findByToken(c.req.param('token'));
    // Toujours 204, même pour un jeton inconnu : se désinscrire deux fois ne
    // doit pas ressembler à une erreur, et la réponse ne doit pas révéler
    // si un jeton existe.
    if (record) await memberEmailStore.remove(record.groupId, record.memberId);
    return c.body(null, 204);
  });

  app.post('/v1/groups/:id/events', async (c) => {
    const groupId = c.req.param('id');

    const body: unknown = await c.req.json().catch(() => null);
    const parsedBody = batchSchema.safeParse(body);
    if (!parsedBody.success) {
      return c.json(
        { error: 'invalid_body', message: 'Lot d’événements invalide.', details: parsedBody.error.flatten() },
        400,
      );
    }

    const existing = await eventStore.listAll(groupId);
    const lockedEvent = findLockedIncomingEvent(existing, parsedBody.data.events);
    if (lockedEvent) {
      return c.json(
        {
          error: 'period_locked',
          message: 'Cette dépense appartient à une période clôturée. Rouvrez la période pour la modifier.',
          eventId: lockedEvent.id,
        },
        409,
      );
    }

    // Le contrôle des rôles (V2, lot B5) passe **avant** celui de
    // l'abonnement : « vous n'avez pas le droit » est une meilleure réponse que
    // « c'est une fonction payante » à quelqu'un qui n'aurait de toute façon
    // pas eu ce droit. Le journal est déjà lu pour le verrou de période.
    const denial = findRoleDenial(
      parsedBody.data.events,
      [...computeProjections(existing.map(toDomainEvent)).members.values()],
      c.get('device').memberId,
    );
    if (denial) {
      return c.json(
        { error: 'forbidden_role', message: denial.reason, eventId: denial.event.id },
        403,
      );
    }

    const subscriptionRecord = await subscriptionStore.find(groupId);
    // Le seuil du forfait gratuit porte sur les prêts **actifs** : on les
    // compte depuis le journal déjà lu pour le verrou de période.
    const activeLoans = [...computeLoans(existing.map(toDomainEvent)).values()].filter(
      isLoanActive,
    ).length;
    const gated = findGatedIncomingEvent(
      parsedBody.data.events,
      toSubscription(subscriptionRecord),
      new Date(),
      activeLoans,
    );
    if (gated) {
      return c.json(
        { error: 'feature_locked', message: gated.lock.reason, eventId: gated.event.id },
        403,
      );
    }

    const device = c.get('device');
    const results = await eventStore.append(groupId, parsedBody.data.events, {
      deviceId: device.sub,
    });

    // L'index de révocation se met à jour **après** l'écriture du journal, qui
    // reste la source de vérité (V2, lot B5). Dans l'autre ordre, un échec
    // d'écriture laisserait un appareil révoqué sans que rien ne l'explique.
    // Attendu, et non lancé en arrière-plan : un appareil qu'on croit révoqué
    // doit l'être avant que la réponse ne parte.
    for (const event of parsedBody.data.events) {
      if (event.type === 'device.revoked') {
        await deviceRevocationStore.revoke(groupId, event.payload.deviceId);
      }
    }

    // « Email mensuel à la clôture » (V1.1, lot C). Volontairement après
    // l'écriture, et sans attendre l'envoi pour répondre : personne ne doit
    // patienter derrière un serveur de mail pour voir sa clôture prise en
    // compte, et un envoi qui échoue ne doit pas faire croire que la clôture a
    // échoué.
    for (const event of parsedBody.data.events) {
      if (event.type !== 'period.closed') continue;
      void sendClosureRecaps(
        { eventStore, memberEmailStore, emailProvider, publicAppUrl },
        groupId,
        event.payload.periodId,
      ).catch(captureError);
    }

    // Notifications du téléphone. Même principe que les emails de clôture :
    // après l'écriture, sans attendre l'envoi pour répondre. Personne ne doit
    // patienter derrière un service de push pour voir sa dépense enregistrée,
    // et une notification perdue ne doit pas ressembler à une dépense perdue.
    //
    // Les projections sont recalculées avec les nouveaux événements : sans
    // ça, un membre ajouté dans le même lot ne serait pas prévenu.
    void (async () => {
      const after = await loadGroupProjections(eventStore, groupId);
      const messages = planPushMessages(parsedBody.data.events, after, device.memberId);
      await pushSender.send(groupId, messages);
    })().catch(captureError);

    return c.json({ results });
  });

  // --- Clé de secours ---------------------------------------------------

  /**
   * Un jeton personnel, à ranger ailleurs que dans le navigateur.
   *
   * Le trou qu'il bouche : l'accès à un groupe tient à un jeton d'appareil
   * rangé dans le navigateur. Le vider, perdre le téléphone, et c'est fini —
   * les données restent sur le serveur, mais plus personne ne les atteint.
   * Dans un groupe à plusieurs, un autre membre réinvite ; seul, il n'y a
   * aucun recours.
   *
   * C'est une invitation ordinaire, à deux différences près : elle dure des
   * années, et elle est **réservée à un membre**. Aucun concept nouveau, donc
   * aucun nouveau chemin d'authentification à sécuriser.
   */
  app.post('/v1/groups/:id/recovery-key', async (c) => {
    const groupId = c.req.param('id');
    const memberId = c.get('device').memberId;

    const projections = await loadGroupProjections(eventStore, groupId);
    const member = projections.members.get(memberId);
    if (!member || member.removed) {
      return c.json({ error: 'member_not_found', message: 'Membre introuvable.' }, 404);
    }

    const { token, tokenHash } = issueInviteToken();
    const expiresAt = new Date(Date.now() + RECOVERY_KEY_TTL_MS).toISOString();
    await inviteStore.create({ tokenHash, groupId, expiresAt, memberId });

    return c.json({ token, expiresAt });
  });

  // --- Notifications du téléphone (Web Push) ---------------------------

  // Publique et sans authentification : c'est une clé **publique**, et le
  // client en a besoin avant de pouvoir s'abonner. Servie par le serveur
  // plutôt que figée à la compilation, pour qu'une rotation de clés ne
  // demande pas de reconstruire l'application web.
  app.get('/v1/push/vapid-public-key', (c) => c.json({ publicKey: vapidPublicKey }));

  /**
   * Ce que le service worker d'un appareil rapporte de lui-même quand il
   * plante — sans USB, sans ordinateur, sans rien demander à personne.
   *
   * Une exception au niveau supérieur d'un service worker n'apparaît nulle
   * part d'accessible à distance : pas dans les journaux serveur, pas dans un
   * inspecteur qu'on n'a pas sous la main. Cette route existe précisément
   * parce qu'un tel silence a coûté deux jours de recherche sur un vrai bug.
   * Publique et sans authentification à dessein : un worker qui plante peut
   * n'avoir jamais eu de session valide à joindre.
   */
  app.post('/v1/client-error', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = clientErrorSchema.safeParse(body);
    if (!parsed.success) return c.json({ ok: false }, 400);
    console.error('[client-error]', JSON.stringify(parsed.data));
    captureError(new Error(`client: ${parsed.data.message}`));
    return c.json({ ok: true }, 202);
  });

  app.put('/v1/groups/:id/push-subscription', async (c) => {
    const groupId = c.req.param('id');
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = pushSubscriptionSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'invalid_body', message: 'Abonnement invalide.' }, 400);
    }

    await pushSubscriptionStore.upsert({
      groupId,
      // Le membre vient du jeton d'appareil, jamais du corps de la requête :
      // sinon n'importe qui s'abonnerait aux notifications de n'importe qui.
      memberId: c.get('device').memberId,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      createdAt: new Date().toISOString(),
    });

    return c.json({ ok: true });
  });

  /**
   * Une notification de test, envoyée à ses propres appareils.
   *
   * Sans ça, vérifier que les notifications marchent demandait deux personnes
   * et deux téléphones : on ne se notifie jamais soi-même, donc quelqu'un qui
   * teste seul ne reçoit rien et conclut à une panne. Ce bouton isole le seul
   * maillon qu'on ne peut pas voir depuis le serveur : l'affichage.
   */
  app.post('/v1/groups/:id/push-test', async (c) => {
    const groupId = c.req.param('id');
    // Le nombre d'appareils réellement touchés, et pas un `ok: true` de
    // complaisance : zéro veut dire « aucun appareil enregistré pour vous dans
    // ce groupe », ce qui est exactement ce qu'il faut savoir. Annoncer un
    // succès dans ce cas fait chercher la panne au mauvais endroit.
    const delivered = await pushSender.send(groupId, [
      {
        memberId: c.get('device').memberId,
        title: 'Ardoise',
        body: 'Notification de test : tout fonctionne.',
        path: '',
      },
    ]);
    return c.json({ delivered });
  });

  app.delete('/v1/groups/:id/push-subscription', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = z.object({ endpoint: z.string().min(1) }).safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'invalid_body', message: 'Abonnement invalide.' }, 400);
    }
    await pushSubscriptionStore.remove(parsed.data.endpoint);
    return c.json({ ok: true });
  });

  // --- Notifications du téléphone (Firebase Cloud Messaging) -----------

  // Second transport, pour l'application Android (Capacitor) : une WebView
  // n'expose pas l'API Push du navigateur, contrairement à Chrome. Voir
  // `fcm-sender.ts`.
  app.put('/v1/groups/:id/fcm-token', async (c) => {
    const groupId = c.req.param('id');
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = fcmTokenSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'invalid_body', message: 'Jeton invalide.' }, 400);
    }

    await fcmTokenStore.upsert({
      groupId,
      memberId: c.get('device').memberId,
      token: parsed.data.token,
      createdAt: new Date().toISOString(),
    });

    return c.json({ ok: true });
  });

  app.delete('/v1/groups/:id/fcm-token', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsed = fcmTokenSchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'invalid_body', message: 'Jeton invalide.' }, 400);
    }
    await fcmTokenStore.remove(parsed.data.token);
    return c.json({ ok: true });
  });

  // --- Récapitulatif par email (V1.1, lot C) ---------------------------

  app.put('/v1/groups/:id/members/:memberId/email', async (c) => {
    const groupId = c.req.param('id');
    const memberId = c.req.param('memberId');

    const body: unknown = await c.req.json().catch(() => null);
    const parsed = emailBodySchema.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: 'invalid_body', message: 'Adresse email invalide.' }, 400);
    }

    const projections = await loadGroupProjections(eventStore, groupId);
    if (!projections.members.has(memberId)) {
      return c.json({ error: 'member_not_found', message: 'Ce membre n’existe pas.' }, 404);
    }

    // Le jeton est régénéré à chaque changement d’adresse : un lien envoyé à
    // l’ancienne adresse cesse aussitôt d’ouvrir quoi que ce soit.
    const existing = await memberEmailStore.find(groupId, memberId);
    await memberEmailStore.upsert({
      groupId,
      memberId,
      email: parsed.data.email,
      token: existing && existing.email === parsed.data.email ? existing.token : issueRecapToken(),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    });

    return c.body(null, 204);
  });

  app.delete('/v1/groups/:id/members/:memberId/email', async (c) => {
    await memberEmailStore.remove(c.req.param('id'), c.req.param('memberId'));
    return c.body(null, 204);
  });

  app.get('/v1/groups/:id/members/:memberId/email', async (c) => {
    const record = await memberEmailStore.find(c.req.param('id'), c.req.param('memberId'));
    return c.json({ email: record?.email ?? null });
  });

  // --- IBAN synchronisé, chiffré au repos (V1.1, lot A) ----------------

  app.put('/v1/groups/:id/members/:memberId/iban', async (c) => {
    if (!ibanEncryptionKey) {
      // Sans clé, on refuse plutôt que d'écrire une coordonnée bancaire en
      // clair. Le mode « local à l'appareil » reste disponible côté client.
      return c.json(
        { error: 'encryption_not_configured', message: 'Le stockage partagé d’IBAN n’est pas disponible.' },
        501,
      );
    }

    const groupId = c.req.param('id');
    const memberId = c.req.param('memberId');

    const parsed = ibanBodySchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) {
      return c.json({ error: 'invalid_body', message: 'IBAN invalide.' }, 400);
    }

    const iban = normalizeIban(parsed.data.iban);
    // La clé de contrôle est vérifiée **avant** de chiffrer : un IBAN faux
    // chiffré reste un IBAN faux, et enverrait de l’argent ailleurs.
    if (!isValidIban(iban)) {
      return c.json({ error: 'invalid_iban', message: 'Cet IBAN n’est pas valide.' }, 400);
    }

    const projections = await loadGroupProjections(eventStore, groupId);
    if (!projections.members.has(memberId)) {
      return c.json({ error: 'member_not_found', message: 'Ce membre n’existe pas.' }, 404);
    }

    const existing = await memberIbanStore.find(groupId, memberId);
    await memberIbanStore.upsert({
      groupId,
      memberId,
      sealedIban: seal(iban, ibanEncryptionKey),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    });
    return c.body(null, 204);
  });

  app.get('/v1/groups/:id/members/:memberId/iban', async (c) => {
    const record = await memberIbanStore.find(c.req.param('id'), c.req.param('memberId'));
    if (!record) return c.json({ iban: null });
    if (!ibanEncryptionKey) {
      return c.json(
        { error: 'encryption_not_configured', message: 'Impossible de lire cet IBAN.' },
        501,
      );
    }

    try {
      return c.json({ iban: open(record.sealedIban, ibanEncryptionKey) });
    } catch (err) {
      // Donnée altérée ou clé changée : on ne rend jamais un IBAN douteux.
      if (err instanceof SecretBoxError) {
        return c.json({ error: 'iban_unreadable', message: 'Cet IBAN est illisible et doit être ressaisi.' }, 409);
      }
      throw err;
    }
  });

  app.delete('/v1/groups/:id/members/:memberId/iban', async (c) => {
    await memberIbanStore.remove(c.req.param('id'), c.req.param('memberId'));
    return c.body(null, 204);
  });

  app.get('/v1/groups/:id/events', async (c) => {
    const groupId = c.req.param('id');

    const parsedSince = sinceQuerySchema.safeParse(c.req.query('since') ?? '0');
    if (!parsedSince.success) {
      return c.json({ error: 'invalid_since', message: 'Curseur de synchronisation invalide.' }, 400);
    }

    const events = await eventStore.listSince(groupId, parsedSince.data);
    return c.json({ events });
  });

  app.get('/v1/groups/:id/snapshot', async (c) => {
    const groupId = c.req.param('id');

    const stored = await eventStore.listAll(groupId);
    const projections = computeProjections(stored.map(toDomainEvent));
    const seq = stored.reduce((max, event) => Math.max(max, event.seq), 0);

    return c.json({ seq, projections: projectionsToJSON(projections) });
  });

  app.post('/v1/groups/:id/invites', async (c) => {
    const groupId = c.req.param('id');

    // Créer une invitation est un geste d'administrateur : il fait entrer
    // quelqu'un dans le groupe, au même titre que `member.added`.
    const projections = await loadGroupProjections(eventStore, groupId);
    const actor = actorOrDefault([...projections.members.values()], c.get('device').memberId);
    if (!memberCan(actor, 'manage_members')) {
      return c.json(
        { error: 'forbidden_role', message: permissionDenialReason('manage_members') },
        403,
      );
    }

    const body: unknown = await c.req.json().catch(() => null);
    const parsedBody = inviteBodySchema.safeParse(body ?? {});
    if (!parsedBody.success) {
      return c.json({ error: 'invalid_body', message: 'Rôle invalide.' }, 400);
    }

    const { token, tokenHash } = issueInviteToken();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
    await inviteStore.create({
      tokenHash,
      groupId,
      expiresAt,
      ...(parsedBody.data.role ? { role: parsedBody.data.role } : {}),
    });

    return c.json({ token, expiresAt, role: parsedBody.data.role ?? null });
  });

  app.delete('/v1/groups/:id/invites/:token', async (c) => {
    const groupId = c.req.param('id');
    const tokenHash = hashInviteToken(c.req.param('token'));

    const invite = await inviteStore.find(tokenHash);
    if (invite && invite.groupId === groupId) {
      await inviteStore.revoke(tokenHash);
    }

    return c.body(null, 204);
  });

  // Public: no device token exists yet — the invite token IS the credential.
  app.get('/v1/invites/:token', async (c) => {
    const tokenHash = hashInviteToken(c.req.param('token'));
    const invite = await inviteStore.find(tokenHash);
    if (!invite) return c.json({ error: 'invite_not_found', message: "Ce lien d'invitation n'existe pas." }, 404);
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
      return c.json({ error: 'invite_expired', message: "Ce lien d'invitation a expiré." }, 410);
    }

    const projections = await loadGroupProjections(eventStore, invite.groupId);
    const group = projections.groups.get(invite.groupId);

    return c.json({
      groupId: invite.groupId,
      groupName: group?.name ?? null,
      members: [...projections.members.values()].filter((member) => !member.removed),
    });
  });

  app.post('/v1/invites/:token/redeem', async (c) => {
    const tokenHash = hashInviteToken(c.req.param('token'));
    const invite = await inviteStore.find(tokenHash);
    if (!invite) return c.json({ error: 'invite_not_found', message: "Ce lien d'invitation n'existe pas." }, 404);
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
      return c.json({ error: 'invite_expired', message: "Ce lien d'invitation a expiré." }, 410);
    }

    const body: unknown = await c.req.json().catch(() => null);
    const parsedBody = redeemBodySchema.safeParse(body);
    if (!parsedBody.success) {
      return c.json(
        { error: 'invalid_body', message: 'Membre invalide.', details: parsedBody.error.flatten() },
        400,
      );
    }

    const projections = await loadGroupProjections(eventStore, invite.groupId);
    const member = projections.members.get(parsedBody.data.memberId);
    if (!member || member.removed) {
      return c.json({ error: 'member_not_found', message: 'Ce membre est introuvable dans le groupe.' }, 404);
    }

    const deviceId = randomUUID();
    const clientTs = new Date().toISOString();
    const events: WireEvent[] = [
      {
        id: generateEventId(),
        type: 'device.linked',
        clientTs,
        payload: { v: 1, deviceId, memberId: member.memberId },
      },
    ];

    // Le rôle porté par le lien (V2, lot B5) est appliqué **au moment où l'on
    // entre**, et pas laissé à régler après coup : sinon il existe une fenêtre
    // pendant laquelle le nouveau venu a tous les droits et où personne n'a
    // encore pensé à les lui retirer.
    //
    // On ne l'applique pas à quelqu'un qui a déjà un rôle : un lien de
    // rattachement d'un second appareil ne doit pas rétrograder un
    // administrateur qui rejoint depuis sa tablette.
    // Une clé de secours ne rouvre l'accès qu'à son propriétaire. Sans ce
    // contrôle, un jeton valable dix ans permettrait d'entrer sous l'identité
    // de n'importe quel membre du groupe : ce serait un passe, pas une clé.
    if (invite.memberId && invite.memberId !== member.memberId) {
      return c.json(
        {
          error: 'wrong_member',
          message: 'Cette clé de secours ne concerne pas ce membre.',
        },
        403,
      );
    }

    if (invite.role && member.role === undefined) {
      events.push({
        id: generateEventId(),
        type: 'member.role_set',
        clientTs,
        payload: { v: 1, memberId: member.memberId, role: invite.role },
      });
    }

    await eventStore.append(invite.groupId, events, { deviceId });

    const deviceToken = await signDeviceToken(
      { sub: deviceId, groupId: invite.groupId, memberId: member.memberId },
      deviceTokenSecret,
    );

    return c.json({ deviceToken, groupId: invite.groupId, memberId: member.memberId, deviceId });
  });

  app.post('/v1/groups/:id/attachments', async (c) => {
    const groupId = c.req.param('id');

    const body = await c.req.parseBody().catch(() => null);
    const file = body?.['file'];
    const expenseId = body?.['expenseId'];
    if (!(file instanceof File) || typeof expenseId !== 'string' || expenseId.length === 0) {
      return c.json({ error: 'invalid_body', message: 'Fichier ou identifiant de dépense manquant.' }, 400);
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return c.json({ error: 'file_too_large', message: 'Le fichier est trop volumineux.' }, 413);
    }

    const projections = await loadGroupProjections(eventStore, groupId);
    if (projections.attachments.size >= MAX_ATTACHMENTS_PER_GROUP) {
      return c.json(
        { error: 'quota_exceeded', message: 'Ce groupe a atteint son quota de justificatifs.' },
        403,
      );
    }

    const subscriptionRecord = await subscriptionStore.find(groupId);
    const attachmentLock = gateAttachmentUpload(
      toSubscription(subscriptionRecord),
      projections.attachments.size,
      new Date(),
    );
    if (attachmentLock.locked) {
      return c.json({ error: 'feature_locked', message: attachmentLock.reason }, 403);
    }

    const attachmentId = randomUUID();
    const storageKey = `${groupId}/${attachmentId}.webp`;
    const data = new Uint8Array(await file.arrayBuffer());
    await storage.put(storageKey, { data, contentType: file.type || 'image/webp' });

    return c.json({ attachmentId, storageKey });
  });

  app.get('/v1/groups/:id/attachments/:attachmentId', async (c) => {
    const groupId = c.req.param('id');
    const attachmentId = c.req.param('attachmentId');

    const projections = await loadGroupProjections(eventStore, groupId);
    const attachment = projections.attachments.get(attachmentId);

    /**
     * Le justificatif se lit dès qu'il est **stocké**, sans attendre que
     * l'événement `attachment.added` ait fait l'aller-retour de
     * synchronisation.
     *
     * C'est ce couplage qui cassait l'affichage : le client téléverse, met
     * l'événement dans sa file d'attente locale, puis demande aussitôt
     * l'image — que le serveur refusait en 404 parce que son journal ne
     * connaissait pas encore l'identifiant. La vignette restait vide, pour
     * de bon, tant qu'aucune synchronisation n'était déclenchée depuis un
     * autre écran.
     *
     * Le repli reste sûr : la route est déjà derrière `deviceAuth` du groupe,
     * et la clé de stockage est préfixée par `groupId` — on ne peut donc pas
     * lire le fichier d'un autre groupe. Un justificatif supprimé n'a plus
     * d'octets en magasin et repart bien en 404.
     */
    const storageKey = attachment?.storageKey ?? `${groupId}/${attachmentId}.webp`;

    const file = await storage.get(storageKey);
    if (!file) return c.json({ error: 'attachment_not_found', message: 'Justificatif introuvable.' }, 404);

    // Uint8Array's type param is technically ArrayBufferLike (which includes
    // SharedArrayBuffer); ours always comes from readFile/arrayBuffer(),
    // which never produce one, so this narrowing to Hono's stricter type is safe.
    return c.body(file.data as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': file.contentType });
  });

  app.delete('/v1/groups/:id/attachments/:attachmentId', async (c) => {
    const groupId = c.req.param('id');
    const attachmentId = c.req.param('attachmentId');

    const projections = await loadGroupProjections(eventStore, groupId);
    const attachment = projections.attachments.get(attachmentId);
    if (attachment) {
      await storage.delete(attachment.storageKey);
    }

    return c.body(null, 204);
  });

  // GDPR erasure (section 10: "suppression réelle"), not a soft delete —
  // wipes the group's journal, attachments, invites and subscription
  // record outright. The client is expected to have already offered the
  // member a full JSON export before calling this.
  app.delete('/v1/groups/:id', async (c) => {
    const groupId = c.req.param('id');

    const projections = await loadGroupProjections(eventStore, groupId);
    for (const attachment of projections.attachments.values()) {
      await storage.delete(attachment.storageKey);
    }

    const subscriptionRecord = await subscriptionStore.find(groupId);
    if (paymentProvider && subscriptionRecord?.stripeSubscriptionId) {
      try {
        await paymentProvider.cancelSubscription(subscriptionRecord.stripeSubscriptionId);
      } catch (err) {
        // The erasure right takes priority over Stripe being reachable —
        // an orphaned subscription left behind here has to be caught and
        // canceled by hand, but the group's data must still be wiped.
        captureError(err);
      }
    }
    await subscriptionStore.delete(groupId);
    await inviteStore.revokeAllForGroup(groupId);
    // Les adresses email partent avec le reste : la suppression est réelle
    // (section 10), et une adresse survivant à son groupe serait précisément la
    // donnée orpheline que le RGPD interdit de garder.
    await memberEmailStore.removeAllForGroup(groupId);
    await memberIbanStore.removeAllForGroup(groupId);
    // Plus de groupe, plus de jetons à révoquer : la liste n'aurait plus rien
    // à garder, et elle est de toute façon reconstructible depuis le journal.
    await deviceRevocationStore.removeAllForGroup(groupId);
    // Les abonnements aux notifications aussi : une URL d'endpoint identifie
    // un appareil, et l'effacement d'un groupe doit être complet.
    await pushSubscriptionStore.removeForGroup(groupId);
    await fcmTokenStore.removeForGroup(groupId);
    await eventStore.deleteGroup(groupId);

    return c.body(null, 204);
  });

  app.get('/v1/groups/:id/subscription', async (c) => {
    const groupId = c.req.param('id');
    const record = await subscriptionStore.find(groupId);
    const subscription = toSubscription(record);
    return c.json({
      status: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd,
      entitled: isEntitled(subscription, new Date()),
      plan: record?.plan ?? null,
    });
  });

  app.post('/v1/groups/:id/checkout', async (c) => {
    const groupId = c.req.param('id');
    if (!paymentProvider) {
      return c.json(
        { error: 'payments_not_configured', message: "Les paiements ne sont pas encore configurés." },
        501,
      );
    }

    const body: unknown = await c.req.json().catch(() => null);
    const parsedBody = checkoutBodySchema.safeParse(body);
    if (!parsedBody.success) {
      return c.json(
        { error: 'invalid_body', message: 'Offre ou URL de retour invalide.', details: parsedBody.error.flatten() },
        400,
      );
    }

    const existing = await subscriptionStore.find(groupId);
    const { url } = await paymentProvider.createCheckoutSession({
      groupId,
      plan: parsedBody.data.plan,
      existingStripeCustomerId: existing?.stripeCustomerId ?? null,
      successUrl: parsedBody.data.successUrl,
      cancelUrl: parsedBody.data.cancelUrl,
    });
    return c.json({ url });
  });

  // L215-1-1 : résiliation en trois clics, directement dans l'appli — jamais besoin d'appeler ou d'écrire.
  app.post('/v1/groups/:id/subscription/cancel', async (c) => {
    const groupId = c.req.param('id');
    if (!paymentProvider) {
      return c.json(
        { error: 'payments_not_configured', message: 'Les paiements ne sont pas encore configurés.' },
        501,
      );
    }

    const record = await subscriptionStore.find(groupId);
    if (!record || !record.stripeSubscriptionId) {
      return c.json(
        { error: 'no_active_subscription', message: "Ce groupe n'a pas d'abonnement actif à résilier." },
        404,
      );
    }

    await paymentProvider.cancelSubscription(record.stripeSubscriptionId);
    return c.body(null, 204);
  });

  // Public: Stripe calls this directly — no device token exists for it.
  app.post('/v1/stripe/webhook', async (c) => {
    if (!paymentProvider) {
      return c.json(
        { error: 'payments_not_configured', message: 'Les paiements ne sont pas encore configurés.' },
        501,
      );
    }

    const rawBody = await c.req.text();
    const signature = c.req.header('stripe-signature');

    try {
      const event = await paymentProvider.parseWebhookEvent(rawBody, signature);
      if (!event) return c.body(null, 200);

      switch (event.type) {
        case 'checkout.completed':
          await subscriptionStore.upsert({
            groupId: event.groupId,
            stripeCustomerId: event.stripeCustomerId,
            stripeSubscriptionId: event.stripeSubscriptionId,
            status: event.plan === 'lifetime' ? 'lifetime' : 'active',
            currentPeriodEnd: event.currentPeriodEnd,
            plan: event.plan,
          });
          break;
        case 'subscription.updated': {
          const existing = await subscriptionStore.find(event.groupId);
          // Shouldn't happen: `checkout.completed` always creates the row first.
          if (!existing) break;
          await subscriptionStore.upsert({
            ...existing,
            stripeSubscriptionId: event.stripeSubscriptionId,
            status: event.status,
            currentPeriodEnd: event.currentPeriodEnd,
          });
          break;
        }
        case 'subscription.deleted': {
          const existing = await subscriptionStore.find(event.groupId);
          if (existing) {
            await subscriptionStore.upsert({ ...existing, status: 'canceled' });
          }
          break;
        }
      }

      return c.body(null, 200);
    } catch (err) {
      if (err instanceof WebhookSignatureError) {
        return c.json({ error: 'invalid_signature', message: 'Signature de webhook invalide.' }, 400);
      }
      throw err;
    }
  });

  return app;
}
