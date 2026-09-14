import { describe, expect, it } from 'vitest';
import { computeBalances } from '../src/balances.js';
import { money, sum } from '../src/money.js';
import type { DomainEvent } from '../src/events.js';

function expenseCreated(
  seq: number,
  expenseId: string,
  payerId: string,
  amount: number,
  shares: Record<string, number>,
): DomainEvent {
  return {
    type: 'expense.created',
    seq,
    payload: {
      v: 1,
      expenseId,
      label: 'Test expense',
      date: '2026-01-01',
      payerId,
      amount: money(amount),
      shares: new Map(Object.entries(shares).map(([id, v]) => [id, money(v)])),
    },
  };
}

describe('computeBalances', () => {
  it('is zero-sum for a single expense shared equally', () => {
    const events = [expenseCreated(1, 'e1', 'alice', 3000, { alice: 1000, bob: 1000, carol: 1000 })];
    const balances = computeBalances(events);
    expect(balances.get('alice')).toBe(2000);
    expect(balances.get('bob')).toBe(-1000);
    expect(balances.get('carol')).toBe(-1000);
    expect(sum([...balances.values()])).toBe(0);
  });

  it('nets to zero when the payer is also a beneficiary', () => {
    const events = [expenseCreated(1, 'e1', 'alice', 3000, { alice: 1000, bob: 2000 })];
    const balances = computeBalances(events);
    expect(balances.get('alice')).toBe(2000);
    expect(balances.get('bob')).toBe(-2000);
    expect(sum([...balances.values()])).toBe(0);
  });

  it('applies an update by replacing the original shares entirely', () => {
    const events: DomainEvent[] = [
      expenseCreated(1, 'e1', 'alice', 3000, { alice: 1000, bob: 2000 }),
      {
        type: 'expense.updated',
        seq: 2,
        payload: {
          v: 1,
          expenseId: 'e1',
          label: 'Test expense',
          date: '2026-01-01',
          payerId: 'alice',
          amount: money(4000),
          shares: new Map([
            ['alice', money(2000)],
            ['bob', money(2000)],
          ]),
        },
      },
    ];
    const balances = computeBalances(events);
    expect(balances.get('alice')).toBe(2000);
    expect(balances.get('bob')).toBe(-2000);
  });

  it('removes an expense entirely once deleted', () => {
    const events: DomainEvent[] = [
      expenseCreated(1, 'e1', 'alice', 3000, { alice: 1000, bob: 2000 }),
      { type: 'expense.deleted', seq: 2, payload: { v: 1, expenseId: 'e1' } },
    ];
    const balances = computeBalances(events);
    expect(balances.get('alice') ?? 0).toBe(0);
    expect(balances.get('bob') ?? 0).toBe(0);
  });

  it('ignores an update that arrives after a delete', () => {
    const events: DomainEvent[] = [
      expenseCreated(1, 'e1', 'alice', 3000, { alice: 1000, bob: 2000 }),
      { type: 'expense.deleted', seq: 2, payload: { v: 1, expenseId: 'e1' } },
      {
        type: 'expense.updated',
        seq: 3,
        payload: {
          v: 1,
          expenseId: 'e1',
          label: 'Test expense',
          date: '2026-01-01',
          payerId: 'alice',
          amount: money(4000),
          shares: new Map([['bob', money(4000)]]),
        },
      },
    ];
    const balances = computeBalances(events);
    expect(balances.get('alice') ?? 0).toBe(0);
    expect(balances.get('bob') ?? 0).toBe(0);
  });

  it('is order independent: replays out-of-order events by seq', () => {
    const events: DomainEvent[] = [
      { type: 'expense.deleted', seq: 2, payload: { v: 1, expenseId: 'e1' } },
      expenseCreated(1, 'e1', 'alice', 3000, { alice: 1000, bob: 2000 }),
    ];
    const balances = computeBalances(events);
    expect(balances.get('alice') ?? 0).toBe(0);
    expect(balances.get('bob') ?? 0).toBe(0);
  });

  it('applies a settlement to reduce both sides toward zero', () => {
    const events: DomainEvent[] = [
      expenseCreated(1, 'e1', 'alice', 2000, { alice: 0, bob: 2000 } as Record<string, number>),
      {
        type: 'settlement.created',
        seq: 2,
        payload: { v: 1, settlementId: 's1', fromMemberId: 'bob', toMemberId: 'alice', amount: money(2000) },
      },
    ];
    const balances = computeBalances(events);
    expect(balances.get('alice')).toBe(0);
    expect(balances.get('bob')).toBe(0);
  });

  it('reverses a settlement once deleted', () => {
    const events: DomainEvent[] = [
      expenseCreated(1, 'e1', 'alice', 2000, { bob: 2000 }),
      {
        type: 'settlement.created',
        seq: 2,
        payload: { v: 1, settlementId: 's1', fromMemberId: 'bob', toMemberId: 'alice', amount: money(2000) },
      },
      { type: 'settlement.deleted', seq: 3, payload: { v: 1, settlementId: 's1' } },
    ];
    const balances = computeBalances(events);
    expect(balances.get('alice')).toBe(2000);
    expect(balances.get('bob')).toBe(-2000);
  });

  it('handles a zero-amount expense without error', () => {
    const events = [expenseCreated(1, 'e1', 'alice', 0, { alice: 0, bob: 0 })];
    const balances = computeBalances(events);
    expect(balances.get('alice') ?? 0).toBe(0);
    expect(balances.get('bob') ?? 0).toBe(0);
  });

  it('keeps a removed member balance intact — removal is not a settlement', () => {
    const events: DomainEvent[] = [
      expenseCreated(1, 'e1', 'alice', 2000, { alice: 0, bob: 2000 }),
      { type: 'member.removed', seq: 2, payload: { v: 1, memberId: 'bob' } },
    ];
    const balances = computeBalances(events);
    expect(balances.get('alice')).toBe(2000);
    expect(balances.get('bob')).toBe(-2000);
    expect(sum([...balances.values()])).toBe(0);
  });

  it('invariant: the sum of all balances is always zero across a mixed history', () => {
    const events: DomainEvent[] = [
      expenseCreated(1, 'e1', 'alice', 5000, { alice: 1667, bob: 1667, carol: 1666 }),
      expenseCreated(2, 'e2', 'bob', 3000, { alice: 1000, bob: 1000, carol: 1000 }),
      {
        type: 'settlement.created',
        seq: 3,
        payload: { v: 1, settlementId: 's1', fromMemberId: 'carol', toMemberId: 'alice', amount: money(1500) },
      },
      { type: 'expense.deleted', seq: 4, payload: { v: 1, expenseId: 'e2' } },
    ];
    const balances = computeBalances(events);
    expect(sum([...balances.values()])).toBe(0);
  });
});
