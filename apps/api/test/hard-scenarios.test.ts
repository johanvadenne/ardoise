import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { computeBalances, computeProjections, toDomainEvent } from '@zero/core';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { findLockedIncomingEvent } from '../src/period-lock.js';

/**
 * Simulates the roadmap's "scénarios à tester en dur" (Lot 3) that can be
 * proven with automated tests rather than a physical device: this file
 * does NOT replace the manual airplane-mode/closed-tab checks the roadmap
 * calls for, but it does pin down the concurrency and clock-skew
 * guarantees those manual checks are trusting to hold.
 */
describe('hard scenario: two devices editing the same expense while both offline', () => {
  let store: InMemoryEventStore;
  let groupId: string;
  let expenseId: string;

  beforeEach(async () => {
    store = new InMemoryEventStore();
    groupId = randomUUID();
    expenseId = randomUUID();

    await store.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'expense.created',
          clientTs: '2026-09-01T00:00:00.000Z',
          payload: { v: 1, expenseId, label: 'Courses', date: '2026-09-01', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
        },
      ],
      { deviceId: 'device-a' },
    );
  });

  it('converges on whichever edit the server saw last — no silent merge of the two', async () => {
    // Both devices went offline having seen the same "Courses" expense,
    // then each edited it differently before ever seeing the other's change.
    const editFromDeviceA = {
      id: randomUUID(),
      type: 'expense.updated' as const,
      clientTs: '2026-09-03T09:00:00.000Z', // A's clock
      payload: { v: 1 as const, expenseId, label: 'Courses (A)', date: '2026-09-01', payerId: 'alice', amount: 1200, shares: { alice: 1200 } },
    };
    const editFromDeviceB = {
      id: randomUUID(),
      type: 'expense.updated' as const,
      clientTs: '2026-09-03T08:00:00.000Z', // B's clock — earlier, but arrives later
      payload: { v: 1 as const, expenseId, label: 'Courses (B)', date: '2026-09-01', payerId: 'alice', amount: 1500, shares: { alice: 1500 } },
    };

    // Device B happens to reconnect and push first...
    await store.append(groupId, [editFromDeviceB], { deviceId: 'device-b' });
    // ...then device A reconnects and pushes.
    await store.append(groupId, [editFromDeviceA], { deviceId: 'device-a' });

    const stored = await store.listAll(groupId);
    const projections = computeProjections(stored.map(toDomainEvent));
    const expense = projections.expenses.get(expenseId);

    // "Le serveur fait autorité" (section 9.2): seq (arrival order), not
    // clientTs, decides the winner — B arrived first, A arrived last, so
    // A's version is the one standing, even though B's clock claims to be
    // earlier in the day. Both devices converge to this same answer once
    // they each pull again.
    expect(expense?.label).toBe('Courses (A)');
    expect(expense?.amount).toBe(1200);
  });

  it('leaves the losing edit fully recoverable in history, never silently dropped', async () => {
    const editFromDeviceB = {
      id: randomUUID(),
      type: 'expense.updated' as const,
      clientTs: '2026-09-03T08:00:00.000Z',
      payload: { v: 1 as const, expenseId, label: 'Courses (B)', date: '2026-09-01', payerId: 'alice', amount: 1500, shares: { alice: 1500 } },
    };
    const editFromDeviceA = {
      id: randomUUID(),
      type: 'expense.updated' as const,
      clientTs: '2026-09-03T09:00:00.000Z',
      payload: { v: 1 as const, expenseId, label: 'Courses (A)', date: '2026-09-01', payerId: 'alice', amount: 1200, shares: { alice: 1200 } },
    };

    await store.append(groupId, [editFromDeviceB], { deviceId: 'device-b' });
    await store.append(groupId, [editFromDeviceA], { deviceId: 'device-a' });

    const stored = await store.listAll(groupId);
    const labels = stored.filter((e) => e.type === 'expense.updated').map((e) => (e as { payload: { label: string } }).payload.label);
    // Both edits are still in the append-only journal (section 6.5) —
    // "converges" means the projection picks a winner, not that history lost one.
    expect(labels).toEqual(['Courses (B)', 'Courses (A)']);
  });
});

describe('hard scenario: a 2-day clock skew never affects ordering or locking', () => {
  it('locks by seq regardless of how wrong clientTs is', async () => {
    const store = new InMemoryEventStore();
    const groupId = randomUUID();
    const expenseId = randomUUID();

    await store.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'expense.created',
          // A phone clock stuck 2 days in the future.
          clientTs: '2026-09-10T00:00:00.000Z',
          payload: { v: 1, expenseId, label: 'Courses', date: '2026-09-08', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
        },
        {
          id: randomUUID(),
          type: 'period.closed',
          // Even with a clientTs *before* the expense's own, seq — assigned
          // by append() in call order — is what locking actually checks.
          clientTs: '2026-09-01T00:00:00.000Z',
          payload: { v: 1, periodId: '2026-09' },
        },
      ],
      { deviceId: 'device-a' },
    );

    const existing = await store.listAll(groupId);
    const incoming = [
      {
        id: randomUUID(),
        type: 'expense.deleted' as const,
        clientTs: '1970-01-01T00:00:00.000Z', // wildly wrong clock
        payload: { v: 1 as const, expenseId },
      },
    ];

    expect(findLockedIncomingEvent(existing, incoming)?.id).toBe(incoming[0]?.id);
  });

  it('computes correct balances regardless of clientTs ordering', () => {
    const events = [
      {
        type: 'expense.created' as const,
        seq: 1,
        payload: { v: 1 as const, expenseId: 'e1', label: 'Courses', date: '2026-09-01', payerId: 'alice' as const, amount: 1000 as never, shares: new Map([['alice', 1000 as never], ['bob', 0 as never]]) },
      },
      {
        type: 'settlement.created' as const,
        seq: 2,
        payload: { v: 1 as const, settlementId: 's1', fromMemberId: 'bob', toMemberId: 'alice', amount: 500 as never },
      },
    ];
    // seq order (1, 2) is what matters — clientTs plays no role in computeBalances at all.
    // The expense alone nets to zero (alice paid 1000 and owes her own full
    // 1000 share); the settlement then moves 500 from bob to alice.
    const balances = computeBalances(events);
    expect(balances.get('alice')).toBe(-500);
    expect(balances.get('bob')).toBe(500);
  });
});
