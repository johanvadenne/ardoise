import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import { loadCachedProjections, loadExpenseHistory, replayGroup } from '../src/lib/replay.js';

describe('replayGroup', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('computes projections from locally stored events and caches them', async () => {
    const groupId = 'g1';
    await db.events.add({
      id: 'e1',
      groupId,
      seq: 1,
      type: 'member.added',
      clientTs: new Date().toISOString(),
      serverTs: new Date().toISOString(),
      payload: { v: 1, memberId: 'm1', name: 'Alice' },
    });

    const json = await replayGroup(groupId);
    expect(json.members).toMatchObject([{ memberId: 'm1', name: 'Alice', removed: false }]);

    const cached = await loadCachedProjections(groupId);
    expect(cached).toEqual(json);
  });

  it('returns null from the cache when nothing has been replayed yet', async () => {
    expect(await loadCachedProjections('unknown-group')).toBeNull();
  });

  it('ignores events belonging to a different group', async () => {
    await db.events.bulkAdd([
      {
        id: 'e1',
        groupId: 'g1',
        seq: 1,
        type: 'member.added',
        clientTs: new Date().toISOString(),
        serverTs: new Date().toISOString(),
        payload: { v: 1, memberId: 'm1', name: 'Alice' },
      },
      {
        id: 'e2',
        groupId: 'g2',
        seq: 1,
        type: 'member.added',
        clientTs: new Date().toISOString(),
        serverTs: new Date().toISOString(),
        payload: { v: 1, memberId: 'm2', name: 'Bob' },
      },
    ]);

    const json = await replayGroup('g1');
    expect(json.members).toMatchObject([{ memberId: 'm1', name: 'Alice', removed: false }]);
  });

  it('records the highest seq replayed, for the sync cursor to build on', async () => {
    const groupId = 'g1';
    await db.events.bulkAdd([
      {
        id: 'e1',
        groupId,
        seq: 1,
        type: 'member.added',
        clientTs: new Date().toISOString(),
        serverTs: new Date().toISOString(),
        payload: { v: 1, memberId: 'm1', name: 'Alice' },
      },
      {
        id: 'e2',
        groupId,
        seq: 5,
        type: 'member.added',
        clientTs: new Date().toISOString(),
        serverTs: new Date().toISOString(),
        payload: { v: 1, memberId: 'm2', name: 'Bob' },
      },
    ]);

    await replayGroup(groupId);
    const cached = await db.projectionsCache.get(groupId);
    expect(cached?.seq).toBe(5);
  });

  it('shows a locally-created event immediately, before it has synced', async () => {
    const groupId = 'g1';
    await db.outbox.add({
      id: 'pending-1',
      groupId,
      type: 'member.added',
      clientTs: new Date().toISOString(),
      payload: { v: 1, memberId: 'm1', name: 'Alice' },
    });

    const json = await replayGroup(groupId);
    expect(json.members).toMatchObject([{ memberId: 'm1', name: 'Alice', removed: false }]);
  });

  it('orders pending outbox events after every synced event', async () => {
    const groupId = 'g1';
    await db.events.add({
      id: 'e1',
      groupId,
      seq: 1,
      type: 'member.added',
      clientTs: new Date(0).toISOString(),
      serverTs: new Date(0).toISOString(),
      payload: { v: 1, memberId: 'm1', name: 'Alice' },
    });
    await db.outbox.add({
      id: 'pending-1',
      groupId,
      type: 'member.updated',
      clientTs: new Date(1).toISOString(),
      payload: { v: 1, memberId: 'm1', name: 'Alicia' },
    });

    const json = await replayGroup(groupId);
    expect(json.members).toMatchObject([{ memberId: 'm1', name: 'Alicia', removed: false }]);
  });

  it('does not let a pending event bump the cached (synced) seq', async () => {
    const groupId = 'g1';
    await db.events.add({
      id: 'e1',
      groupId,
      seq: 1,
      type: 'member.added',
      clientTs: new Date().toISOString(),
      serverTs: new Date().toISOString(),
      payload: { v: 1, memberId: 'm1', name: 'Alice' },
    });
    await db.outbox.add({
      id: 'pending-1',
      groupId,
      type: 'member.updated',
      clientTs: new Date().toISOString(),
      payload: { v: 1, memberId: 'm1', name: 'Alicia' },
    });

    await replayGroup(groupId);
    const cached = await db.projectionsCache.get(groupId);
    expect(cached?.seq).toBe(1);
  });
});

describe('loadExpenseHistory', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('lists every created/updated/deleted event for one expense, oldest first', async () => {
    const groupId = 'g1';
    await db.events.bulkAdd([
      {
        id: 'e1',
        groupId,
        seq: 1,
        type: 'expense.created',
        clientTs: '2026-01-01T00:00:00.000Z',
        serverTs: '2026-01-01T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp-1', label: 'Courses', date: '2026-01-01', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
      },
      {
        id: 'e2',
        groupId,
        seq: 2,
        type: 'expense.updated',
        clientTs: '2026-01-02T00:00:00.000Z',
        serverTs: '2026-01-02T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp-1', label: 'Courses (corrigé)', date: '2026-01-01', payerId: 'alice', amount: 1500, shares: { alice: 1500 } },
      },
      {
        id: 'e3',
        groupId,
        seq: 3,
        type: 'expense.created',
        clientTs: '2026-01-03T00:00:00.000Z',
        serverTs: '2026-01-03T00:00:00.000Z',
        payload: { v: 1, expenseId: 'other-expense', label: 'Autre', date: '2026-01-03', payerId: 'bob', amount: 500, shares: { bob: 500 } },
      },
    ]);

    const history = await loadExpenseHistory(groupId, 'exp-1');
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({ type: 'expense.created', amount: 1000 });
    expect(history[1]).toMatchObject({ type: 'expense.updated', label: 'Courses (corrigé)', amount: 1500 });
  });

  it('includes a deletion in the history', async () => {
    const groupId = 'g1';
    await db.events.bulkAdd([
      {
        id: 'e1',
        groupId,
        seq: 1,
        type: 'expense.created',
        clientTs: '2026-01-01T00:00:00.000Z',
        serverTs: '2026-01-01T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp-1', label: 'Courses', date: '2026-01-01', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
      },
      {
        id: 'e2',
        groupId,
        seq: 2,
        type: 'expense.deleted',
        clientTs: '2026-01-02T00:00:00.000Z',
        serverTs: '2026-01-02T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp-1' },
      },
    ]);

    const history = await loadExpenseHistory(groupId, 'exp-1');
    expect(history.map((h) => h.type)).toEqual(['expense.created', 'expense.deleted']);
  });
});
