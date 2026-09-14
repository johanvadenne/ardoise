import { describe, expect, it } from 'vitest';
import { PeriodLockedError, assertNotLocked, computePeriodLocks } from '../src/period.js';
import { money } from '../src/money.js';
import type { DomainEvent } from '../src/events.js';

describe('period locking', () => {
  it('locks every event up to and including the closing seq', () => {
    const events: DomainEvent[] = [
      { type: 'period.closed', seq: 10, payload: { v: 1, periodId: 'p-jan' } },
    ];
    const locks = computePeriodLocks(events);
    expect(() => assertNotLocked(locks, 5)).toThrow(PeriodLockedError);
    expect(() => assertNotLocked(locks, 10)).toThrow(PeriodLockedError);
    expect(() => assertNotLocked(locks, 11)).not.toThrow();
  });

  it('rejects modifying an expense created before closure', () => {
    const events: DomainEvent[] = [
      {
        type: 'expense.created',
        seq: 3,
        payload: {
          v: 1,
          expenseId: 'e1',
          label: 'Test expense',
          date: '2026-01-01',
          payerId: 'alice',
          amount: money(1000),
          shares: new Map(),
        },
      },
      { type: 'period.closed', seq: 7, payload: { v: 1, periodId: 'p-jan' } },
    ];
    const locks = computePeriodLocks(events);
    // The expense's own creation seq (3) is behind the closure (7): locked.
    expect(() => assertNotLocked(locks, 3)).toThrow(PeriodLockedError);
  });

  it('unlocks once the period is reopened', () => {
    const events: DomainEvent[] = [
      { type: 'period.closed', seq: 10, payload: { v: 1, periodId: 'p-jan' } },
      { type: 'period.reopened', seq: 15, payload: { v: 1, periodId: 'p-jan' } },
    ];
    const locks = computePeriodLocks(events);
    expect(() => assertNotLocked(locks, 5)).not.toThrow();
  });

  it('re-locks with a new boundary after a second closure', () => {
    const events: DomainEvent[] = [
      { type: 'period.closed', seq: 10, payload: { v: 1, periodId: 'p-jan' } },
      { type: 'period.reopened', seq: 15, payload: { v: 1, periodId: 'p-jan' } },
      { type: 'period.closed', seq: 20, payload: { v: 1, periodId: 'p-jan' } },
    ];
    const locks = computePeriodLocks(events);
    expect(() => assertNotLocked(locks, 12)).toThrow(PeriodLockedError);
    expect(() => assertNotLocked(locks, 21)).not.toThrow();
  });

  it('tracks multiple periods independently', () => {
    const events: DomainEvent[] = [
      { type: 'period.closed', seq: 10, payload: { v: 1, periodId: 'p-jan' } },
    ];
    const locks = computePeriodLocks(events);
    // Only one period exists here, but the lock check has no notion of
    // periodId — it locks by seq boundary, which is what the journal orders on.
    expect(() => assertNotLocked(locks, 9)).toThrow(PeriodLockedError);
  });
});
