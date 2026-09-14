import { assertNotLocked, computePeriodLocks, toDomainEvent } from '@zero/core';
import type { IncomingEvent, StoredEvent } from './wire.js';

function findExpenseCreationSeq(existing: readonly StoredEvent[], expenseId: string): number | undefined {
  return existing.find((e) => e.type === 'expense.created' && e.payload.expenseId === expenseId)?.seq;
}

function findSettlementCreationSeq(
  existing: readonly StoredEvent[],
  settlementId: string,
): number | undefined {
  return existing.find((e) => e.type === 'settlement.created' && e.payload.settlementId === settlementId)
    ?.seq;
}

/**
 * The seq a modification targets — the seq of the *original* creation
 * event, not the incoming event's own (not-yet-assigned) seq. Only
 * modifications to money-affecting entities are checked (section 6.4:
 * closing freezes the period's events); a brand-new `expense.created` is
 * never locked, whatever date it claims.
 */
function targetCreationSeq(existing: readonly StoredEvent[], event: IncomingEvent): number | undefined {
  switch (event.type) {
    case 'expense.updated':
    case 'expense.deleted':
      return findExpenseCreationSeq(existing, event.payload.expenseId);
    case 'settlement.deleted':
      return findSettlementCreationSeq(existing, event.payload.settlementId);
    default:
      return undefined;
  }
}

/**
 * The first incoming event (if any) that would modify something from a
 * still-closed period. `existing` must be every event already stored for
 * the group, so period locks and creation seqs can be computed from it.
 */
export function findLockedIncomingEvent(
  existing: readonly StoredEvent[],
  incoming: readonly IncomingEvent[],
): IncomingEvent | undefined {
  const locks = computePeriodLocks(existing.map(toDomainEvent));
  if (locks.length === 0) return undefined;

  for (const event of incoming) {
    const seq = targetCreationSeq(existing, event);
    if (seq === undefined) continue;
    try {
      assertNotLocked(locks, seq);
    } catch {
      return event;
    }
  }

  return undefined;
}
