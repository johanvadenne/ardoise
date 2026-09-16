import { describe, expect, it } from 'vitest';
import {
  computeProjections,
  daysPresentInMonth,
  isMemberPresentOn,
  membersPresentOn,
} from '../src/index.js';
import type { DomainEvent, MemberProjection } from '../src/index.js';

function member(overrides: Partial<MemberProjection> = {}): MemberProjection {
  const joinedOn = overrides.joinedOn ?? null;
  const leftOn = overrides.leftOn ?? null;
  return {
    memberId: 'm1',
    name: 'Alice',
    removed: false,
    notificationLevel: 'all',
    weights: [],
    ...overrides,
    periods: overrides.periods ?? [{ from: joinedOn, to: leftOn }],
    joinedOn,
    leftOn,
  };
}

describe('isMemberPresentOn', () => {
  /**
   * Le cas de tous les groupes existants : aucun événement ne porte de date,
   * donc personne ne doit jamais être exclu. C'est ce test qui garantit que le
   * champ ajouté ne change le comportement de rien tant que le lot B n'ouvre
   * pas la saisie des dates.
   */
  it('treats a member with no dates as always present', () => {
    expect(isMemberPresentOn(member(), '2020-01-01')).toBe(true);
    expect(isMemberPresentOn(member(), '2099-12-31')).toBe(true);
  });

  it('excludes a member before their join date', () => {
    const alice = member({ joinedOn: '2026-09-10' });
    expect(isMemberPresentOn(alice, '2026-09-09')).toBe(false);
    expect(isMemberPresentOn(alice, '2026-09-11')).toBe(true);
  });

  it('excludes a member after their leave date', () => {
    const alice = member({ leftOn: '2026-09-20' });
    expect(isMemberPresentOn(alice, '2026-09-21')).toBe(false);
    expect(isMemberPresentOn(alice, '2026-09-19')).toBe(true);
  });

  /**
   * Bornes incluses : arriver le 3 donne droit aux dépenses du 3, partir le 28
   * donne droit à celles du 28. L'inverse laisserait une journée orpheline à
   * chaque bout, que personne ne penserait à répartir.
   */
  it('counts the join day and the leave day as present', () => {
    const alice = member({ joinedOn: '2026-09-03', leftOn: '2026-09-28' });
    expect(isMemberPresentOn(alice, '2026-09-03')).toBe(true);
    expect(isMemberPresentOn(alice, '2026-09-28')).toBe(true);
  });

  it('handles someone who joined and left inside the same month', () => {
    const alice = member({ joinedOn: '2026-09-05', leftOn: '2026-09-12' });
    expect(isMemberPresentOn(alice, '2026-09-04')).toBe(false);
    expect(isMemberPresentOn(alice, '2026-09-08')).toBe(true);
    expect(isMemberPresentOn(alice, '2026-09-13')).toBe(false);
  });

  it('compares dates across a year boundary without any Date parsing', () => {
    const alice = member({ joinedOn: '2026-12-28' });
    expect(isMemberPresentOn(alice, '2026-12-27')).toBe(false);
    expect(isMemberPresentOn(alice, '2027-01-02')).toBe(true);
  });
});

describe('membersPresentOn', () => {
  it('keeps only the members eligible for an expense on that date', () => {
    const people = [
      member({ memberId: 'a', name: 'Alice' }),
      member({ memberId: 'b', name: 'Bob', joinedOn: '2026-09-15' }),
      member({ memberId: 'c', name: 'Chloé', leftOn: '2026-09-10', removed: true }),
    ];

    expect(membersPresentOn(people, '2026-09-12').map((m) => m.memberId)).toEqual(['a']);
    expect(membersPresentOn(people, '2026-09-20').map((m) => m.memberId)).toEqual(['a', 'b']);
    expect(membersPresentOn(people, '2026-09-05').map((m) => m.memberId)).toEqual(['a', 'c']);
  });
});

describe('member presence through the journal', () => {
  it('carries effectiveDate from the events into the projection', () => {
    const events: DomainEvent[] = [
      {
        type: 'member.added',
        seq: 1,
        payload: { v: 1, memberId: 'm1', name: 'Alice', effectiveDate: '2026-09-01' },
      },
      {
        type: 'member.removed',
        seq: 2,
        payload: { v: 1, memberId: 'm1', effectiveDate: '2026-09-30' },
      },
    ];

    const { members } = computeProjections(events);
    expect(members.get('m1')).toEqual({
      memberId: 'm1',
      name: 'Alice',
      removed: true,
      notificationLevel: 'all',
      weights: [],
      periods: [{ from: '2026-09-01', to: '2026-09-30' }],
      joinedOn: '2026-09-01',
      leftOn: '2026-09-30',
    });
  });

  it('leaves both dates null for events written before the field existed', () => {
    const events: DomainEvent[] = [
      { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'm1', name: 'Alice' } },
      { type: 'member.removed', seq: 2, payload: { v: 1, memberId: 'm1' } },
    ];

    const { members } = computeProjections(events);
    expect(members.get('m1')?.joinedOn).toBeNull();
    expect(members.get('m1')?.leftOn).toBeNull();
    expect(isMemberPresentOn(members.get('m1')!, '2026-09-12')).toBe(true);
  });
});

describe('séjours multiples (member.left / member.rejoined)', () => {
  /**
   * Le cas qui justifie une liste de séjours plutôt qu'un simple couple de
   * dates : parti en juin, revenu en septembre. Les dépenses de juillet ne le
   * concernent pas — avec un seul couple entrée/sortie, la réintégration
   * aurait recouvert l'absence et il aurait repayé un mois où il n'était pas là.
   */
  const events: DomainEvent[] = [
    {
      type: 'member.added',
      seq: 1,
      payload: { v: 1, memberId: 'm1', name: 'Alice', effectiveDate: '2026-01-10' },
    },
    { type: 'member.left', seq: 2, payload: { v: 1, memberId: 'm1', effectiveDate: '2026-06-30' } },
    {
      type: 'member.rejoined',
      seq: 3,
      payload: { v: 1, memberId: 'm1', effectiveDate: '2026-09-01' },
    },
  ];

  it('records one period per stay', () => {
    const { members } = computeProjections(events);
    expect(members.get('m1')?.periods).toEqual([
      { from: '2026-01-10', to: '2026-06-30' },
      { from: '2026-09-01', to: null },
    ]);
  });

  it('is absent during the gap, present on either side', () => {
    const alice = computeProjections(events).members.get('m1')!;
    expect(isMemberPresentOn(alice, '2026-03-15')).toBe(true);
    expect(isMemberPresentOn(alice, '2026-06-30')).toBe(true);
    expect(isMemberPresentOn(alice, '2026-07-15')).toBe(false);
    expect(isMemberPresentOn(alice, '2026-08-31')).toBe(false);
    expect(isMemberPresentOn(alice, '2026-09-01')).toBe(true);
    expect(isMemberPresentOn(alice, '2027-01-01')).toBe(true);
  });

  it('counts zero days in the gap month and a full month after returning', () => {
    const alice = computeProjections(events).members.get('m1')!;
    expect(daysPresentInMonth(alice, '2026-07')).toBe(0);
    expect(daysPresentInMonth(alice, '2026-09')).toBe(30);
    // Parti le 30 juin : juin entier, puisque la sortie est incluse.
    expect(daysPresentInMonth(alice, '2026-06')).toBe(30);
  });

  it('un-removes the member on rejoining, without creating a duplicate', () => {
    const { members } = computeProjections(events);
    expect(members.size).toBe(1);
    expect(members.get('m1')?.removed).toBe(false);
    expect(members.get('m1')?.joinedOn).toBe('2026-01-10');
    expect(members.get('m1')?.leftOn).toBeNull();
  });

  it('corrects the current stay start with member.joined, without adding a stay', () => {
    const corrected = computeProjections([
      events[0]!,
      { type: 'member.joined', seq: 2, payload: { v: 1, memberId: 'm1', effectiveDate: '2026-01-01' } },
    ]);
    expect(corrected.members.get('m1')?.periods).toEqual([{ from: '2026-01-01', to: null }]);
  });
});
