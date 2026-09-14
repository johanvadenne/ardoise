import type { DomainEvent } from './events.js';

export class PeriodLockedError extends Error {
  constructor(seq: number, closedAtSeq: number) {
    super(
      `Event at seq ${seq} falls within a closed period (closed at seq ${closedAtSeq}); ` +
        'reopen the period before modifying it.',
    );
    this.name = 'PeriodLockedError';
  }
}

/**
 * The seq boundaries of every period that is currently closed (i.e. whose
 * most recent `period.closed`/`period.reopened` event was a closure).
 * Any event at or before one of these boundaries is frozen.
 */
export type PeriodLocks = readonly number[];

export function computePeriodLocks(events: readonly DomainEvent[]): PeriodLocks {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const closedAtSeqByPeriod = new Map<string, number | null>();

  for (const event of ordered) {
    if (event.type === 'period.closed') {
      closedAtSeqByPeriod.set(event.payload.periodId, event.seq);
    } else if (event.type === 'period.reopened') {
      closedAtSeqByPeriod.set(event.payload.periodId, null);
    }
  }

  return [...closedAtSeqByPeriod.values()].filter((seq): seq is number => seq !== null);
}

/**
 * Throws if `seq` — typically the seq of the event being modified, e.g. the
 * `expense.created` seq of the expense a caller wants to update — falls
 * within a still-closed period.
 */
export function assertNotLocked(locks: PeriodLocks, seq: number): void {
  for (const closedAtSeq of locks) {
    if (seq <= closedAtSeq) {
      throw new PeriodLockedError(seq, closedAtSeq);
    }
  }
}
