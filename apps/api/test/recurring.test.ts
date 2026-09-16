import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { computeProjections, toDomainEvent } from '@zero/core';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { generateDueRecurringExpenses } from '../src/recurring.js';

describe('generateDueRecurringExpenses', () => {
  let store: InMemoryEventStore;
  let groupId: string;

  beforeEach(async () => {
    store = new InMemoryEventStore();
    groupId = randomUUID();
    await store.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'recurring.created',
          clientTs: '2026-09-01T00:00:00.000Z',
          payload: {
            v: 1,
            recurringId: 'r1',
            label: 'Loyer',
            payerId: 'alice',
            amount: 80000,
            dayOfMonth: 5,
            split: { mode: 'equal', memberIds: ['alice', 'bob'] },
          },
        },
      ],
      { deviceId: 'test' },
    );
  });

  it('generates an expense for a template due today', async () => {
    const today = new Date('2026-09-05T03:00:00.000Z');
    const generated = await generateDueRecurringExpenses(store, today);
    expect(generated).toEqual([{ groupId, recurringId: 'r1' }]);

    const stored = await store.listAll(groupId);
    const projections = computeProjections(stored.map(toDomainEvent));
    expect(projections.expenses.size).toBe(1);
    const [expense] = [...projections.expenses.values()];
    // Le serveur continue d'émettre des récurrentes en v1 : c'est valide pour
    // toujours, et ça garde le chemin de rejeu v1 vivant en production plutôt
    // que seulement dans un test. Le rejeu le normalise en une avance unique.
    expect(expense).toMatchObject({
      label: 'Loyer',
      payers: new Map([['alice', 80000]]),
      amount: 80000,
      date: '2026-09-05',
    });
  });

  it('does not generate anything on a day that does not match', async () => {
    const generated = await generateDueRecurringExpenses(store, new Date('2026-09-06T03:00:00.000Z'));
    expect(generated).toEqual([]);
  });

  it('is idempotent: running twice for the same day produces one expense, not two', async () => {
    const today = new Date('2026-09-05T03:00:00.000Z');
    await generateDueRecurringExpenses(store, today);
    await generateDueRecurringExpenses(store, today);

    const stored = await store.listAll(groupId);
    const projections = computeProjections(stored.map(toDomainEvent));
    expect(projections.expenses.size).toBe(1);
  });

  it('generates again the following month, as a distinct expense', async () => {
    await generateDueRecurringExpenses(store, new Date('2026-09-05T03:00:00.000Z'));
    await generateDueRecurringExpenses(store, new Date('2026-10-05T03:00:00.000Z'));

    const stored = await store.listAll(groupId);
    const projections = computeProjections(stored.map(toDomainEvent));
    expect(projections.expenses.size).toBe(2);
  });

  it('skips a suspended template', async () => {
    await store.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'recurring.updated',
          clientTs: '2026-09-02T00:00:00.000Z',
          payload: {
            v: 1,
            recurringId: 'r1',
            label: 'Loyer',
            payerId: 'alice',
            amount: 80000,
            dayOfMonth: 5,
            split: { mode: 'equal', memberIds: ['alice', 'bob'] },
            suspended: true,
          },
        },
      ],
      { deviceId: 'test' },
    );

    const generated = await generateDueRecurringExpenses(store, new Date('2026-09-05T03:00:00.000Z'));
    expect(generated).toEqual([]);
  });

  it('processes every group independently', async () => {
    const otherGroupId = randomUUID();
    await store.append(
      otherGroupId,
      [
        {
          id: randomUUID(),
          type: 'recurring.created',
          clientTs: '2026-09-01T00:00:00.000Z',
          payload: {
            v: 1,
            recurringId: 'r2',
            label: 'Box',
            payerId: 'carol',
            amount: 3000,
            dayOfMonth: 5,
            split: { mode: 'equal', memberIds: ['carol'] },
          },
        },
      ],
      { deviceId: 'test' },
    );

    const generated = await generateDueRecurringExpenses(store, new Date('2026-09-05T03:00:00.000Z'));
    expect(generated).toHaveLength(2);
    expect(generated.map((g) => g.groupId).sort()).toEqual([groupId, otherGroupId].sort());
  });
});
