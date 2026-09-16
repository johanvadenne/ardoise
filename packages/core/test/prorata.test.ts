import { describe, expect, it } from 'vitest';
import {
  computeProratedShares,
  computeSplit,
  daysInMonth,
  daysPresentInMonth,
  money,
  proratedSplit,
} from '../src/index.js';
import type { MemberProjection, Money } from '../src/index.js';

/** Un membre d'un seul séjour, décrit par ses dates — le cas courant. */
function member(memberId: string, dates: Partial<MemberProjection> = {}): MemberProjection {
  const joinedOn = dates.joinedOn ?? null;
  const leftOn = dates.leftOn ?? null;
  return {
    memberId,
    name: memberId,
    removed: false,
    notificationLevel: 'all',
    weights: [],
    ...dates,
    periods: dates.periods ?? [{ from: joinedOn, to: leftOn }],
    joinedOn,
    leftOn,
  };
}

function sum(shares: Iterable<Money>): number {
  return [...shares].reduce((acc, v) => acc + v, 0);
}

describe('daysInMonth', () => {
  it('counts ordinary months', () => {
    expect(daysInMonth('2026-01')).toBe(31);
    expect(daysInMonth('2026-04')).toBe(30);
  });

  /** Le mois que la feuille de route nomme explicitement. */
  it('counts February in a common year', () => {
    expect(daysInMonth('2026-02')).toBe(28);
    expect(daysInMonth('2027-02')).toBe(28);
  });

  it('counts February in a leap year', () => {
    expect(daysInMonth('2028-02')).toBe(29);
    expect(daysInMonth('2024-02')).toBe(29);
  });

  /** 2000 est bissextile, 1900 ne l'est pas — la règle séculaire, pas juste « /4 ». */
  it('follows the century rule', () => {
    expect(daysInMonth('2000-02')).toBe(29);
    expect(daysInMonth('1900-02')).toBe(28);
  });
});

describe('daysPresentInMonth', () => {
  it('counts the whole month for someone with no dates at all', () => {
    expect(daysPresentInMonth(member('a'), '2026-09')).toBe(30);
  });

  it('counts the whole month for someone who joined on the 1st', () => {
    expect(daysPresentInMonth(member('a', { joinedOn: '2026-09-01' }), '2026-09')).toBe(30);
  });

  it('counts the whole month for someone who left on the last day', () => {
    expect(daysPresentInMonth(member('a', { leftOn: '2026-01-31' }), '2026-01')).toBe(31);
  });

  it('counts up to and including the day someone leaves', () => {
    // Parti le 15 : les 15 premiers jours, le 15 compris.
    expect(daysPresentInMonth(member('a', { leftOn: '2026-09-15' }), '2026-09')).toBe(15);
  });

  it('counts from and including the day someone joins', () => {
    // Arrivé le 12 sur un mois de 30 jours : du 12 au 30, soit 19 jours.
    expect(daysPresentInMonth(member('a', { joinedOn: '2026-09-12' }), '2026-09')).toBe(19);
  });

  it('handles joining and leaving inside the same month', () => {
    const alice = member('a', { joinedOn: '2026-09-05', leftOn: '2026-09-12' });
    expect(daysPresentInMonth(alice, '2026-09')).toBe(8);
  });

  it('counts zero for a month entirely outside the presence window', () => {
    const alice = member('a', { joinedOn: '2026-10-01' });
    expect(daysPresentInMonth(alice, '2026-09')).toBe(0);

    const bob = member('b', { leftOn: '2026-08-31' });
    expect(daysPresentInMonth(bob, '2026-09')).toBe(0);
  });

  it('prorates February correctly, common and leap year', () => {
    const alice = member('a', { joinedOn: '2026-02-15' });
    expect(daysPresentInMonth(alice, '2026-02')).toBe(14);

    const chloe = member('c', { joinedOn: '2028-02-15' });
    expect(daysPresentInMonth(chloe, '2028-02')).toBe(15);
  });
});

describe('computeProratedShares', () => {
  const everyone = [member('alice'), member('bob')];

  it('leaves a full-month split untouched', () => {
    const full = computeSplit(money(100_00), { mode: 'equal', memberIds: ['alice', 'bob'] });
    const shares = proratedSplit(money(100_00), full, everyone, '2026-09');

    expect(shares.get('alice')).toBe(50_00);
    expect(shares.get('bob')).toBe(50_00);
  });

  /**
   * Le cas d'usage qui justifie tout le lot B : Bob arrive le 16 d'un mois de
   * 30 jours, le loyer reste dû en entier. Alice porte 30 jours, Bob 15 : le
   * total va donc aux deux tiers / un tiers — et le propriétaire est payé.
   */
  it('keeps the full amount due, redistributing it onto who was there', () => {
    const full = computeSplit(money(900_00), { mode: 'equal', memberIds: ['alice', 'bob'] });
    const members = [member('alice'), member('bob', { joinedOn: '2026-09-16' })];
    const shares = proratedSplit(money(900_00), full, members, '2026-09');

    expect(shares.get('alice')).toBe(600_00);
    expect(shares.get('bob')).toBe(300_00);
    expect(sum(shares.values())).toBe(900_00);
  });

  it('honours the template split on top of the prorata', () => {
    // 80/20 à la base, et Bob n'est là que la moitié du mois : sa part tombe,
    // sans que le rapport de base soit perdu.
    const full = computeSplit(money(1000_00), {
      mode: 'percentage',
      percentages: new Map([
        ['alice', 80],
        ['bob', 20],
      ]),
    });
    const members = [member('alice'), member('bob', { leftOn: '2026-09-15' })];
    const shares = proratedSplit(money(1000_00), full, members, '2026-09');

    // Poids : 800×30 = 24000 contre 200×15 = 3000, soit 24000/27000.
    expect(shares.get('alice')).toBe(888_89);
    expect(shares.get('bob')).toBe(111_11);
    expect(sum(shares.values())).toBe(1000_00);
  });

  it('gives nothing to someone absent all month, and still spends the total', () => {
    const full = computeSplit(money(300_00), {
      mode: 'equal',
      memberIds: ['alice', 'bob', 'chloe'],
    });
    const members = [member('alice'), member('bob'), member('chloe', { joinedOn: '2026-10-01' })];
    const shares = proratedSplit(money(300_00), full, members, '2026-09');

    expect(shares.get('chloe')).toBe(0);
    expect(shares.get('alice')).toBe(150_00);
    expect(shares.get('bob')).toBe(150_00);
    expect(sum(shares.values())).toBe(300_00);
  });

  /**
   * L'invariant qui tient toute l'application : la somme des parts vaut le
   * total, au centime, quel que soit le découpage.
   */
  it('never loses or invents a cent, across many awkward splits', () => {
    for (let joinDay = 1; joinDay <= 30; joinDay += 1) {
      const total = money(1000_01);
      const full = computeSplit(total, {
        mode: 'equal',
        memberIds: ['alice', 'bob', 'chloe'],
      });
      const members = [
        member('alice'),
        member('bob', { joinedOn: `2026-09-${String(joinDay).padStart(2, '0')}` }),
        member('chloe', { leftOn: `2026-09-${String(joinDay).padStart(2, '0')}` }),
      ];
      const shares = proratedSplit(total, full, members, '2026-09');
      expect(sum(shares.values())).toBe(1000_01);
    }
  });

  /** « Aucune boîte noire » : le détail du calcul revient avec le résultat. */
  it('reports the days counted so the maths can be checked by hand', () => {
    const full = computeSplit(money(900_00), { mode: 'equal', memberIds: ['alice', 'bob'] });
    const members = [member('alice'), member('bob', { joinedOn: '2026-09-16' })];
    const detail = computeProratedShares(money(900_00), full, members, '2026-09');

    expect(detail).toEqual([
      {
        memberId: 'alice',
        fullMonthShare: 450_00,
        daysPresent: 30,
        daysInMonth: 30,
        share: 600_00,
      },
      { memberId: 'bob', fullMonthShare: 450_00, daysPresent: 15, daysInMonth: 30, share: 300_00 },
    ]);
  });

  it('refuses a month where nobody was present rather than inventing a split', () => {
    const full = computeSplit(money(100_00), { mode: 'equal', memberIds: ['alice'] });
    const members = [member('alice', { joinedOn: '2026-10-01' })];

    expect(() => proratedSplit(money(100_00), full, members, '2026-09')).toThrow(RangeError);
  });

  /**
   * Même règle de reste que la répartition classique : plancher, puis un
   * centime à la fois par ordre croissant d'identifiant. Trois présents à
   * égalité sur 1 centime de reste : il va au premier alphabétiquement.
   */
  it('hands leftover cents out in ascending member id order', () => {
    const full = computeSplit(money(10_00), { mode: 'equal', memberIds: ['a', 'b', 'c'] });
    const shares = proratedSplit(money(10_00), full, [member('a'), member('b'), member('c')], '2026-09');

    expect(shares.get('a')).toBe(334);
    expect(shares.get('b')).toBe(333);
    expect(shares.get('c')).toBe(333);
  });
});
