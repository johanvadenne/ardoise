import { describe, expect, it } from 'vitest';
import { computeBalances, computeProjections, money } from '../src/index.js';
import type { DomainEvent } from '../src/index.js';

const events: DomainEvent[] = [
  { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'alice', name: 'Alice' } },
  { type: 'member.added', seq: 2, payload: { v: 1, memberId: 'bob', name: 'Bob' } },
  {
    type: 'expense.created',
    seq: 3,
    payload: {
      v: 1,
      expenseId: 'e1',
      label: 'Courses',
      date: '2026-09-01',
      payerId: 'alice',
      amount: money(100_00),
      shares: new Map([
        ['alice', money(50_00)],
        ['bob', money(50_00)],
      ]),
    },
  },
  {
    type: 'deposit.paid',
    seq: 4,
    payload: { v: 1, depositId: 'd1', memberId: 'bob', amount: money(800_00), date: '2026-09-01' },
  },
];

describe('dépôt de garantie', () => {
  it('records the deposit in its own register', () => {
    const { deposits } = computeProjections(events);
    expect(deposits.get('d1')).toEqual({
      depositId: 'd1',
      memberId: 'bob',
      amount: 800_00,
      date: '2026-09-01',
      refundedAmount: null,
      refundedOn: null,
      refundReason: null,
    });
  });

  /**
   * La règle explicite du lot B : « le dépôt n'entre jamais dans le calcul des
   * soldes courants ». 800 € versés en caution ne doivent pas faire croire à
   * Bob que le groupe lui doit 800 €.
   */
  it('never touches the running balances', () => {
    const withoutDeposit = computeBalances(events.slice(0, 3));
    const withDeposit = computeBalances(events);

    expect(withDeposit).toEqual(withoutDeposit);
    expect(withDeposit.get('bob')).toBe(-50_00);
    expect(withDeposit.get('alice')).toBe(50_00);
  });

  it('keeps the sum of balances at zero, deposit or not', () => {
    const total = [...computeBalances(events).values()].reduce((a, b) => a + b, 0);
    expect(total).toBe(0);
  });

  it('records a partial refund with its reason', () => {
    const refunded = computeProjections([
      ...events,
      {
        type: 'deposit.refunded',
        seq: 5,
        payload: {
          v: 1,
          depositId: 'd1',
          amount: money(650_00),
          date: '2027-06-30',
          reason: 'Retenue pour le mur du salon',
        },
      },
    ]);

    expect(refunded.deposits.get('d1')).toMatchObject({
      amount: 800_00,
      refundedAmount: 650_00,
      refundedOn: '2027-06-30',
      refundReason: 'Retenue pour le mur du salon',
    });
  });

  it('accepts a refund of nothing at all, which is still a decision', () => {
    const refunded = computeProjections([
      ...events,
      {
        type: 'deposit.refunded',
        seq: 5,
        payload: { v: 1, depositId: 'd1', amount: money(0), date: '2027-06-30' },
      },
    ]);

    expect(refunded.deposits.get('d1')?.refundedAmount).toBe(0);
    expect(refunded.deposits.get('d1')?.refundReason).toBeNull();
  });

  it('ignores a refund for a deposit that does not exist', () => {
    const refunded = computeProjections([
      ...events,
      {
        type: 'deposit.refunded',
        seq: 5,
        payload: { v: 1, depositId: 'nope', amount: money(100), date: '2027-06-30' },
      },
    ]);

    expect(refunded.deposits.size).toBe(1);
  });
});
