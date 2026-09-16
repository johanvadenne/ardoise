/**
 * Lot 4 — section 8 of the product doc: the subscription belongs to the
 * *group*, never to a single user. `status`/`currentPeriodEnd` mirror
 * Stripe's own subscription object closely on purpose, so the API layer can
 * write webhook payloads almost straight through into this shape. `'none'`
 * is our own state (no Stripe object exists yet), `'lifetime'` is a one-off
 * purchase that never expires and has no Stripe subscription behind it.
 */
export type SubscriptionStatus =
  | 'none'
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'unpaid'
  | 'canceled'
  | 'lifetime';

export interface Subscription {
  readonly status: SubscriptionStatus;
  /** ISO timestamp; null for `'none'` and irrelevant for `'lifetime'`. */
  readonly currentPeriodEnd: string | null;
}

/** Section 8: three tiers, all billing the group, not a user. */
export type PricingPlan = 'monthly' | 'yearly' | 'lifetime';

/** Fixed EUR prices, in cents (section 8) — always EUR regardless of a group's own currency setting. */
export const PRICING_CENTS: Readonly<Record<PricingPlan, number>> = {
  monthly: 250,
  yearly: 2000,
  lifetime: 3900,
};

export interface FeatureLock {
  readonly locked: boolean;
  /** A short, honest, user-facing reason. Present only when `locked` is true. */
  readonly reason?: string;
}

const unlocked: FeatureLock = { locked: false };

/**
 * Whether the group currently has paid access. Stripe keeps a subscription
 * as `'active'` (or `'past_due'`/`'unpaid'`) until it actually cancels, so a
 * period end in the past on an otherwise-active status still counts as
 * expired defensively — e.g. a missed webhook. `'canceled'` never grants
 * access even before the old period end, since Stripe only reaches that
 * status once the paid-for period is actually over.
 */
export function isEntitled(subscription: Subscription, now: Date): boolean {
  if (subscription.status === 'lifetime') return true;
  if (subscription.status !== 'active' && subscription.status !== 'trialing') return false;
  if (subscription.currentPeriodEnd === null) return false;
  return new Date(subscription.currentPeriodEnd).getTime() > now.getTime();
}

const REASON_RECURRING = 'Les dépenses récurrentes sont réservées aux groupes premium.';
const REASON_PERIOD_CLOSURE = 'La clôture de période est réservée aux groupes premium.';
const REASON_SPLIT_PROFILES = 'Les profils de répartition personnalisés sont réservés aux groupes premium.';
const REASON_DETAILED_EXPORT = 'Les exports détaillés (CSV, PDF) sont réservés aux groupes premium — l’export JSON complet reste gratuit.';
const REASON_ATTACHMENT_LIMIT = 'Ce groupe a atteint sa limite de 20 justificatifs gratuits. Passez au groupe premium pour continuer à en ajouter.';

/** Section 8: free groups get manual recurring reminders only, not auto-generation. */
export function gateRecurringExpenses(subscription: Subscription, now: Date): FeatureLock {
  return isEntitled(subscription, now) ? unlocked : { locked: true, reason: REASON_RECURRING };
}

/** Section 8: closing (and archiving) a period is a premium action. */
export function gatePeriodClosure(subscription: Subscription, now: Date): FeatureLock {
  return isEntitled(subscription, now) ? unlocked : { locked: true, reason: REASON_PERIOD_CLOSURE };
}

/** Section 8: custom split profiles beyond the default equal split. */
export function gateSplitProfiles(subscription: Subscription, now: Date): FeatureLock {
  return isEntitled(subscription, now) ? unlocked : { locked: true, reason: REASON_SPLIT_PROFILES };
}

/**
 * The full JSON export is a data-portability guarantee (section 2) and is
 * deliberately ungated — there is no `gateJsonExport` function at all, on
 * any subscription status. Only the "detailed" CSV/PDF exports are premium.
 */
export function gateDetailedExport(subscription: Subscription, now: Date): FeatureLock {
  return isEntitled(subscription, now) ? unlocked : { locked: true, reason: REASON_DETAILED_EXPORT };
}

/** Free groups can attach receipts up to a 20-attachment lifetime count. */
export const FREE_ATTACHMENT_LIMIT = 20;

export function gateAttachmentUpload(
  subscription: Subscription,
  currentAttachmentCount: number,
  now: Date,
): FeatureLock {
  if (isEntitled(subscription, now)) return unlocked;
  if (currentAttachmentCount < FREE_ATTACHMENT_LIMIT) return unlocked;
  return { locked: true, reason: REASON_ATTACHMENT_LIMIT };
}

export const DEFAULT_RENEWAL_REMINDER_DAYS_BEFORE = 3;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function toUtcDayNumber(iso: string): number {
  return Math.floor(new Date(iso).getTime() / MS_PER_DAY);
}

/**
 * Whether today is the one day a renewal-reminder email should go out for
 * this subscription ("email de rappel avant renouvellement automatique",
 * section 8's Lot 4 checklist). Matches only the single calendar day
 * exactly `daysBefore` days ahead of `currentPeriodEnd` — not a range —
 * since the daily cron job that calls this runs once a day: matching a
 * single day is what keeps a group from getting the same reminder twice
 * without needing to persist a "reminder already sent" flag anywhere.
 * Always false for a `'lifetime'` subscription, which has no `currentPeriodEnd`.
 */
export function isRenewalReminderDue(
  currentPeriodEnd: string | null,
  now: Date,
  daysBefore: number = DEFAULT_RENEWAL_REMINDER_DAYS_BEFORE,
): boolean {
  if (currentPeriodEnd === null) return false;
  const daysUntilRenewal = toUtcDayNumber(currentPeriodEnd) - toUtcDayNumber(now.toISOString());
  return daysUntilRenewal === daysBefore;
}

/** Au-delà de ce nombre de prêts actifs, le groupe doit être abonné (V1.2, lot C). */
export const FREE_ACTIVE_LOANS = 3;

/**
 * Créer un prêt de plus est-il verrouillé ?
 *
 * « Gratuit jusqu'à 3 prêts actifs par groupe, payant au-delà » : le dépannage
 * occasionnel reste libre, le suivi régulier relève de l'usage continu. Comme
 * partout ailleurs, **seule la création est verrouillée** — un prêt déjà
 * enregistré reste remboursable, modifiable et annulable même sans abonnement.
 * On ne piège jamais les données déjà là.
 */
export function gateLoans(
  subscription: Subscription,
  activeLoanCount: number,
  now: Date,
): FeatureLock {
  if (activeLoanCount < FREE_ACTIVE_LOANS) return { locked: false };
  if (isEntitled(subscription, now)) return { locked: false };
  return {
    locked: true,
    reason: `Les groupes gratuits suivent jusqu'à ${FREE_ACTIVE_LOANS} prêts en cours. Soldez-en un, ou passez à l'abonnement pour en suivre autant que vous voulez.`,
  };
}
