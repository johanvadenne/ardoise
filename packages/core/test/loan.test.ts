import { describe, expect, it } from 'vitest';
import {
  computeBalances,
  computeLoanBalances,
  computeLoans,
  computeProjections,
  gateLoans,
  isLoanActive,
  mergeBalances,
  money,
  overdueLoans,
  remainingOn,
} from '../src/index.js';
import type { DomainEvent } from '../src/index.js';

const ALICE = 'alice';
const BOB = 'bob';
const CHLOE = 'chloe';

const base: DomainEvent[] = [
  { type: 'member.added', seq: 1, payload: { v: 1, memberId: ALICE, name: 'Alice' } },
  { type: 'member.added', seq: 2, payload: { v: 1, memberId: BOB, name: 'Bob' } },
  { type: 'member.added', seq: 3, payload: { v: 1, memberId: CHLOE, name: 'Chloé' } },
  // Une vraie dépense partagée, pour vérifier que les prêts ne s'y mêlent pas.
  {
    type: 'expense.created',
    seq: 4,
    payload: {
      v: 1,
      expenseId: 'e1',
      label: 'Courses',
      date: '2026-09-02',
      payerId: ALICE,
      amount: money(60_00),
      shares: new Map([
        [ALICE, money(20_00)],
        [BOB, money(20_00)],
        [CHLOE, money(20_00)],
      ]),
    },
  },
];

/** Alice dépanne Bob de 200 €. */
const loan = (seq: number, overrides: Record<string, unknown> = {}): DomainEvent => ({
  type: 'loan.created',
  seq,
  payload: {
    v: 1,
    loanId: `l${seq}`,
    lenderId: ALICE,
    borrowerId: BOB,
    amount: money(200_00),
    date: '2026-09-05',
    ...overrides,
  },
});

describe('prêts — registre séparé', () => {
  const events = [...base, loan(5)];

  /** La règle 3 : un prêt n'entre jamais dans les totaux de dépenses. */
  it('never appears in the expense projections or their total', () => {
    const { expenses } = computeProjections(events);
    expect(expenses.size).toBe(1);
    const total = [...expenses.values()].reduce((sum, e) => sum + e.amount, 0);
    expect(total).toBe(60_00);
  });

  /**
   * Le point que la feuille de route dit le plus important : « tu me dois 20 € »
   * ne doit pas devenir « tu me dois 220 € » parce qu'un dépannage traîne.
   */
  it('leaves the charge balances completely untouched', () => {
    expect(computeBalances(events)).toEqual(computeBalances(base));
    expect(computeBalances(events).get(BOB)).toBe(-20_00);
  });

  it('computes loan balances in their own register', () => {
    const balances = computeLoanBalances(computeLoans(events).values());
    expect(balances.get(ALICE)).toBe(200_00);
    expect(balances.get(BOB)).toBe(-200_00);
    expect(balances.get(CHLOE)).toBeUndefined();
  });

  it('keeps the sum of loan balances at zero', () => {
    const total = [...computeLoanBalances(computeLoans(events).values()).values()].reduce(
      (a, b) => a + b,
      0,
    );
    expect(total).toBe(0);
  });
});

describe('remboursements', () => {
  it('reduces what is left, one partial repayment at a time', () => {
    const events: DomainEvent[] = [
      ...base,
      loan(5),
      { type: 'loan.repaid', seq: 6, payload: { v: 1, loanId: 'l5', amount: money(50_00), date: '2026-09-20' } },
      { type: 'loan.repaid', seq: 7, payload: { v: 1, loanId: 'l5', amount: money(30_00), date: '2026-10-05' } },
    ];

    const loans = computeLoans(events);
    expect(loans.get('l5')?.repaidAmount).toBe(80_00);
    expect(remainingOn(loans.get('l5')!)).toBe(120_00);
    expect(computeLoanBalances(loans.values()).get(ALICE)).toBe(120_00);
  });

  it('is settled, and drops out of the balances, once fully repaid', () => {
    const events: DomainEvent[] = [
      ...base,
      loan(5),
      { type: 'loan.repaid', seq: 6, payload: { v: 1, loanId: 'l5', amount: money(200_00), date: '2026-10-05' } },
    ];

    const loans = computeLoans(events);
    expect(isLoanActive(loans.get('l5')!)).toBe(false);
    expect(computeLoanBalances(loans.values()).size).toBe(0);
  });

  /**
   * Cas nommé par la feuille de route. On ne plafonne pas : rendre 210 € pour
   * 200 € est un fait, et le solde doit dire que le prêteur doit maintenant
   * 10 € — pas absorber la différence en silence.
   */
  it('records a repayment larger than the loan, and flips the balance', () => {
    const events: DomainEvent[] = [
      ...base,
      loan(5),
      { type: 'loan.repaid', seq: 6, payload: { v: 1, loanId: 'l5', amount: money(210_00), date: '2026-10-05' } },
    ];

    const loans = computeLoans(events);
    expect(remainingOn(loans.get('l5')!)).toBe(-10_00);

    const balances = computeLoanBalances(loans.values());
    expect(balances.get(ALICE)).toBe(-10_00);
    expect(balances.get(BOB)).toBe(10_00);
    expect((balances.get(ALICE) ?? 0) + (balances.get(BOB) ?? 0)).toBe(0);
  });
});

describe('annulation et sortie de membre', () => {
  it('drops a cancelled loan from the balances but keeps it readable', () => {
    const events: DomainEvent[] = [
      ...base,
      loan(5),
      { type: 'loan.cancelled', seq: 6, payload: { v: 1, loanId: 'l5' } },
    ];

    const loans = computeLoans(events);
    expect(loans.get('l5')?.cancelled).toBe(true);
    expect(loans.get('l5')?.amount).toBe(200_00);
    expect(computeLoanBalances(loans.values()).size).toBe(0);
  });

  /**
   * Cas nommé par la feuille de route. Règle 5 : un prêt survit à tout, et
   * n'est jamais soldé automatiquement — surtout pas par un départ. Quelqu'un
   * qui part en devant 200 € les doit toujours.
   */
  it('survives a member leaving the group, and is never auto-settled', () => {
    const events: DomainEvent[] = [
      ...base,
      loan(5),
      { type: 'member.removed', seq: 6, payload: { v: 1, memberId: BOB, effectiveDate: '2026-09-30' } },
      { type: 'period.closed', seq: 7, payload: { v: 1, periodId: '2026-09' } },
    ];

    const balances = computeLoanBalances(computeLoans(events).values());
    expect(balances.get(ALICE)).toBe(200_00);
    expect(balances.get(BOB)).toBe(-200_00);
  });
});

describe('mergeBalances', () => {
  const events = [...base, loan(5)];

  it('adds loans onto charges only when explicitly asked', () => {
    const charges = computeBalances(events);
    const loans = computeLoanBalances(computeLoans(events).values());

    // Séparés : Bob doit 20 € de charges.
    expect(charges.get(BOB)).toBe(-20_00);

    // Fusionnés : 20 € de charges plus 200 € de dépannage.
    const merged = mergeBalances(charges, loans);
    expect(merged.get(BOB)).toBe(-220_00);
    expect(merged.get(ALICE)).toBe(240_00);
    expect([...merged.values()].reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('leaves the charge map itself untouched', () => {
    const charges = computeBalances(events);
    mergeBalances(charges, computeLoanBalances(computeLoans(events).values()));
    expect(charges.get(BOB)).toBe(-20_00);
  });
});

describe('overdueLoans', () => {
  it('finds only the unpaid loans whose due date has passed', () => {
    const events: DomainEvent[] = [
      ...base,
      loan(5, { loanId: 'enretard', dueDate: '2026-09-30' }),
      loan(6, { loanId: 'atemps', dueDate: '2026-12-31' }),
      loan(7, { loanId: 'sansecheance' }),
    ];

    const overdue = overdueLoans(computeLoans(events).values(), '2026-10-15');
    expect(overdue.map((l) => l.loanId)).toEqual(['enretard']);
  });

  it('stops nagging once the loan is repaid', () => {
    const events: DomainEvent[] = [
      ...base,
      loan(5, { dueDate: '2026-09-30' }),
      { type: 'loan.repaid', seq: 6, payload: { v: 1, loanId: 'l5', amount: money(200_00), date: '2026-10-01' } },
    ];
    expect(overdueLoans(computeLoans(events).values(), '2026-10-15')).toEqual([]);
  });
});

describe('gateLoans', () => {
  const free = { status: 'none', currentPeriodEnd: null } as const;
  const paid = { status: 'active', currentPeriodEnd: '2099-01-01T00:00:00.000Z' } as const;
  const now = new Date('2026-09-15T00:00:00.000Z');

  it('lets a free group track up to three loans at once', () => {
    expect(gateLoans(free, 0, now).locked).toBe(false);
    expect(gateLoans(free, 2, now).locked).toBe(false);
  });

  it('locks the fourth for a free group', () => {
    const lock = gateLoans(free, 3, now);
    expect(lock.locked).toBe(true);
    expect(lock.reason).toContain('3 prêts');
  });

  it('never locks a subscribed group', () => {
    expect(gateLoans(paid, 50, now).locked).toBe(false);
  });
});
