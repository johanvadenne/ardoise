import { describe, expect, it } from 'vitest';
import { computeDueRecurringGenerations } from '../src/recurring.js';
import { money } from '../src/money.js';
import type { RecurringExpenseProjection } from '../src/projections.js';

function template(overrides: Partial<RecurringExpenseProjection> = {}): RecurringExpenseProjection {
  return {
    recurringId: 'r1',
    label: 'Loyer',
    payerId: 'alice',
    amount: money(80000),
    dayOfMonth: 1,
    split: { mode: 'equal', memberIds: ['alice', 'bob'] },
    suspended: false,
    ...overrides,
  };
}

describe('computeDueRecurringGenerations', () => {
  it('generates for a template whose day matches today', () => {
    const due = computeDueRecurringGenerations([template({ dayOfMonth: 5 })], 5);
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ recurringId: 'r1', label: 'Loyer', payerId: 'alice', amount: 80000 });
    expect(due[0]?.shares).toEqual(new Map([['alice', 40000], ['bob', 40000]]));
  });

  it('skips a template whose day does not match today', () => {
    const due = computeDueRecurringGenerations([template({ dayOfMonth: 5 })], 6);
    expect(due).toEqual([]);
  });

  it('skips a suspended template even on its due day', () => {
    const due = computeDueRecurringGenerations([template({ dayOfMonth: 5, suspended: true })], 5);
    expect(due).toEqual([]);
  });

  it('skips a variable-amount template — needs manual confirmation, not auto-generation', () => {
    const due = computeDueRecurringGenerations([template({ dayOfMonth: 5, amount: null })], 5);
    expect(due).toEqual([]);
  });

  it('handles several templates independently', () => {
    const due = computeDueRecurringGenerations(
      [
        template({ recurringId: 'r1', dayOfMonth: 5 }),
        template({ recurringId: 'r2', dayOfMonth: 5, suspended: true }),
        template({ recurringId: 'r3', dayOfMonth: 6 }),
      ],
      5,
    );
    expect(due.map((d) => d.recurringId)).toEqual(['r1']);
  });
});
