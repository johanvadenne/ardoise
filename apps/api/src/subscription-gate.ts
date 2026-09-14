import {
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
): FeatureLock {
  switch (event.type) {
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
): { event: IncomingEvent; lock: FeatureLock } | undefined {
  for (const event of events) {
    const lock = gateIncomingEvent(event, subscription, now);
    if (lock.locked) return { event, lock };
  }
  return undefined;
}
