import { describe, expect, it } from 'vitest';
import { computeDueRecurringGenerations } from '../src/recurring.js';
import { money } from '../src/money.js';
import type { MemberProjection, RecurringExpenseProjection } from '../src/projections.js';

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

describe('computeDueRecurringGenerations — prorata des jours de présence', () => {
  function member(memberId: string, dates: { from?: string; to?: string } = {}): MemberProjection {
    const from = dates.from ?? null;
    const to = dates.to ?? null;
    return {
      memberId,
      name: memberId,
      removed: to !== null,
      notificationLevel: 'all',
      weights: [],
      periods: [{ from, to }],
      joinedOn: from,
      leftOn: to,
    };
  }

  const everyone = [member('alice'), member('bob')];

  it('leaves the split untouched when everyone was there all month', () => {
    const due = computeDueRecurringGenerations([template({ dayOfMonth: 1 })], 1, {
      members: everyone,
      month: '2026-09',
    });
    expect(due[0]?.shares).toEqual(new Map([['alice', 40000], ['bob', 40000]]));
  });

  /** Bob arrive le 16 d'un mois de 30 jours : le loyer reste dû en entier. */
  it('shifts the rent onto whoever was actually there', () => {
    const due = computeDueRecurringGenerations([template({ dayOfMonth: 1 })], 1, {
      members: [member('alice'), member('bob', { from: '2026-09-16' })],
      month: '2026-09',
    });

    expect(due[0]?.shares).toEqual(new Map([['alice', 53334], ['bob', 26666]]));
    const total = [...(due[0]?.shares.values() ?? [])].reduce((a, b) => a + b, 0);
    expect(total).toBe(80000);
  });

  /** « Aucune boîte noire » : le détail accompagne la génération. */
  it('carries the day counts alongside the generated split', () => {
    const due = computeDueRecurringGenerations([template({ dayOfMonth: 1 })], 1, {
      members: [member('alice'), member('bob', { from: '2026-09-16' })],
      month: '2026-09',
    });

    expect(due[0]?.proration).toEqual([
      { memberId: 'alice', fullMonthShare: 40000, daysPresent: 30, daysInMonth: 30, share: 53334 },
      { memberId: 'bob', fullMonthShare: 40000, daysPresent: 15, daysInMonth: 30, share: 26666 },
    ]);
  });

  it('skips a template for a month where nobody was present', () => {
    const due = computeDueRecurringGenerations([template({ dayOfMonth: 1 })], 1, {
      members: [member('alice', { to: '2026-08-31' }), member('bob', { to: '2026-08-15' })],
      month: '2026-09',
    });
    expect(due).toHaveLength(0);
  });

  it('behaves exactly as before when no presence context is supplied', () => {
    const withContext = computeDueRecurringGenerations([template({ dayOfMonth: 1 })], 1);
    expect(withContext[0]?.shares).toEqual(new Map([['alice', 40000], ['bob', 40000]]));
    expect(withContext[0]?.proration).toBeUndefined();
  });
});
