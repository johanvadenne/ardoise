import { describe, expect, it } from 'vitest';
import type { StoredEvent } from '../src/wire.js';
import { findLockedIncomingEvent } from '../src/period-lock.js';

function stored(overrides: Partial<StoredEvent> & Pick<StoredEvent, 'type' | 'seq' | 'payload'>): StoredEvent {
  return {
    id: 'e' + overrides.seq,
    groupId: 'g1',
    clientTs: '2026-09-01T00:00:00.000Z',
    serverTs: '2026-09-01T00:00:00.000Z',
    ...overrides,
  } as StoredEvent;
}

describe('findLockedIncomingEvent', () => {
  it('returns undefined when the period is not closed', () => {
    const existing: StoredEvent[] = [
      stored({ type: 'expense.created', seq: 1, payload: { v: 1, expenseId: 'exp1', label: 'x', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } } }),
    ];
    const incoming = [{ id: 'new', type: 'expense.deleted' as const, clientTs: '2026-09-02T00:00:00.000Z', payload: { v: 1 as const, expenseId: 'exp1' } }];
    expect(findLockedIncomingEvent(existing, incoming)).toBeUndefined();
  });

  it('flags an update to an expense created before the period closed', () => {
    const existing: StoredEvent[] = [
      stored({ type: 'expense.created', seq: 1, payload: { v: 1, expenseId: 'exp1', label: 'x', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } } }),
      stored({ type: 'period.closed', seq: 2, payload: { v: 1, periodId: '2026-09' } }),
    ];
    const incoming = [{ id: 'new', type: 'expense.updated' as const, clientTs: '2026-09-05T00:00:00.000Z', payload: { v: 1 as const, expenseId: 'exp1', label: 'y', date: '2026-09-01', payerId: 'a', amount: 200, shares: { a: 200 } } }];
    expect(findLockedIncomingEvent(existing, incoming)?.id).toBe('new');
  });

  it('flags a delete of an expense created before the period closed', () => {
    const existing: StoredEvent[] = [
      stored({ type: 'expense.created', seq: 1, payload: { v: 1, expenseId: 'exp1', label: 'x', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } } }),
      stored({ type: 'period.closed', seq: 2, payload: { v: 1, periodId: '2026-09' } }),
    ];
    const incoming = [{ id: 'new', type: 'expense.deleted' as const, clientTs: '2026-09-05T00:00:00.000Z', payload: { v: 1 as const, expenseId: 'exp1' } }];
    expect(findLockedIncomingEvent(existing, incoming)?.id).toBe('new');
  });

  it('flags a delete of a settlement created before the period closed', () => {
    const existing: StoredEvent[] = [
      stored({ type: 'settlement.created', seq: 1, payload: { v: 1, settlementId: 's1', fromMemberId: 'a', toMemberId: 'b', amount: 100 } }),
      stored({ type: 'period.closed', seq: 2, payload: { v: 1, periodId: '2026-09' } }),
    ];
    const incoming = [{ id: 'new', type: 'settlement.deleted' as const, clientTs: '2026-09-05T00:00:00.000Z', payload: { v: 1 as const, settlementId: 's1' } }];
    expect(findLockedIncomingEvent(existing, incoming)?.id).toBe('new');
  });

  it('allows modifying an expense created after the closure', () => {
    const existing: StoredEvent[] = [
      stored({ type: 'period.closed', seq: 1, payload: { v: 1, periodId: '2026-08' } }),
      stored({ type: 'expense.created', seq: 2, payload: { v: 1, expenseId: 'exp1', label: 'x', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } } }),
    ];
    const incoming = [{ id: 'new', type: 'expense.deleted' as const, clientTs: '2026-09-05T00:00:00.000Z', payload: { v: 1 as const, expenseId: 'exp1' } }];
    expect(findLockedIncomingEvent(existing, incoming)).toBeUndefined();
  });

  it('allows modifications again once the period is reopened', () => {
    const existing: StoredEvent[] = [
      stored({ type: 'expense.created', seq: 1, payload: { v: 1, expenseId: 'exp1', label: 'x', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } } }),
      stored({ type: 'period.closed', seq: 2, payload: { v: 1, periodId: '2026-09' } }),
      stored({ type: 'period.reopened', seq: 3, payload: { v: 1, periodId: '2026-09' } }),
    ];
    const incoming = [{ id: 'new', type: 'expense.updated' as const, clientTs: '2026-09-05T00:00:00.000Z', payload: { v: 1 as const, expenseId: 'exp1', label: 'y', date: '2026-09-01', payerId: 'a', amount: 200, shares: { a: 200 } } }];
    expect(findLockedIncomingEvent(existing, incoming)).toBeUndefined();
  });

  it('never locks a brand-new expense.created event', () => {
    const existing: StoredEvent[] = [
      stored({ type: 'period.closed', seq: 1, payload: { v: 1, periodId: '2026-09' } }),
    ];
    const incoming = [{ id: 'new', type: 'expense.created' as const, clientTs: '2026-09-05T00:00:00.000Z', payload: { v: 1 as const, expenseId: 'exp2', label: 'z', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } } }];
    expect(findLockedIncomingEvent(existing, incoming)).toBeUndefined();
  });

  it('checks every event in the batch, not just the first', () => {
    const existing: StoredEvent[] = [
      stored({ type: 'expense.created', seq: 1, payload: { v: 1, expenseId: 'exp1', label: 'x', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } } }),
      stored({ type: 'period.closed', seq: 2, payload: { v: 1, periodId: '2026-09' } }),
    ];
    const incoming = [
      { id: 'ok', type: 'member.added' as const, clientTs: '2026-09-05T00:00:00.000Z', payload: { v: 1 as const, memberId: 'm2', name: 'Bob' } },
      { id: 'blocked', type: 'expense.deleted' as const, clientTs: '2026-09-05T00:00:00.000Z', payload: { v: 1 as const, expenseId: 'exp1' } },
    ];
    expect(findLockedIncomingEvent(existing, incoming)?.id).toBe('blocked');
  });
});
