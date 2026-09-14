import { describe, expect, it } from 'vitest';
import { computePurgeableEventIds } from '../src/purge.js';
import { toDomainEvent, type StoredWireEvent } from '../src/wire-events.js';
import { computeBalances } from '../src/balances.js';
import { computeProjections } from '../src/projections.js';
import { projectionsToJSON } from '../src/serialization.js';

function expenseCreated(id: string, seq: number, expenseId: string): StoredWireEvent {
  return {
    id,
    groupId: 'g1',
    seq,
    type: 'expense.created',
    clientTs: '2026-09-01T00:00:00.000Z',
    serverTs: '2026-09-01T00:00:00.000Z',
    payload: { v: 1, expenseId, label: 'Courses', date: '2026-09-01', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
  };
}

function expenseUpdated(id: string, seq: number, expenseId: string): StoredWireEvent {
  return {
    id,
    groupId: 'g1',
    seq,
    type: 'expense.updated',
    clientTs: '2026-09-01T00:00:00.000Z',
    serverTs: '2026-09-01T00:00:00.000Z',
    payload: { v: 1, expenseId, label: 'Courses 2', date: '2026-09-01', payerId: 'alice', amount: 1200, shares: { alice: 1200 } },
  };
}

function expenseDeleted(id: string, seq: number, expenseId: string): StoredWireEvent {
  return {
    id,
    groupId: 'g1',
    seq,
    type: 'expense.deleted',
    clientTs: '2026-09-01T00:00:00.000Z',
    serverTs: '2026-09-01T00:00:00.000Z',
    payload: { v: 1, expenseId },
  };
}

function settlementCreated(id: string, seq: number, settlementId: string): StoredWireEvent {
  return {
    id,
    groupId: 'g1',
    seq,
    type: 'settlement.created',
    clientTs: '2026-09-01T00:00:00.000Z',
    serverTs: '2026-09-01T00:00:00.000Z',
    payload: { v: 1, settlementId, fromMemberId: 'bob', toMemberId: 'alice', amount: 500 },
  };
}

function memberAdded(id: string, seq: number, memberId: string): StoredWireEvent {
  return {
    id,
    groupId: 'g1',
    seq,
    type: 'member.added',
    clientTs: '2026-09-01T00:00:00.000Z',
    serverTs: '2026-09-01T00:00:00.000Z',
    payload: { v: 1, memberId, name: 'Alice' },
  };
}

function periodClosed(id: string, seq: number, periodId: string): StoredWireEvent {
  return {
    id,
    groupId: 'g1',
    seq,
    type: 'period.closed',
    clientTs: '2026-09-30T00:00:00.000Z',
    serverTs: '2026-09-30T00:00:00.000Z',
    payload: { v: 1, periodId },
  };
}

function periodReopened(id: string, seq: number, periodId: string): StoredWireEvent {
  return {
    id,
    groupId: 'g1',
    seq,
    type: 'period.reopened',
    clientTs: '2026-10-01T00:00:00.000Z',
    serverTs: '2026-10-01T00:00:00.000Z',
    payload: { v: 1, periodId },
  };
}

describe('computePurgeableEventIds', () => {
  it('purges nothing when no period is closed', () => {
    const events = [expenseCreated('e1', 1, 'exp1'), expenseUpdated('e2', 2, 'exp1')];
    expect(computePurgeableEventIds(events)).toEqual([]);
  });

  it('keeps only the latest event for an expense superseded before closure', () => {
    const events = [
      expenseCreated('e1', 1, 'exp1'),
      expenseUpdated('e2', 2, 'exp1'),
      expenseUpdated('e3', 3, 'exp1'),
      periodClosed('e4', 4, '2026-09'),
    ];
    expect(computePurgeableEventIds(events).sort()).toEqual(['e1', 'e2']);
  });

  it('does not purge anything from a period that is still open', () => {
    const events = [
      expenseCreated('e1', 1, 'exp1'),
      expenseUpdated('e2', 2, 'exp1'),
      // no period.closed at all
    ];
    expect(computePurgeableEventIds(events)).toEqual([]);
  });

  it('keeps the deletion tombstone, purging only the superseded create', () => {
    const events = [
      expenseCreated('e1', 1, 'exp1'),
      expenseDeleted('e2', 2, 'exp1'),
      periodClosed('e3', 3, '2026-09'),
    ];
    expect(computePurgeableEventIds(events)).toEqual(['e1']);
  });

  it('never purges a single, never-superseded event', () => {
    const events = [expenseCreated('e1', 1, 'exp1'), periodClosed('e2', 2, '2026-09')];
    expect(computePurgeableEventIds(events)).toEqual([]);
  });

  it('never touches non-expense/settlement events, however old', () => {
    const events = [memberAdded('e1', 1, 'm1'), periodClosed('e2', 2, '2026-09')];
    expect(computePurgeableEventIds(events)).toEqual([]);
  });

  it('compacts a superseded settlement the same way as an expense', () => {
    const events = [
      settlementCreated('e1', 1, 's1'),
      settlementCreated('e1b', 2, 's1'), // hypothetical re-create with the same id is not real usage, but the id-keyed "latest wins" logic should still only keep the true latest
      periodClosed('e2', 3, '2026-09'),
    ];
    // Only the "settlement:s1" key exists once per distinct settlementId in
    // real usage (settlement has no "updated" type) — this just proves the
    // generic latest-by-key logic doesn't special-case expenses.
    expect(computePurgeableEventIds(events)).toEqual(['e1']);
  });

  it('stops purging a period’s events once it is reopened', () => {
    const events = [
      expenseCreated('e1', 1, 'exp1'),
      expenseUpdated('e2', 2, 'exp1'),
      periodClosed('e3', 3, '2026-09'),
      periodReopened('e4', 4, '2026-09'),
    ];
    expect(computePurgeableEventIds(events)).toEqual([]);
  });

  it('purges again once the reopened period is closed a second time', () => {
    const events = [
      expenseCreated('e1', 1, 'exp1'),
      expenseUpdated('e2', 2, 'exp1'),
      periodClosed('e3', 3, '2026-09'),
      periodReopened('e4', 4, '2026-09'),
      expenseUpdated('e5', 5, 'exp1'),
      periodClosed('e6', 6, '2026-09'),
    ];
    expect(computePurgeableEventIds(events).sort()).toEqual(['e1', 'e2']);
  });

  it('leaves a second, still-open period’s expenses untouched', () => {
    const events = [
      expenseCreated('e1', 1, 'exp1'),
      expenseUpdated('e2', 2, 'exp1'),
      periodClosed('e3', 3, '2026-09'),
      expenseCreated('e4', 4, 'exp2'), // October, still open
      expenseUpdated('e5', 5, 'exp2'),
    ];
    expect(computePurgeableEventIds(events)).toEqual(['e1']);
  });

  it('invariant: purging never changes computed balances or projections', () => {
    const events: StoredWireEvent[] = [
      expenseCreated('e1', 1, 'exp1'),
      expenseUpdated('e2', 2, 'exp1'),
      settlementCreated('e3', 3, 's1'),
      expenseCreated('e4', 4, 'exp2'),
      expenseUpdated('e5', 5, 'exp2'),
      expenseDeleted('e6', 6, 'exp2'),
      memberAdded('e7', 7, 'm1'),
      periodClosed('e8', 8, '2026-09'),
    ];

    const domainEventsBefore = events.map(toDomainEvent);
    const balancesBefore = computeBalances(domainEventsBefore);
    const projectionsBefore = projectionsToJSON(computeProjections(domainEventsBefore));

    const purgeableIds = new Set(computePurgeableEventIds(events));
    expect(purgeableIds.size).toBeGreaterThan(0); // sanity: this scenario actually exercises purging
    const remaining = events.filter((e) => !purgeableIds.has(e.id));

    const domainEventsAfter = remaining.map(toDomainEvent);
    const balancesAfter = computeBalances(domainEventsAfter);
    const projectionsAfter = projectionsToJSON(computeProjections(domainEventsAfter));

    expect(Object.fromEntries(balancesAfter)).toEqual(Object.fromEntries(balancesBefore));
    expect(projectionsAfter).toEqual(projectionsBefore);
  });
});
