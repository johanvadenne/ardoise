import { describe, expect, it } from 'vitest';
import {
  computeBalances,
  computeMonthlyRecap,
  computeProjections,
  membersInactiveSince,
  money,
  wantsNotification,
} from '../src/index.js';
import type { DomainEvent } from '../src/index.js';

function expense(
  seq: number,
  expenseId: string,
  label: string,
  date: string,
  payerId: string,
  amount: number,
  shares: [string, number][],
): DomainEvent {
  return {
    type: 'expense.created',
    seq,
    payload: {
      v: 1,
      expenseId,
      label,
      date,
      payerId,
      amount: money(amount),
      shares: new Map(shares.map(([id, value]) => [id, money(value)])),
    },
  };
}

const events: DomainEvent[] = [
  { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'alice', name: 'Alice' } },
  { type: 'member.added', seq: 2, payload: { v: 1, memberId: 'bob', name: 'Bob' } },
  { type: 'member.added', seq: 3, payload: { v: 1, memberId: 'chloe', name: 'Chloé' } },
  expense(4, 'e1', 'Courses', '2026-09-03', 'alice', 60_00, [
    ['alice', 20_00],
    ['bob', 20_00],
    ['chloe', 20_00],
  ]),
  expense(5, 'e2', 'Cinéma', '2026-09-20', 'bob', 30_00, [
    ['bob', 15_00],
    ['chloe', 15_00],
  ]),
  // Un autre mois : ne doit jamais apparaître dans le récapitulatif de septembre.
  expense(6, 'e3', 'Loyer', '2026-08-01', 'alice', 900_00, [
    ['alice', 300_00],
    ['bob', 300_00],
    ['chloe', 300_00],
  ]),
];

const projections = computeProjections(events);
const balances = computeBalances(events);

describe('computeMonthlyRecap', () => {
  it('reports what the member advanced, owes, and the group total', () => {
    const recap = computeMonthlyRecap(projections, balances, 'alice', '2026-09');

    expect(recap?.memberName).toBe('Alice');
    expect(recap?.paid).toBe(60_00);
    expect(recap?.owed).toBe(20_00);
    // Le total du groupe couvre tout le mois, pas seulement ce qui la concerne.
    expect(recap?.groupTotal).toBe(90_00);
  });

  it('leaves out other months entirely', () => {
    const recap = computeMonthlyRecap(projections, balances, 'alice', '2026-09');
    expect(recap?.lines.map((l) => l.label)).toEqual(['Courses']);
  });

  /**
   * Alice n'a pas participé au cinéma et ne l'a pas payé : cette ligne n'a rien
   * à faire dans *son* récapitulatif. Le total du groupe, lui, la compte.
   */
  it('omits an expense the member has nothing to do with', () => {
    const recap = computeMonthlyRecap(projections, balances, 'alice', '2026-09');
    expect(recap?.lines).toHaveLength(1);
    expect(recap?.groupTotal).toBe(90_00);
  });

  it('marks which lines the member paid themselves', () => {
    const bob = computeMonthlyRecap(projections, balances, 'bob', '2026-09');
    expect(bob?.lines).toEqual([
      { label: 'Courses', date: '2026-09-03', amount: 60_00, share: 20_00, paidByMe: false },
      { label: 'Cinéma', date: '2026-09-20', amount: 30_00, share: 15_00, paidByMe: true },
    ]);
  });

  it('returns null for someone who is not in the group', () => {
    expect(computeMonthlyRecap(projections, balances, 'nobody', '2026-09')).toBeNull();
  });
});

describe('wantsNotification', () => {
  it('lets everything through at level "all"', () => {
    expect(wantsNotification({ notificationLevel: 'all' }, 'recap')).toBe(true);
    expect(wantsNotification({ notificationLevel: 'all' }, 'nudge')).toBe(true);
  });

  it('lets only the monthly recap through at level "closures"', () => {
    expect(wantsNotification({ notificationLevel: 'closures' }, 'recap')).toBe(true);
    expect(wantsNotification({ notificationLevel: 'closures' }, 'nudge')).toBe(false);
  });

  /** « Rien » veut dire rien : aucune exception, pas même « juste cette fois ». */
  it('lets nothing through at level "none"', () => {
    expect(wantsNotification({ notificationLevel: 'none' }, 'recap')).toBe(false);
    expect(wantsNotification({ notificationLevel: 'none' }, 'nudge')).toBe(false);
  });
});

describe('membersInactiveSince', () => {
  it('finds who has entered nothing in the window', () => {
    // Au 2026-09-25, la fenêtre de 14 jours remonte au 11 : seul Bob a saisi.
    const inactive = membersInactiveSince(projections, '2026-09-25', 14);
    expect(inactive.map((m) => m.memberId).sort()).toEqual(['alice', 'chloe']);
  });

  it('counts someone who entered inside the window as active', () => {
    const inactive = membersInactiveSince(projections, '2026-09-10', 14);
    expect(inactive.map((m) => m.memberId)).toEqual(['chloe']);
  });

  /** Relancer dans un groupe vide reprocherait à un seul ce que personne n'a fait. */
  it('never nudges anyone in a group with no expenses at all', () => {
    const empty = computeProjections(events.slice(0, 3));
    expect(membersInactiveSince(empty, '2026-09-25', 14)).toEqual([]);
  });

  it('respects a member who asked for nothing', () => {
    const optedOut = computeProjections([
      ...events,
      {
        type: 'member.notification_prefs_updated',
        seq: 7,
        payload: { v: 1, memberId: 'chloe', level: 'none' },
      },
    ]);
    const inactive = membersInactiveSince(optedOut, '2026-09-25', 14);
    expect(inactive.map((m) => m.memberId)).toEqual(['alice']);
  });

  it('never nudges a member who has left', () => {
    const left = computeProjections([
      ...events,
      { type: 'member.removed', seq: 7, payload: { v: 1, memberId: 'chloe' } },
    ]);
    const inactive = membersInactiveSince(left, '2026-09-25', 14);
    expect(inactive.map((m) => m.memberId)).toEqual(['alice']);
  });
});
