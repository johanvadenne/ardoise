import { describe, expect, it } from 'vitest';
import { simplifyDebts } from '../src/settlement.js';
import { money, sum, ZERO } from '../src/money.js';
import type { MemberId } from '../src/split.js';

function balancesOf(entries: [MemberId, number][]) {
  return new Map(entries.map(([id, v]) => [id, money(v)]));
}

describe('simplifyDebts', () => {
  it('produces no transfers when everyone is settled', () => {
    const transfers = simplifyDebts(balancesOf([['a', 0], ['b', 0]]));
    expect(transfers).toEqual([]);
  });

  it('produces a single transfer for a two-person debt', () => {
    const transfers = simplifyDebts(balancesOf([['a', 1000], ['b', -1000]]));
    expect(transfers).toEqual([{ from: 'b', to: 'a', amount: 1000 }]);
  });

  it('matches the largest debtor to the largest creditor first', () => {
    const balances = balancesOf([
      ['alice', 3000],
      ['bob', -2000],
      ['carol', -1000],
    ]);
    const transfers = simplifyDebts(balances);
    expect(transfers).toEqual([
      { from: 'bob', to: 'alice', amount: 2000 },
      { from: 'carol', to: 'alice', amount: 1000 },
    ]);
  });

  it('minimizes the number of transfers for a three-way cycle-like case', () => {
    // a is owed 30, b is owed 10, c owes 40 total -> 2 transfers, not 3.
    const balances = balancesOf([
      ['a', 3000],
      ['b', 1000],
      ['c', -4000],
    ]);
    const transfers = simplifyDebts(balances);
    expect(transfers).toHaveLength(2);
    expect(sum(transfers.map((t) => t.amount))).toBe(4000);
  });

  it('never produces a transfer of zero', () => {
    const balances = balancesOf([
      ['a', 1000],
      ['b', -1000],
      ['c', 0],
    ]);
    const transfers = simplifyDebts(balances);
    expect(transfers.every((t) => t.amount !== 0)).toBe(true);
  });

  it('leaves every balance settled after applying all transfers', () => {
    const balances = balancesOf([
      ['a', 1667],
      ['b', -834],
      ['c', -833],
    ]);
    const transfers = simplifyDebts(balances);
    const net = new Map(balances);
    for (const { from, to, amount } of transfers) {
      net.set(from, money((net.get(from) ?? ZERO) + amount));
      net.set(to, money((net.get(to) ?? ZERO) - amount));
    }
    for (const value of net.values()) {
      expect(value).toBe(0);
    }
  });

  it('is deterministic for equal amounts, breaking ties by ascending member id', () => {
    const balances = balancesOf([
      ['zed', 1000],
      ['amy', -500],
      ['bob', -500],
    ]);
    const transfers = simplifyDebts(balances);
    expect(transfers).toEqual([
      { from: 'amy', to: 'zed', amount: 500 },
      { from: 'bob', to: 'zed', amount: 500 },
    ]);
  });
});
