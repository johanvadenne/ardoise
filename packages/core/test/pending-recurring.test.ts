import { describe, expect, it } from 'vitest';
import { computePendingRecurringConfirmations } from '../src/recurring.js';
import { money } from '../src/money.js';
import type { ExpenseProjection, RecurringExpenseProjection } from '../src/projections.js';

function variableTemplate(overrides: Partial<RecurringExpenseProjection> = {}): RecurringExpenseProjection {
  return {
    recurringId: 'r1',
    label: 'Électricité',
    payerId: 'alice',
    amount: null,
    dayOfMonth: 10,
    split: { mode: 'equal', memberIds: ['alice', 'bob'] },
    suspended: false,
    ...overrides,
  };
}

function confirmedExpense(overrides: Partial<ExpenseProjection> = {}): ExpenseProjection {
  return {
    expenseId: 'e1',
    label: 'Électricité',
    date: '2026-09-10',
    payers: new Map([['alice', money(4500)]]),
    amount: money(4500),
    shares: new Map([['alice', money(2250)], ['bob', money(2250)]]),
    recurringId: 'r1',
    ...overrides,
  };
}

describe('computePendingRecurringConfirmations', () => {
  it('flags a variable template whose day has passed with no confirming expense yet', () => {
    const pending = computePendingRecurringConfirmations([variableTemplate()], [], '2026-09-15');
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ recurringId: 'r1', label: 'Électricité' });
  });

  it('does not flag it before its day has arrived this month', () => {
    const pending = computePendingRecurringConfirmations([variableTemplate()], [], '2026-09-05');
    expect(pending).toEqual([]);
  });

  it('stops flagging it once a confirming expense exists for the month', () => {
    const pending = computePendingRecurringConfirmations(
      [variableTemplate()],
      [confirmedExpense()],
      '2026-09-15',
    );
    expect(pending).toEqual([]);
  });

  it('flags it again the following month even if last month was confirmed', () => {
    const pending = computePendingRecurringConfirmations(
      [variableTemplate()],
      [confirmedExpense({ date: '2026-09-10' })],
      '2026-10-15',
    );
    expect(pending).toHaveLength(1);
  });

  it('ignores a fixed-amount template — that one auto-generates instead', () => {
    const pending = computePendingRecurringConfirmations(
      [variableTemplate({ amount: money(80000) })],
      [],
      '2026-09-15',
    );
    expect(pending).toEqual([]);
  });

  it('ignores a suspended template', () => {
    const pending = computePendingRecurringConfirmations(
      [variableTemplate({ suspended: true })],
      [],
      '2026-09-15',
    );
    expect(pending).toEqual([]);
  });

  it('does not confuse a confirmation from a different recurring template', () => {
    const pending = computePendingRecurringConfirmations(
      [variableTemplate({ recurringId: 'r1' })],
      [confirmedExpense({ recurringId: 'r2', date: '2026-09-10' })],
      '2026-09-15',
    );
    expect(pending).toHaveLength(1);
  });
});
