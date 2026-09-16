import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import { createExpense, updateExpense } from '../src/lib/commands/expenses.js';
import { loadCachedProjections } from '../src/lib/replay.js';
import type { ForeignAmount } from '@zero/core';

const groupId = 'g1';

const swiss: ForeignAmount = {
  currency: 'CHF',
  amount: 10000,
  rate: 1.07,
  rateSource: 'reference',
  rateAsOf: '2026-03-10',
};

function baseInput<T extends Record<string, unknown>>(overrides = {} as T) {
  return {
    groupId,
    label: 'Fondue',
    date: '2026-03-10',
    // Déjà converti : 100 CHF à 1,07.
    amountCents: 10700,
    payers: new Map([['alice', 10700]]),
    split: { mode: 'equal' as const, memberIds: ['alice', 'bob'] },
    ...overrides,
  };
}

describe('dépense en devise étrangère (V2, lot B2)', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  /** La présence d'une provenance est ce qui fait passer l'événement en v3. */
  it('writes a v3 event when the expense was paid in another currency', async () => {
    await createExpense(baseInput({ original: swiss }));

    const [queued] = await db.outbox.toArray();
    expect(queued?.payload).toMatchObject({ v: 3, amount: 10700, original: swiss });
  });

  it('still writes a plain v2 when there is nothing to convert', async () => {
    await createExpense(baseInput());

    const [queued] = await db.outbox.toArray();
    expect(queued?.payload).toMatchObject({ v: 2 });
    expect(queued?.payload).not.toHaveProperty('original');
  });

  /**
   * Le point décisif du lot : les montants qui circulent sont ceux de la devise
   * du groupe, déjà convertis. Les soldes n'ont donc aucune conscience du
   * change, et leur somme reste nulle.
   */
  it('splits and settles in the group currency, as if the expense were local', async () => {
    await createExpense(baseInput({ original: swiss }));

    const json = await loadCachedProjections(groupId);
    const expense = json?.expenses[0];
    expect(expense?.amount).toBe(10700);
    expect(expense?.shares).toEqual({ alice: 5350, bob: 5350 });
    expect(expense?.original).toEqual(swiss);
  });

  /**
   * « Dépense modifiée un mois plus tard » : le taux reste celui de mars.
   * L'écran renvoie la provenance telle quelle, et le montant ne bouge pas.
   */
  it('keeps the original rate when the expense is edited later', async () => {
    const expenseId = await createExpense(baseInput({ original: swiss }));
    await updateExpense(baseInput({ expenseId, label: 'Fondue au restaurant', original: swiss }));

    const json = await loadCachedProjections(groupId);
    const expense = json?.expenses[0];
    expect(expense?.label).toBe('Fondue au restaurant');
    expect(expense?.amount).toBe(10700);
    expect(expense?.original?.rate).toBe(1.07);
    expect(expense?.original?.rateAsOf).toBe('2026-03-10');
  });

  it('can turn a foreign expense back into a local one', async () => {
    const expenseId = await createExpense(baseInput({ original: swiss }));
    await updateExpense(baseInput({ expenseId, amountCents: 9000, payers: new Map([['alice', 9000]]) }));

    const json = await loadCachedProjections(groupId);
    expect(json?.expenses[0]?.original).toBeUndefined();
    expect(json?.expenses[0]?.amount).toBe(9000);
  });

  it('records a hand-typed rate with no publication day', async () => {
    await createExpense(
      baseInput({
        original: {
          currency: 'CHF',
          amount: 10000,
          rate: 1.07,
          rateSource: 'manual',
        } satisfies ForeignAmount,
      }),
    );

    const json = await loadCachedProjections(groupId);
    expect(json?.expenses[0]?.original?.rateSource).toBe('manual');
    expect(json?.expenses[0]?.original?.rateAsOf).toBeUndefined();
  });

  /** L'invariant du zéro ne connaît pas d'exception, devise étrangère comprise. */
  it('refuses to write advances that do not cover the converted amount', async () => {
    await expect(
      createExpense(baseInput({ original: swiss, payers: new Map([['alice', 10000]]) })),
    ).rejects.toThrow();
    expect(await db.outbox.count()).toBe(0);
  });
});
