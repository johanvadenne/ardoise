import type { Subscription } from '@zero/core';
import { describe, expect, it } from 'vitest';
import type { IncomingEvent } from '../src/wire.js';
import { findGatedIncomingEvent, gateIncomingEvent } from '../src/subscription-gate.js';

const NOW = new Date('2026-09-15T00:00:00.000Z');
const none: Subscription = { status: 'none', currentPeriodEnd: null };
const active: Subscription = { status: 'active', currentPeriodEnd: '2026-10-01T00:00:00.000Z' };

function event(overrides: Pick<IncomingEvent, 'type' | 'payload'>): IncomingEvent {
  return { id: 'e1', clientTs: '2026-09-15T00:00:00.000Z', ...overrides } as IncomingEvent;
}

describe('gateIncomingEvent', () => {
  it('gates recurring.created for a free group', () => {
    const e = event({ type: 'recurring.created', payload: { v: 1, recurringId: 'r1', label: 'Loyer', payerId: 'a', amount: 1000, dayOfMonth: 1, split: { mode: 'equal', memberIds: ['a'] } } });
    expect(gateIncomingEvent(e, none, NOW).locked).toBe(true);
    expect(gateIncomingEvent(e, active, NOW).locked).toBe(false);
  });

  it('never gates recurring.updated or recurring.deleted — a lapsed group keeps what it already has', () => {
    const updated = event({ type: 'recurring.updated', payload: { v: 1, recurringId: 'r1', label: 'Loyer', payerId: 'a', amount: 1000, dayOfMonth: 1, split: { mode: 'equal', memberIds: ['a'] }, suspended: false } });
    const deleted = event({ type: 'recurring.deleted', payload: { v: 1, recurringId: 'r1' } });
    expect(gateIncomingEvent(updated, none, NOW).locked).toBe(false);
    expect(gateIncomingEvent(deleted, none, NOW).locked).toBe(false);
  });

  it('gates split_profile.created for a free group', () => {
    const e = event({ type: 'split_profile.created', payload: { v: 1, profileId: 'p1', name: 'Loyer', definition: { mode: 'equal', memberIds: ['a'] } } });
    expect(gateIncomingEvent(e, none, NOW).locked).toBe(true);
    expect(gateIncomingEvent(e, active, NOW).locked).toBe(false);
  });

  it('gates period.closed for a free group', () => {
    const e = event({ type: 'period.closed', payload: { v: 1, periodId: '2026-09' } });
    expect(gateIncomingEvent(e, none, NOW).locked).toBe(true);
    expect(gateIncomingEvent(e, active, NOW).locked).toBe(false);
  });

  it('never gates period.reopened — reopening only removes a lock, it never needs one', () => {
    const e = event({ type: 'period.reopened', payload: { v: 1, periodId: '2026-09' } });
    expect(gateIncomingEvent(e, none, NOW).locked).toBe(false);
  });

  it('never gates ordinary events like expenses, members, or settlements', () => {
    const e = event({ type: 'expense.created', payload: { v: 1, expenseId: 'x1', label: 'Courses', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } } });
    expect(gateIncomingEvent(e, none, NOW).locked).toBe(false);
  });
});

describe('findGatedIncomingEvent', () => {
  it('returns undefined when nothing in the batch is gated', () => {
    const events = [event({ type: 'expense.created', payload: { v: 1, expenseId: 'x1', label: 'Courses', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } } })];
    expect(findGatedIncomingEvent(events, none, NOW)).toBeUndefined();
  });

  it('returns the first gated event in a batch, not the last', () => {
    const events = [
      event({ type: 'expense.created', payload: { v: 1, expenseId: 'x1', label: 'Courses', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } } }),
      event({ type: 'period.closed', payload: { v: 1, periodId: '2026-09' } }),
      event({ type: 'split_profile.created', payload: { v: 1, profileId: 'p1', name: 'Loyer', definition: { mode: 'equal', memberIds: ['a'] } } }),
    ];
    const result = findGatedIncomingEvent(events, none, NOW);
    expect(result?.event.type).toBe('period.closed');
  });
});
