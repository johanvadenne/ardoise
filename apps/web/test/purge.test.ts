import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import { purgeOldEvents } from '../src/lib/purge.js';
import { loadCachedProjections, replayGroup } from '../src/lib/replay.js';

describe('purgeOldEvents', () => {
  const groupId = 'g1';

  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('deletes superseded events from a closed period, keeping the projection correct', async () => {
    await db.events.bulkAdd([
      {
        id: 'e1',
        groupId,
        seq: 1,
        type: 'expense.created',
        clientTs: '2026-09-01T00:00:00.000Z',
        serverTs: '2026-09-01T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp1', label: 'Courses', date: '2026-09-01', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
      },
      {
        id: 'e2',
        groupId,
        seq: 2,
        type: 'expense.updated',
        clientTs: '2026-09-02T00:00:00.000Z',
        serverTs: '2026-09-02T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp1', label: 'Courses corrigées', date: '2026-09-01', payerId: 'alice', amount: 1200, shares: { alice: 1200 } },
      },
      {
        id: 'e3',
        groupId,
        seq: 3,
        type: 'period.closed',
        clientTs: '2026-09-30T00:00:00.000Z',
        serverTs: '2026-09-30T00:00:00.000Z',
        payload: { v: 1, periodId: '2026-09' },
      },
    ]);

    const purged = await purgeOldEvents(groupId);
    expect(purged).toBe(1);
    expect(await db.events.get('e1')).toBeUndefined();
    expect(await db.events.get('e2')).toBeDefined();

    const projections = await replayGroup(groupId);
    expect(projections.expenses[0]).toMatchObject({ label: 'Courses corrigées', amount: 1200 });
  });

  it('does nothing when no period is closed', async () => {
    await db.events.add({
      id: 'e1',
      groupId,
      seq: 1,
      type: 'expense.created',
      clientTs: '2026-09-01T00:00:00.000Z',
      serverTs: '2026-09-01T00:00:00.000Z',
      payload: { v: 1, expenseId: 'exp1', label: 'Courses', date: '2026-09-01', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
    });

    const purged = await purgeOldEvents(groupId);
    expect(purged).toBe(0);
    expect(await db.events.get('e1')).toBeDefined();
  });

  it('does not touch another group’s events', async () => {
    await db.events.bulkAdd([
      {
        id: 'e1',
        groupId,
        seq: 1,
        type: 'expense.created',
        clientTs: '2026-09-01T00:00:00.000Z',
        serverTs: '2026-09-01T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp1', label: 'Courses', date: '2026-09-01', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
      },
      {
        id: 'e2',
        groupId,
        seq: 2,
        type: 'expense.updated',
        clientTs: '2026-09-02T00:00:00.000Z',
        serverTs: '2026-09-02T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp1', label: 'Courses corrigées', date: '2026-09-01', payerId: 'alice', amount: 1200, shares: { alice: 1200 } },
      },
      {
        id: 'e3',
        groupId,
        seq: 3,
        type: 'period.closed',
        clientTs: '2026-09-30T00:00:00.000Z',
        serverTs: '2026-09-30T00:00:00.000Z',
        payload: { v: 1, periodId: '2026-09' },
      },
      {
        id: 'other-e1',
        groupId: 'g2',
        seq: 1,
        type: 'expense.created',
        clientTs: '2026-09-01T00:00:00.000Z',
        serverTs: '2026-09-01T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp1', label: 'Courses', date: '2026-09-01', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
      },
    ]);

    await purgeOldEvents(groupId);
    expect(await db.events.get('other-e1')).toBeDefined();
  });

  it('refreshes the projections cache after purging, for loadCachedProjections consumers', async () => {
    await db.events.bulkAdd([
      {
        id: 'e1',
        groupId,
        seq: 1,
        type: 'expense.created',
        clientTs: '2026-09-01T00:00:00.000Z',
        serverTs: '2026-09-01T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp1', label: 'Courses', date: '2026-09-01', payerId: 'alice', amount: 1000, shares: { alice: 1000 } },
      },
      {
        id: 'e2',
        groupId,
        seq: 2,
        type: 'expense.updated',
        clientTs: '2026-09-02T00:00:00.000Z',
        serverTs: '2026-09-02T00:00:00.000Z',
        payload: { v: 1, expenseId: 'exp1', label: 'Courses corrigées', date: '2026-09-01', payerId: 'alice', amount: 1200, shares: { alice: 1200 } },
      },
      {
        id: 'e3',
        groupId,
        seq: 3,
        type: 'period.closed',
        clientTs: '2026-09-30T00:00:00.000Z',
        serverTs: '2026-09-30T00:00:00.000Z',
        payload: { v: 1, periodId: '2026-09' },
      },
    ]);

    await purgeOldEvents(groupId);
    const cached = await loadCachedProjections(groupId);
    expect(cached?.expenses[0]).toMatchObject({ label: 'Courses corrigées' });
  });
});
