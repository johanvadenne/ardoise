import { isEntitled, type Subscription, type SubscriptionStatus } from '@zero/core';
import { db } from './db.js';

const KNOWN_STATUSES: readonly SubscriptionStatus[] = [
  'none',
  'trialing',
  'active',
  'past_due',
  'unpaid',
  'canceled',
  'lifetime',
];

function isKnownStatus(status: string): status is SubscriptionStatus {
  return (KNOWN_STATUSES as readonly string[]).includes(status);
}

/**
 * Reads the local mirror of the group's subscription (see `db.ts`'s
 * `subscriptionCache`), refreshed on every `syncGroup` cycle. Defaults to
 * `'none'` when nothing has been cached yet (never synced, or a
 * never-seen status from a newer server) — fails toward "not entitled"
 * rather than accidentally unlocking a paid feature offline; the server's
 * own gate is always the real authority regardless.
 */
export async function getCachedSubscription(groupId: string): Promise<Subscription> {
  const cached = await db.subscriptionCache.get(groupId);
  if (!cached || !isKnownStatus(cached.status)) {
    return { status: 'none', currentPeriodEnd: null };
  }
  return { status: cached.status, currentPeriodEnd: cached.currentPeriodEnd };
}

/**
 * Le groupe a-t-il un abonnement en cours ?
 *
 * Sert uniquement à décider d'un affichage — faut-il signaler qu'une
 * fonctionnalité est payante ? Une fois l'abonnement pris, le repère n'a plus
 * rien à apprendre à personne et disparaît. La vraie garde reste celle du
 * serveur, jamais celle-ci.
 */
export async function isGroupEntitled(groupId: string): Promise<boolean> {
  return isEntitled(await getCachedSubscription(groupId), new Date());
}
