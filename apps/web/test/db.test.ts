import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { clearLocalGroupData, db } from '../src/lib/db.js';

describe('clearLocalGroupData', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
    await db.subscriptionCache.clear();
  });

  it('wipes every local table for the group, leaving other groups untouched', async () => {
    await db.events.add({
      id: 'e1',
      groupId: 'g1',
      seq: 1,
      type: 'expense.created',
      clientTs: '2026-09-01T00:00:00.000Z',
      serverTs: '2026-09-01T00:00:00.000Z',
      payload: { v: 1, expenseId: 'x1', label: 'Courses', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } },
    });
    await db.outbox.put({
      id: 'o1',
      groupId: 'g1',
      type: 'expense.created',
      clientTs: '2026-09-02T00:00:00.000Z',
      payload: { v: 1, expenseId: 'x2', label: 'Autre', date: '2026-09-02', payerId: 'a', amount: 200, shares: { a: 200 } },
    });
    await db.projectionsCache.put({ groupId: 'g1', seq: 1, json: '{}' });
    await db.subscriptionCache.put({ groupId: 'g1', status: 'active', currentPeriodEnd: null });

    await db.events.add({
      id: 'e2',
      groupId: 'g2',
      seq: 1,
      type: 'expense.created',
      clientTs: '2026-09-01T00:00:00.000Z',
      serverTs: '2026-09-01T00:00:00.000Z',
      payload: { v: 1, expenseId: 'x3', label: 'Autre groupe', date: '2026-09-01', payerId: 'a', amount: 100, shares: { a: 100 } },
    });

    await clearLocalGroupData('g1');

    expect(await db.events.where('groupId').equals('g1').count()).toBe(0);
    expect(await db.outbox.where('groupId').equals('g1').count()).toBe(0);
    expect(await db.projectionsCache.get('g1')).toBeUndefined();
    expect(await db.subscriptionCache.get('g1')).toBeUndefined();

    expect(await db.events.where('groupId').equals('g2').count()).toBe(1);
  });
});
