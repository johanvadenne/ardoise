import { describe, expect, it } from 'vitest';
import {
  assertPayersCoverAmount,
  computeBalances,
  computeProjections,
  ExpenseIntegrityError,
  money,
  normalizeExpense,
  solePayer,
  toDomainEvent,
} from '../src/index.js';
import type { DomainEvent, StoredWireEvent } from '../src/index.js';

/**
 * « Tests de rejeu mixte : un groupe contenant des événements v1 et v2 »
 * (V1.2, lot A).
 *
 * Le cas qui compte vraiment : un groupe existant, dont l'historique a été
 * écrit avant la V1.2, continue de vivre après la mise à jour. Ses anciennes
 * dépenses restent en v1 pour toujours, les nouvelles arrivent en v2, et les
 * soldes doivent rester justes au centime **sans** que rien n'ait été réécrit.
 */

const ALICE = 'alice';
const BOB = 'bob';
const CHLOE = 'chloe';

/** Un journal qui traverse la mise à jour : v1 avant, v2 après. */
const MIXED: readonly DomainEvent[] = [
  { type: 'member.added', seq: 1, payload: { v: 1, memberId: ALICE, name: 'Alice' } },
  { type: 'member.added', seq: 2, payload: { v: 1, memberId: BOB, name: 'Bob' } },
  { type: 'member.added', seq: 3, payload: { v: 1, memberId: CHLOE, name: 'Chloé' } },

  // Avant la V1.2 : un payeur unique, pas d'autre choix possible.
  {
    type: 'expense.created',
    seq: 4,
    payload: {
      v: 1,
      expenseId: 'ancienne',
      label: 'Courses',
      date: '2026-09-02',
      payerId: ALICE,
      amount: money(90_00),
      shares: new Map([
        [ALICE, money(30_00)],
        [BOB, money(30_00)],
        [CHLOE, money(30_00)],
      ]),
    },
  },

  // Après : le resto payé à deux, enfin représentable.
  {
    type: 'expense.created',
    seq: 5,
    payload: {
      v: 2,
      expenseId: 'nouvelle',
      label: 'Resto',
      date: '2026-09-20',
      payers: new Map([
        [BOB, money(120_00)],
        [CHLOE, money(60_00)],
      ]),
      amount: money(180_00),
      shares: new Map([
        [ALICE, money(60_00)],
        [BOB, money(60_00)],
        [CHLOE, money(60_00)],
      ]),
    },
  },
];

describe('rejeu mixte v1 + v2', () => {
  it('normalises a v1 expense into a single advance covering the whole amount', () => {
    const normalized = normalizeExpense(MIXED[3]!.payload as never);
    expect(normalized.payers).toEqual(new Map([[ALICE, 90_00]]));
    expect(solePayer(normalized.payers)).toBe(ALICE);
  });

  it('keeps a v2 expense’s advances exactly as written', () => {
    const normalized = normalizeExpense(MIXED[4]!.payload as never);
    expect(normalized.payers).toEqual(
      new Map([
        [BOB, 120_00],
        [CHLOE, 60_00],
      ]),
    );
    // Plusieurs payeurs : pas de payeur unique à désigner, et on ne prétend pas.
    expect(solePayer(normalized.payers)).toBeNull();
  });

  /** L'invariant du produit, sur un journal de versions mélangées. */
  it('keeps the sum of balances at exactly zero', () => {
    const total = [...computeBalances(MIXED).values()].reduce((a, b) => a + b, 0);
    expect(total).toBe(0);
  });

  it('credits each payer what they actually advanced', () => {
    const balances = computeBalances(MIXED);

    // Alice : +90 € avancés, −30 € (courses), −60 € (resto) = 0.
    expect(balances.get(ALICE)).toBe(90_00 - 30_00 - 60_00);
    // Bob : +120 € avancés, −30 €, −60 € = +30 €.
    expect(balances.get(BOB)).toBe(120_00 - 30_00 - 60_00);
    // Chloé : +60 € avancés, −30 €, −60 € = −30 €.
    expect(balances.get(CHLOE)).toBe(60_00 - 30_00 - 60_00);
  });

  it('is insensitive to the order the two versions arrive in', () => {
    expect(computeBalances([...MIXED].reverse())).toEqual(computeBalances(MIXED));
  });

  /** Une v1 modifiée par une v2 : la dernière version gagne, comme toujours. */
  it('lets a v2 update supersede a v1 creation', () => {
    const upgraded = computeProjections([
      ...MIXED,
      {
        type: 'expense.updated',
        seq: 6,
        payload: {
          v: 2,
          expenseId: 'ancienne',
          label: 'Courses (à deux)',
          date: '2026-09-02',
          payers: new Map([
            [ALICE, money(50_00)],
            [BOB, money(40_00)],
          ]),
          amount: money(90_00),
          shares: new Map([
            [ALICE, money(30_00)],
            [BOB, money(30_00)],
            [CHLOE, money(30_00)],
          ]),
        },
      },
    ]);

    const expense = upgraded.expenses.get('ancienne');
    expect(expense?.label).toBe('Courses (à deux)');
    expect(expense?.payers).toEqual(
      new Map([
        [ALICE, 50_00],
        [BOB, 40_00],
      ]),
    );
  });

  it('survives the wire round-trip for both versions', () => {
    const stored: StoredWireEvent[] = [
      {
        id: 'x1',
        groupId: 'g',
        seq: 1,
        serverTs: '2026-09-02T00:00:00.000Z',
        clientTs: '2026-09-02T00:00:00.000Z',
        type: 'expense.created',
        payload: {
          v: 1,
          expenseId: 'a',
          label: 'Courses',
          date: '2026-09-02',
          payerId: ALICE,
          amount: 90_00,
          shares: { [ALICE]: 45_00, [BOB]: 45_00 },
        },
      },
      {
        id: 'x2',
        groupId: 'g',
        seq: 2,
        serverTs: '2026-09-20T00:00:00.000Z',
        clientTs: '2026-09-20T00:00:00.000Z',
        type: 'expense.created',
        payload: {
          v: 2,
          expenseId: 'b',
          label: 'Resto',
          date: '2026-09-20',
          payers: { [BOB]: 120_00, [CHLOE]: 60_00 },
          amount: 180_00,
          shares: { [ALICE]: 60_00, [BOB]: 60_00, [CHLOE]: 60_00 },
        },
      },
    ];

    const { expenses } = computeProjections(stored.map(toDomainEvent));
    expect(expenses.get('a')?.payers).toEqual(new Map([[ALICE, 90_00]]));
    expect(expenses.get('b')?.payers).toEqual(
      new Map([
        [BOB, 120_00],
        [CHLOE, 60_00],
      ]),
    );
  });
});

describe('assertPayersCoverAmount', () => {
  it('accepts advances that add up exactly', () => {
    expect(() =>
      assertPayersCoverAmount(
        new Map([
          [ALICE, money(120_00)],
          [BOB, money(60_00)],
        ]),
        money(180_00),
      ),
    ).not.toThrow();
  });

  /**
   * Un centime d'écart créerait de l'argent à partir de rien, et la somme des
   * soldes cesserait de valoir zéro. C'est le garde-fou de tout le lot A.
   */
  it('refuses advances that fall a single cent short', () => {
    expect(() =>
      assertPayersCoverAmount(new Map([[ALICE, money(179_99)]]), money(180_00)),
    ).toThrow(ExpenseIntegrityError);
  });

  it('refuses advances that exceed the amount', () => {
    expect(() =>
      assertPayersCoverAmount(new Map([[ALICE, money(180_01)]]), money(180_00)),
    ).toThrow(ExpenseIntegrityError);
  });

  it('refuses an expense with no payer at all', () => {
    expect(() => assertPayersCoverAmount(new Map(), money(100))).toThrow(ExpenseIntegrityError);
  });
});
