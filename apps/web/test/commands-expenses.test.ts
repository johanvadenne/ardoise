import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import { createExpense, deleteExpense, updateExpense } from '../src/lib/commands/expenses.js';
import { loadCachedProjections } from '../src/lib/replay.js';

describe('expense commands', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('creates an expense split equally, visible locally right away', async () => {
    const groupId = 'g1';
    const expenseId = await createExpense({
      groupId,
      label: 'Courses',
      date: '2026-09-13',
      payers: new Map([['alice', 3000]]),
      amountCents: 3000,
      split: { mode: 'equal', memberIds: ['alice', 'bob', 'carol'] },
    });

    expect(await db.outbox.count()).toBe(1);

    const json = await loadCachedProjections(groupId);
    const expense = json?.expenses.find((e) => e.expenseId === expenseId);
    expect(expense).toMatchObject({ label: 'Courses', date: '2026-09-13', payers: { alice: 3000 }, amount: 3000 });
    expect(expense?.shares).toEqual({ alice: 1000, bob: 1000, carol: 1000 });
  });

  it('omits the category field entirely when none is given', async () => {
    const groupId = 'g1';
    await createExpense({
      groupId,
      label: 'Courses',
      date: '2026-09-13',
      payers: new Map([['alice', 1000]]),
      amountCents: 1000,
      split: { mode: 'equal', memberIds: ['alice'] },
    });
    const [event] = await db.outbox.toArray();
    expect(event?.payload).not.toHaveProperty('category');
  });

  it('includes the category when one is given', async () => {
    const groupId = 'g1';
    await createExpense({
      groupId,
      label: 'Courses',
      date: '2026-09-13',
      payers: new Map([['alice', 1000]]),
      amountCents: 1000,
      split: { mode: 'equal', memberIds: ['alice'] },
      category: 'Alimentation',
    });
    const [event] = await db.outbox.toArray();
    expect(event?.payload).toMatchObject({ category: 'Alimentation' });
  });

  it('rejects a split whose members do not sum to the total (fixed mode)', async () => {
    await expect(
      createExpense({
        groupId: 'g1',
        label: 'Courses',
        date: '2026-09-13',
        payers: new Map([['alice', 1000]]),
        amountCents: 1000,
        split: { mode: 'fixed', amounts: new Map([['alice', 500 as never]]) },
      }),
    ).rejects.toThrow();
  });

  it('updates an expense, replacing the previous shares entirely', async () => {
    const groupId = 'g1';
    const expenseId = await createExpense({
      groupId,
      label: 'Courses',
      date: '2026-09-13',
      payers: new Map([['alice', 1000]]),
      amountCents: 1000,
      split: { mode: 'equal', memberIds: ['alice', 'bob'] },
    });

    await updateExpense({
      groupId,
      expenseId,
      label: 'Courses (corrigé)',
      date: '2026-09-14',
      payers: new Map([['bob', 2000]]),
      amountCents: 2000,
      split: { mode: 'equal', memberIds: ['alice', 'bob'] },
    });

    const json = await loadCachedProjections(groupId);
    const expense = json?.expenses.find((e) => e.expenseId === expenseId);
    expect(expense).toMatchObject({ label: 'Courses (corrigé)', date: '2026-09-14', payers: { bob: 2000 }, amount: 2000 });
  });

  it('deletes an expense, removing it from the projections', async () => {
    const groupId = 'g1';
    const expenseId = await createExpense({
      groupId,
      label: 'Courses',
      date: '2026-09-13',
      payers: new Map([['alice', 1000]]),
      amountCents: 1000,
      split: { mode: 'equal', memberIds: ['alice'] },
    });

    await deleteExpense(groupId, expenseId);

    const json = await loadCachedProjections(groupId);
    expect(json?.expenses.find((e) => e.expenseId === expenseId)).toBeUndefined();
  });
});
