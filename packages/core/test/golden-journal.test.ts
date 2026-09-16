import { describe, expect, it } from 'vitest';
import { computeBalances, computeProjections } from '../src/index.js';
import {
  ALICE,
  BOB,
  CHLOE,
  GOLDEN_BALANCES,
  GOLDEN_EXPENSE_TOTAL,
  GOLDEN_JOURNAL,
  GOLDEN_LIVE_EXPENSE_COUNT,
  GROUP,
} from './golden-journal.js';

/**
 * Le test de non-régression du rejeu (V1.2, lot E).
 *
 * Il ne vérifie pas que le code est cohérent avec lui-même : il le compare à
 * des nombres écrits à la main dans `golden-journal.ts`. C'est la seule forme
 * de test qui puisse attraper un rejeu devenu faux **partout à la fois**.
 *
 * S'il échoue, corriger le code avant d'envisager de toucher aux attentes.
 */
describe('journal de référence — rejeu figé', () => {
  it('produces exactly the expected balances, to the cent', () => {
    const balances = computeBalances(GOLDEN_JOURNAL);

    for (const [memberId, expected] of GOLDEN_BALANCES) {
      expect(balances.get(memberId)).toBe(expected);
    }
    expect(balances.size).toBe(GOLDEN_BALANCES.size);
  });

  it('keeps the sum of balances at exactly zero', () => {
    const total = [...computeBalances(GOLDEN_JOURNAL).values()].reduce((a, b) => a + b, 0);
    expect(total).toBe(0);
  });

  /** Rejouer dans le désordre doit donner le même résultat : seul `seq` compte. */
  it('is insensitive to the order events arrive in', () => {
    const shuffled = [...GOLDEN_JOURNAL].reverse();
    expect(computeBalances(shuffled)).toEqual(computeBalances(GOLDEN_JOURNAL));
  });

  it('rebuilds the same projections whatever the order', () => {
    const forward = computeProjections(GOLDEN_JOURNAL);
    const backward = computeProjections([...GOLDEN_JOURNAL].reverse());
    expect(backward.expenses).toEqual(forward.expenses);
    expect(backward.members).toEqual(forward.members);
  });

  it('keeps only the live expenses, at the expected total', () => {
    const { expenses } = computeProjections(GOLDEN_JOURNAL);
    expect(expenses.size).toBe(GOLDEN_LIVE_EXPENSE_COUNT);

    const total = [...expenses.values()].reduce((sum, expense) => sum + expense.amount, 0);
    expect(total).toBe(GOLDEN_EXPENSE_TOTAL);
  });

  it('keeps the last version of an edited expense, not the first', () => {
    const { expenses } = computeProjections(GOLDEN_JOURNAL);
    const electricity = expenses.get('e1000000-0000-4000-8000-000000000003');
    expect(electricity?.label).toBe('Électricité (régularisée)');
    expect(electricity?.amount).toBe(90_00);
  });

  it('never resurrects a deleted expense', () => {
    const { expenses } = computeProjections(GOLDEN_JOURNAL);
    expect(expenses.has('e1000000-0000-4000-8000-000000000004')).toBe(false);
  });

  it('keeps a removed member, their history and their balance', () => {
    const { members } = computeProjections(GOLDEN_JOURNAL);
    expect(members.get(CHLOE)?.removed).toBe(true);
    expect(members.get(CHLOE)?.name).toBe('Chloé');
    expect(computeBalances(GOLDEN_JOURNAL).get(CHLOE)).toBe(1467);
  });

  it('records the group and its closed period', () => {
    const projections = computeProjections(GOLDEN_JOURNAL);
    expect(projections.groups.get(GROUP)?.name).toBe('La Coloc');
    expect(projections.periods.get('2026-09')?.closed).toBe(true);
  });

  it('credits each advance and debits each share, exactly once', () => {
    const balances = computeBalances(GOLDEN_JOURNAL);
    // Alice a avancé 100 €, porte 33,34 € + 30 €, et a reçu 20 € de Bob.
    expect(balances.get(ALICE)).toBe(100_00 - 33_34 - 30_00 - 20_00);
    // Bob a avancé 24 €, porte 33,33 + 12 + 30, et a versé 20 €.
    expect(balances.get(BOB)).toBe(24_00 - 33_33 - 12_00 - 30_00 + 20_00);
  });
});
