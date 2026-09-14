import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import {
  createRecurring,
  deleteRecurring,
  setRecurringSuspended,
  updateRecurring,
} from '../src/lib/commands/recurring.js';
import { loadCachedProjections } from '../src/lib/replay.js';

describe('recurring expense commands', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('creates a fixed-amount recurring template', async () => {
    const groupId = 'g1';
    const recurringId = await createRecurring(groupId, {
      label: 'Loyer',
      payerId: 'alice',
      amountCents: 80000,
      dayOfMonth: 1,
      split: { mode: 'equal', memberIds: ['alice', 'bob'] },
    });

    const json = await loadCachedProjections(groupId);
    expect(json?.recurringExpenses).toEqual([
      {
        recurringId,
        label: 'Loyer',
        payerId: 'alice',
        amount: 80000,
        dayOfMonth: 1,
        split: { mode: 'equal', memberIds: ['alice', 'bob'] },
        suspended: false,
      },
    ]);
  });

  it('creates a variable-amount template with a null amount', async () => {
    const groupId = 'g1';
    await createRecurring(groupId, {
      label: 'Électricité',
      payerId: 'alice',
      amountCents: null,
      dayOfMonth: 10,
      split: { mode: 'equal', memberIds: ['alice', 'bob'] },
    });

    const json = await loadCachedProjections(groupId);
    expect(json?.recurringExpenses[0]?.amount).toBeNull();
  });

  it('updates a template, replacing its definition entirely', async () => {
    const groupId = 'g1';
    const recurringId = await createRecurring(groupId, {
      label: 'Loyer',
      payerId: 'alice',
      amountCents: 80000,
      dayOfMonth: 1,
      split: { mode: 'equal', memberIds: ['alice', 'bob'] },
    });

    await updateRecurring(groupId, recurringId, {
      label: 'Loyer',
      payerId: 'bob',
      amountCents: 85000,
      dayOfMonth: 3,
      split: { mode: 'equal', memberIds: ['alice', 'bob'] },
      suspended: false,
    });

    const json = await loadCachedProjections(groupId);
    expect(json?.recurringExpenses[0]).toMatchObject({ payerId: 'bob', amount: 85000, dayOfMonth: 3 });
  });

  it('suspends and resumes a template', async () => {
    const groupId = 'g1';
    const recurringId = await createRecurring(groupId, {
      label: 'Loyer',
      payerId: 'alice',
      amountCents: 80000,
      dayOfMonth: 1,
      split: { mode: 'equal', memberIds: ['alice', 'bob'] },
    });

    await setRecurringSuspended(groupId, recurringId, true);
    let json = await loadCachedProjections(groupId);
    expect(json?.recurringExpenses[0]?.suspended).toBe(true);

    await setRecurringSuspended(groupId, recurringId, false);
    json = await loadCachedProjections(groupId);
    expect(json?.recurringExpenses[0]?.suspended).toBe(false);
  });

  it('deletes a template', async () => {
    const groupId = 'g1';
    const recurringId = await createRecurring(groupId, {
      label: 'Loyer',
      payerId: 'alice',
      amountCents: 80000,
      dayOfMonth: 1,
      split: { mode: 'equal', memberIds: ['alice'] },
    });
    await deleteRecurring(groupId, recurringId);

    const json = await loadCachedProjections(groupId);
    expect(json?.recurringExpenses).toEqual([]);
  });
});
