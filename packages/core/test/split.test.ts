import { describe, expect, it } from 'vitest';
import { computeSplit } from '../src/split.js';
import { money, sum } from '../src/money.js';

function sharesOf(result: Map<string, ReturnType<typeof money>>, order: string[]) {
  return order.map((id) => result.get(id));
}

describe('computeSplit — equal', () => {
  it('splits evenly, remainder to lowest member id', () => {
    const result = computeSplit(money(10000), {
      mode: 'equal',
      memberIds: ['m1', 'm2', 'm3'],
    });
    expect(sharesOf(result, ['m1', 'm2', 'm3'])).toEqual([3334, 3333, 3333]);
  });

  it('splits without remainder', () => {
    const result = computeSplit(money(9999), {
      mode: 'equal',
      memberIds: ['m1', 'm2', 'm3'],
    });
    expect(sharesOf(result, ['m1', 'm2', 'm3'])).toEqual([3333, 3333, 3333]);
  });

  it('assigns remainder cents in ascending member id order, one each', () => {
    // 10 cents across 3 members: 3/3/3 base, 1 cent left over -> lowest id gets it.
    const result = computeSplit(money(10), {
      mode: 'equal',
      memberIds: ['b', 'a', 'c'],
    });
    expect(result.get('a')).toBe(4);
    expect(result.get('b')).toBe(3);
    expect(result.get('c')).toBe(3);
  });

  it('handles a single member taking the whole amount', () => {
    const result = computeSplit(money(500), { mode: 'equal', memberIds: ['m1'] });
    expect(result.get('m1')).toBe(500);
  });

  it('handles a zero amount', () => {
    const result = computeSplit(money(0), { mode: 'equal', memberIds: ['m1', 'm2'] });
    expect(result.get('m1')).toBe(0);
    expect(result.get('m2')).toBe(0);
  });

  it('rejects an empty member list', () => {
    expect(() => computeSplit(money(100), { mode: 'equal', memberIds: [] })).toThrow();
  });
});

describe('computeSplit — weighted', () => {
  it('splits proportionally to integer weights', () => {
    const result = computeSplit(money(10000), {
      mode: 'weighted',
      weights: new Map([
        ['m1', 2],
        ['m2', 1],
        ['m3', 1],
      ]),
    });
    expect(sharesOf(result, ['m1', 'm2', 'm3'])).toEqual([5000, 2500, 2500]);
  });

  it('supports half-shares', () => {
    const result = computeSplit(money(9000), {
      mode: 'weighted',
      weights: new Map([
        ['m1', 1.5],
        ['m2', 1.5],
        ['m3', 1],
      ]),
    });
    // total weight 4, unit = 2250
    expect(sharesOf(result, ['m1', 'm2', 'm3'])).toEqual([2250 * 1.5, 2250 * 1.5, 2250]);
  });

  it('rejects a weight that is not a multiple of 0.5', () => {
    expect(() =>
      computeSplit(money(100), { mode: 'weighted', weights: new Map([['m1', 0.3]]) }),
    ).toThrow();
  });

  it('rejects a non-positive weight', () => {
    expect(() =>
      computeSplit(money(100), {
        mode: 'weighted',
        weights: new Map([
          ['m1', 0],
          ['m2', 1],
        ]),
      }),
    ).toThrow();
  });
});

describe('computeSplit — percentage', () => {
  it('splits exactly when percentages divide evenly', () => {
    const result = computeSplit(money(10000), {
      mode: 'percentage',
      percentages: new Map([
        ['m1', 40],
        ['m2', 40],
        ['m3', 20],
      ]),
    });
    expect(sharesOf(result, ['m1', 'm2', 'm3'])).toEqual([4000, 4000, 2000]);
  });

  it('rejects percentages that do not sum to 100', () => {
    expect(() =>
      computeSplit(money(100), {
        mode: 'percentage',
        percentages: new Map([
          ['m1', 40],
          ['m2', 40],
        ]),
      }),
    ).toThrow();
  });
});

describe('computeSplit — fixed', () => {
  it('uses the given amounts as-is', () => {
    const result = computeSplit(money(10000), {
      mode: 'fixed',
      amounts: new Map([
        ['m1', money(6000)],
        ['m2', money(2500)],
        ['m3', money(1500)],
      ]),
    });
    expect(sharesOf(result, ['m1', 'm2', 'm3'])).toEqual([6000, 2500, 1500]);
  });

  it('rejects amounts that do not sum to the total', () => {
    expect(() =>
      computeSplit(money(10000), {
        mode: 'fixed',
        amounts: new Map([
          ['m1', money(6000)],
          ['m2', money(2500)],
        ]),
      }),
    ).toThrow();
  });
});

describe('computeSplit — invariant', () => {
  it('always distributes exactly the total amount, for any mode', () => {
    const total = money(10007);
    const equal = computeSplit(total, {
      mode: 'equal',
      memberIds: ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
    });
    expect(sum([...equal.values()])).toBe(total);

    const weighted = computeSplit(total, {
      mode: 'weighted',
      weights: new Map([
        ['a', 3],
        ['b', 1],
        ['c', 2.5],
      ]),
    });
    expect(sum([...weighted.values()])).toBe(total);

    const percentage = computeSplit(total, {
      mode: 'percentage',
      percentages: new Map([
        ['a', 33],
        ['b', 33],
        ['c', 34],
      ]),
    });
    expect(sum([...percentage.values()])).toBe(total);
  });
});
