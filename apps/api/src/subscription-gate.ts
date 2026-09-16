import {
  gateLoans,
  gatePeriodClosure,
  gateRecurringExpenses,
  gateSplitProfiles,
  type FeatureLock,
  type Subscription,
} from '@zero/core';
import type { IncomingEvent } from './wire.js';

/**
 * Maps an incoming wire event to the `@zero/core` gate that governs it, if
 * any. Only *creating* a premium thing is gated — editing or deleting one a
 * group already has (e.g. because their subscription later lapsed) stays
 * allowed, matching section 8's "jamais de blocage en lecture" spirit: we
 * don't trap a group's existing data behind a paywall, only new premium
 * usage. Events with no gate here (expenses, members, settlements,
 * attachments...) are always free.
 */
export function gateIncomingEvent(
  event: IncomingEvent,
  subscription: Subscription,
  now: Date,
  /**
   * Le nombre de prêts déjà actifs dans le groupe. Nécessaire au seul verrou
   * qui dépende d'un état existant plutôt que du seul type d'événement :
   * « gratuit jusqu'à 3 prêts actifs » (V1.2, lot C).
   */
  activeLoanCount = 0,
): FeatureLock {
  switch (event.type) {
    case 'loan.created':
      return gateLoans(subscription, activeLoanCount, now);
    case 'recurring.created':
      return gateRecurringExpenses(subscription, now);
    case 'split_profile.created':
      return gateSplitProfiles(subscription, now);
    case 'period.closed':
      return gatePeriodClosure(subscription, now);
    default:
      return { locked: false };
  }
}

/** The first incoming event in the batch that the group isn't entitled to, if any. */
export function findGatedIncomingEvent(
  events: readonly IncomingEvent[],
  subscription: Subscription,
  now: Date,
  activeLoanCount = 0,
): { event: IncomingEvent; lock: FeatureLock } | undefined {
  // Les prêts d'un même lot comptent au fur et à mesure : envoyer trois
  // créations d'un coup ne doit pas permettre de passer sous le seuil.
  let loansSoFar = activeLoanCount;
  for (const event of events) {
    const lock = gateIncomingEvent(event, subscription, now, loansSoFar);
    if (lock.locked) return { event, lock };
    if (event.type === 'loan.created') loansSoFar += 1;
  }
  return undefined;
}
