import { computePeriodLocks } from './period.js';
import { toDomainEvent, type StoredWireEvent } from './wire-events.js';

function entityKey(event: StoredWireEvent): string | undefined {
  switch (event.type) {
    case 'expense.created':
    case 'expense.updated':
    case 'expense.deleted':
      return `expense:${event.payload.expenseId}`;
    case 'settlement.created':
    case 'settlement.deleted':
      return `settlement:${event.payload.settlementId}`;
    default:
      return undefined;
  }
}

/**
 * Which locally-stored events are safe to delete without losing anything
 * `computeBalances`/`computeProjections` would ever use (Lot 3: "purge des
 * événements locaux anciens, conservation des projections").
 *
 * The trick: both functions only ever look at the *latest* create/update/
 * delete per entity id (the tombstone-and-overwrite pattern in
 * `projections.ts`) — an older event for an entity that's since been
 * superseded already carries zero remaining information. So an event is
 * purgeable when both hold:
 *   1. it belongs to an `expense`/`settlement` (the only kinds with a
 *      "superseded by a later event for the same id" relationship to
 *      exploit — `member.*`/`group.*`/... aren't touched, and don't
 *      accumulate at the same volume anyway);
 *   2. a *later* event exists for that same id, and that latest event's
 *      seq falls within a period that is *currently* closed — guaranteed
 *      never to change again while it stays closed. Reopening the period
 *      removes its boundary from the lock set, so the next computation
 *      simply stops offering its events for purging — nothing needs to be
 *      "un-purged" because nothing after that point was ever deleted.
 *
 * The single most-recent event per entity is always kept, whatever it is
 * (a lone `created`, or a `deleted` tombstone) — losing it would change
 * the computed state, not just its history.
 */
export function computePurgeableEventIds(events: readonly StoredWireEvent[]): string[] {
  const locks = computePeriodLocks(events.map(toDomainEvent));
  if (locks.length === 0) return [];
  const maxClosedSeq = Math.max(...locks);

  const latestSeqByEntity = new Map<string, number>();
  for (const event of events) {
    const key = entityKey(event);
    if (!key) continue;
    const existing = latestSeqByEntity.get(key);
    if (existing === undefined || event.seq > existing) {
      latestSeqByEntity.set(key, event.seq);
    }
  }

  const purgeable: string[] = [];
  for (const event of events) {
    if (event.seq > maxClosedSeq) continue;
    const key = entityKey(event);
    if (!key) continue;
    const latestSeq = latestSeqByEntity.get(key);
    if (latestSeq !== undefined && event.seq < latestSeq) {
      purgeable.push(event.id);
    }
  }

  return purgeable;
}
