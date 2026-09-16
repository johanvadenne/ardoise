import { describe, expect, it } from 'vitest';
import {
  computeBalances,
  computeFundCalls,
  computeSplit,
  fundCallStates,
  membersOwing,
  money,
  overdueFundCalls,
  remainingToCollect,
  type DomainEvent,
} from '../src/index.js';

const ALICE = 'alice';
const BOB = 'bob';
const CHLOE = 'chloe';

/** Le gîte : 1 200 €, réservé par Alice, chacun 400 € avant le 1er juin. */
const TOTAL = money(120000);
const SHARES = computeSplit(TOTAL, { mode: 'equal', memberIds: [ALICE, BOB, CHLOE] });

const members: DomainEvent[] = [
  { type: 'member.added', seq: 1, payload: { v: 1, memberId: ALICE, name: 'Alice' } },
  { type: 'member.added', seq: 2, payload: { v: 1, memberId: BOB, name: 'Bob' } },
  { type: 'member.added', seq: 3, payload: { v: 1, memberId: CHLOE, name: 'Chloé' } },
];

const call: DomainEvent = {
  type: 'fund_call.created',
  seq: 4,
  payload: {
    v: 1,
    fundCallId: 'f1',
    label: 'Gîte du week-end',
    collectorId: ALICE,
    amount: TOTAL,
    shares: SHARES,
    dueDate: '2026-06-01',
    expectedOn: '2026-07-15',
  },
};

function pay(memberId: string, cents: number, seq: number, date = '2026-05-20'): DomainEvent {
  return {
    type: 'fund_call.contributed',
    seq,
    payload: { v: 1, fundCallId: 'f1', memberId, amount: money(cents), date },
  };
}

const sum = (balances: Map<string, number>) => [...balances.values()].reduce((a, b) => a + b, 0);

describe('un appel de fonds', () => {
  it('starts open, with nothing collected', () => {
    const f = computeFundCalls([...members, call]).get('f1')!;
    expect(f.status).toBe('open');
    expect(remainingToCollect(f)).toBe(120000);
  });

  /**
   * Le point central du lot : annoncer une dépense future n'est pas la faire.
   * Tant que personne n'a versé, aucun solde ne bouge — sans quoi l'organisateur
   * apparaîtrait créditeur de 1 200 € qu'il n'a pas sortis.
   */
  it('moves no balance at all on its own', () => {
    const balances = computeBalances([...members, call]);
    expect([...balances.values()].every((v) => v === 0) || balances.size === 0).toBe(true);
  });

  it('tracks who has paid and who still owes', () => {
    const f = computeFundCalls([...members, call, pay(BOB, 40000, 5)]).get('f1')!;

    expect(f.paid.get(BOB)).toBe(40000);
    expect(membersOwing(f).map((s) => s.memberId).sort()).toEqual([ALICE, CHLOE]);
    expect(remainingToCollect(f)).toBe(80000);
  });

  it('adds up several instalments from the same person', () => {
    const f = computeFundCalls([...members, call, pay(BOB, 20000, 5), pay(BOB, 20000, 6)]).get(
      'f1',
    )!;
    expect(f.paid.get(BOB)).toBe(40000);
    expect(membersOwing(f).map((s) => s.memberId)).not.toContain(BOB);
  });

  it('becomes funded once everyone has paid their share', () => {
    const f = computeFundCalls([
      ...members,
      call,
      pay(ALICE, 40000, 5),
      pay(BOB, 40000, 6),
      pay(CHLOE, 40000, 7),
    ]).get('f1')!;

    expect(f.status).toBe('funded');
    expect(remainingToCollect(f)).toBe(0);
  });

  /** Verser plus que sa part est un fait, pas une erreur à corriger en silence. */
  it('records an overpayment without clamping it', () => {
    const f = computeFundCalls([...members, call, pay(BOB, 50000, 5)]).get('f1')!;
    const bob = fundCallStates(f).find((s) => s.memberId === BOB)!;

    expect(bob.paid).toBe(50000);
    expect(bob.outstanding).toBe(-10000);
    // Un trop-perçu n'est pas un manque : il ne gonfle pas le reste à collecter.
    expect(remainingToCollect(f)).toBe(80000);
  });
});

describe('les versements sont de l’argent réel', () => {
  /**
   * Un versement compte exactement comme un remboursement : celui qui verse est
   * crédité, celui qui encaisse est débité. Aucune sémantique nouvelle, et c'est
   * précisément ce qui rend le lot sûr.
   */
  it('credits the payer and debits the collector', () => {
    const balances = computeBalances([...members, call, pay(BOB, 40000, 5)]);

    expect(balances.get(BOB)).toBe(40000);
    expect(balances.get(ALICE)).toBe(-40000);
    expect(sum(balances)).toBe(0);
  });

  /** Se verser à soi-même n'est pas un transfert : rien ne doit bouger. */
  it('ignores the collector paying their own share', () => {
    const balances = computeBalances([...members, call, pay(ALICE, 40000, 5)]);
    expect([...balances.values()].every((v) => v === 0)).toBe(true);
  });

  /**
   * Le cycle complet que le lot existe pour rendre juste : chacun verse, puis
   * Alice paie le gîte et le déclare. Les deux mouvements s'annulent au centime
   * près, et tout le monde se retrouve à zéro sans avoir rien calculé.
   */
  it('nets out to zero once the real expense is declared', () => {
    const full: DomainEvent[] = [
      ...members,
      call,
      pay(BOB, 40000, 5),
      pay(CHLOE, 40000, 6),
      {
        type: 'expense.created',
        seq: 7,
        payload: {
          v: 2,
          expenseId: 'x1',
          label: 'Gîte du week-end',
          date: '2026-07-15',
          payers: new Map([[ALICE, TOTAL]]),
          amount: TOTAL,
          shares: SHARES,
        },
      },
      { type: 'fund_call.converted', seq: 8, payload: { v: 1, fundCallId: 'f1', expenseId: 'x1' } },
    ];

    const balances = computeBalances(full);
    expect(balances.get(ALICE)).toBe(0);
    expect(balances.get(BOB)).toBe(0);
    expect(balances.get(CHLOE)).toBe(0);
    expect(computeFundCalls(full).get('f1')?.status).toBe('converted');
  });

  /**
   * Le cas qui compte vraiment : le gîte n'a jamais été réservé. L'argent versé
   * ne disparaît pas — Alice le détient toujours, et les soldes le disent.
   * L'effacer à l'annulation ferait disparaître de l'argent réel d'un clic.
   */
  it('keeps the collected money visible after the call is cancelled', () => {
    const abandoned: DomainEvent[] = [
      ...members,
      call,
      pay(BOB, 40000, 5),
      { type: 'fund_call.cancelled', seq: 6, payload: { v: 1, fundCallId: 'f1', reason: 'Annulé' } },
    ];

    expect(computeFundCalls(abandoned).get('f1')?.status).toBe('cancelled');
    const balances = computeBalances(abandoned);
    expect(balances.get(BOB)).toBe(40000);
    expect(balances.get(ALICE)).toBe(-40000);
  });
});

describe('échéance et relances', () => {
  const journal = [...members, call, pay(BOB, 40000, 5)];

  it('is not late on the due date itself', () => {
    const calls = computeFundCalls(journal).values();
    expect(overdueFundCalls(calls, '2026-06-01')).toEqual([]);
  });

  it('is late the day after, and names who still owes', () => {
    const calls = [...computeFundCalls(journal).values()];
    const late = overdueFundCalls(calls, '2026-06-02');

    expect(late).toHaveLength(1);
    expect(membersOwing(late[0]!).map((s) => s.memberId).sort()).toEqual([ALICE, CHLOE]);
  });

  it('stops chasing a call that is fully funded', () => {
    const paid = computeFundCalls([
      ...journal,
      pay(ALICE, 40000, 6),
      pay(CHLOE, 40000, 7),
    ]).values();
    expect(overdueFundCalls(paid, '2026-06-30')).toEqual([]);
  });

  it('stops chasing a cancelled call', () => {
    const cancelled = computeFundCalls([
      ...journal,
      { type: 'fund_call.cancelled', seq: 6, payload: { v: 1, fundCallId: 'f1' } },
    ]).values();
    expect(overdueFundCalls(cancelled, '2026-06-30')).toEqual([]);
  });
});

describe('corrections et annulation', () => {
  it('lets the amount and the deadline be corrected, keeping what was paid', () => {
    const corrected = computeFundCalls([
      ...members,
      call,
      pay(BOB, 40000, 5),
      {
        type: 'fund_call.updated',
        seq: 6,
        payload: {
          v: 1,
          fundCallId: 'f1',
          label: 'Gîte du week-end (moins cher)',
          collectorId: ALICE,
          amount: money(90000),
          shares: computeSplit(money(90000), { mode: 'equal', memberIds: [ALICE, BOB, CHLOE] }),
          dueDate: '2026-06-15',
        },
      },
    ]).get('f1')!;

    expect(corrected.label).toBe('Gîte du week-end (moins cher)');
    expect(corrected.dueDate).toBe('2026-06-15');
    // Les versements survivent à la correction : ils ont bien eu lieu.
    expect(corrected.paid.get(BOB)).toBe(40000);
    expect(corrected.status).toBe('open');
  });

  /** Pierre tombale : une mise à jour rejouée dans le désordre ne rouvre rien. */
  it('stays cancelled whatever arrives afterwards', () => {
    const f = computeFundCalls([
      ...members,
      call,
      { type: 'fund_call.cancelled', seq: 5, payload: { v: 1, fundCallId: 'f1' } },
      { ...call, seq: 6 } as DomainEvent,
    ]).get('f1')!;
    expect(f.status).toBe('cancelled');
  });

  it('ignores a payment on a call that does not exist', () => {
    expect(computeFundCalls([...members, pay(BOB, 40000, 5)]).size).toBe(0);
  });
});
