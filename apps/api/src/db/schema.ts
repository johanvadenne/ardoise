import {
  bigint,
  bigserial,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * The one source of truth. Append-only: rows are never updated or deleted.
 * Every other table in this file is a disposable projection, reconstructible
 * by replaying this one through `@zero/core`'s `computeProjections`.
 */
export const events = pgTable(
  'events',
  {
    id: uuid('id').primaryKey(),
    groupId: uuid('group_id').notNull(),
    seq: bigserial('seq', { mode: 'number' }).notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload').notNull(),
    actorMemberId: uuid('actor_member_id'),
    deviceId: uuid('device_id'),
    clientTs: timestamp('client_ts', { withTimezone: true }).notNull(),
    serverTs: timestamp('server_ts', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('events_group_id_seq_idx').on(table.groupId, table.seq)],
);

// --- Projections -----------------------------------------------------------
// Reconstructible in full from `events`. If lost or corrupted, replay wins.

export const groups = pgTable('groups', {
  id: uuid('id').primaryKey(),
  name: text('name').notNull(),
  currency: text('currency').notNull(),
});

export const members = pgTable('members', {
  id: uuid('id').primaryKey(),
  groupId: uuid('group_id').notNull(),
  name: text('name').notNull(),
  removed: boolean('removed').notNull().default(false),
});

export const devices = pgTable('devices', {
  id: uuid('id').primaryKey(),
  memberId: uuid('member_id').notNull(),
});

export const expenses = pgTable('expenses', {
  id: uuid('id').primaryKey(),
  groupId: uuid('group_id').notNull(),
  label: text('label').notNull(),
  date: text('date').notNull(),
  payerId: uuid('payer_id').notNull(),
  amount: bigint('amount', { mode: 'number' }).notNull(),
  category: text('category'),
  /** seq of the `expense.created` event — what a period-closure lock checks against. */
  createdSeq: bigint('created_seq', { mode: 'number' }).notNull(),
});

export const expenseShares = pgTable(
  'expense_shares',
  {
    expenseId: uuid('expense_id').notNull(),
    memberId: uuid('member_id').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.expenseId, table.memberId] })],
);

export const settlements = pgTable('settlements', {
  id: uuid('id').primaryKey(),
  groupId: uuid('group_id').notNull(),
  fromMemberId: uuid('from_member_id').notNull(),
  toMemberId: uuid('to_member_id').notNull(),
  amount: bigint('amount', { mode: 'number' }).notNull(),
});

export const recurringExpenses = pgTable('recurring_expenses', {
  id: uuid('id').primaryKey(),
  groupId: uuid('group_id').notNull(),
  label: text('label').notNull(),
  payerId: uuid('payer_id').notNull(),
  amount: bigint('amount', { mode: 'number' }),
  dayOfMonth: integer('day_of_month').notNull(),
  split: jsonb('split').notNull(),
  suspended: boolean('suspended').notNull().default(false),
});

export const splitProfiles = pgTable('split_profiles', {
  id: uuid('id').primaryKey(),
  groupId: uuid('group_id').notNull(),
  name: text('name').notNull(),
  definition: jsonb('definition').notNull(),
});

export const periods = pgTable('periods', {
  id: uuid('id').primaryKey(),
  groupId: uuid('group_id').notNull(),
  closed: boolean('closed').notNull().default(false),
  closedAtSeq: bigint('closed_at_seq', { mode: 'number' }),
});

export const attachments = pgTable('attachments', {
  id: uuid('id').primaryKey(),
  expenseId: uuid('expense_id').notNull(),
  storageKey: text('storage_key').notNull(),
});

// --- Tables hors journal -----------------------------------------------------

export const invites = pgTable('invites', {
  tokenHash: text('token_hash').primaryKey(),
  groupId: uuid('group_id').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  // Le rôle porté par le lien (V2, lot B5). Nullable : les invitations
  // antérieures n'en ont pas, et l'absence vaut le rôle par défaut.
  role: text('role'),
  // Réservé à un membre : c'est ce qui distingue une clé de secours d'une
  // invitation ordinaire. Nullable, les invitations antérieures n'en ont pas.
  memberId: uuid('member_id'),
});

export const subscriptions = pgTable('subscriptions', {
  groupId: uuid('group_id').primaryKey(),
  stripeCustomerId: text('stripe_customer_id').notNull(),
  // Null for a one-off `'lifetime'` purchase (a Checkout Session in
  // `mode: 'payment'`, not `'subscription'` — Stripe never creates a
  // subscription object for those).
  stripeSubscriptionId: text('stripe_subscription_id'),
  status: text('status').notNull(),
  // Null for `'lifetime'`, which never expires.
  currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
  // Set once at checkout, from `PaymentWebhookEvent`'s `plan`, and never
  // touched by later subscription webhooks (which don't carry it) — lets
  // the client re-propose the exact price when adding the subscription as
  // a shared expense (section 8: "l'abonnement... ajouté comme une dépense
  // partagée").
  plan: text('plan'),
});

export const users = pgTable('users', {
  id: uuid('id').primaryKey(),
  email: text('email').notNull().unique(),
});

/**
 * Les adresses email rattachées aux membres (V1.1, lot C).
 *
 * Volontairement **hors du journal d'événements** : celui-ci est append-only,
 * or une adresse email doit pouvoir être corrigée et effacée sur demande
 * (RGPD, droits de rectification et d'effacement). Une table mutable, comme
 * `subscriptions`, est le seul endroit où ces deux droits sont honorables.
 */
export const memberEmails = pgTable(
  'member_emails',
  {
    groupId: uuid('group_id').notNull(),
    memberId: uuid('member_id').notNull(),
    email: text('email').notNull(),
    // Ouvre la consultation en lecture seule et la désinscription en un clic.
    // N'autorise aucune écriture sur le groupe.
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.memberId] })],
);

/**
 * Les IBAN rattachés aux membres, **chiffrés** (V1.1, lot A — QR de virement).
 *
 * Hors du journal d'événements pour la même raison que les emails : une
 * coordonnée bancaire doit pouvoir être corrigée et effacée, ce qu'un journal
 * append-only interdit. Et jamais en clair : la colonne ne contient que le
 * résultat de `seal()`, illisible sans la clé du serveur.
 */
export const memberIbans = pgTable(
  'member_ibans',
  {
    groupId: uuid('group_id').notNull(),
    memberId: uuid('member_id').notNull(),
    // Enveloppe `v1.iv.tag.chiffré` — jamais un IBAN lisible.
    sealedIban: text('sealed_iban').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.groupId, table.memberId] })],
);

/**
 * Les appareils révoqués (V2, lot B5).
 *
 * Index dérivé du journal, pas source de vérité : l'événement `device.revoked`
 * fait foi, cette table ne fait que permettre au middleware d'authentification
 * de refuser un jeton sans rejouer tout le journal à chaque requête. Elle est
 * intégralement reconstructible.
 *
 * Sans elle, révoquer ne révoquerait rien : le jeton d'appareil est un JWT
 * signé, donc valable jusqu'à son expiration même après la révocation.
 */
export const revokedDevices = pgTable('revoked_devices', {
  deviceId: uuid('device_id').primaryKey(),
  groupId: uuid('group_id').notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Les abonnements aux notifications du téléphone (Web Push).
 *
 * Hors du journal, comme les emails et les IBAN : l'URL d'endpoint identifie
 * un appareil, donc une personne. Un journal append-only ne permettrait ni de
 * la corriger, ni de l'effacer.
 *
 * Clé primaire sur l'endpoint et non sur (groupe, membre) : une personne peut
 * vouloir être prévenue sur son téléphone **et** sa tablette, et révoquer
 * l'un ne doit pas faire taire l'autre.
 */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    endpoint: text('endpoint').notNull(),
    groupId: uuid('group_id').notNull(),
    memberId: uuid('member_id').notNull(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // La clé porte sur **(endpoint, groupe)**, et pas sur l'endpoint seul.
  //
  // Un abonnement push appartient au navigateur, pas au groupe : le même
  // appareil a le même endpoint pour tous les groupes. Avec l'endpoint seul
  // en clé, ouvrir un second groupe écrasait la ligne du premier — on ne
  // pouvait recevoir de notifications que du dernier groupe visité, et rien
  // ne le signalait.
  (table) => [primaryKey({ columns: [table.endpoint, table.groupId] })],
);

/**
 * Les jetons Firebase Cloud Messaging de l'application Android (Capacitor) —
 * voir `fcm-token-store.ts`. Distincte de `pushSubscriptions` : un jeton FCM
 * n'a ni endpoint ni clés de chiffrement, seulement une chaîne opaque fournie
 * par Google.
 */
export const fcmTokens = pgTable(
  'fcm_tokens',
  {
    token: text('token').notNull(),
    groupId: uuid('group_id').notNull(),
    memberId: uuid('member_id').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  // Même raisonnement que `pushSubscriptions` : un appareil garde le même
  // jeton pour tous ses groupes, donc la clé porte sur (jeton, groupe).
  (table) => [primaryKey({ columns: [table.token, table.groupId] })],
);
