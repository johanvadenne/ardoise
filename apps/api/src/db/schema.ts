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
