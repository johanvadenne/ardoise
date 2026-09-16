import { describe, expect, it } from 'vitest';
import {
  computeProjections,
  computeSplit,
  DEFAULT_WEIGHT,
  money,
  sharePercentages,
  weightOn,
  weightsOn,
} from '../src/index.js';
import type { DomainEvent, MemberProjection } from '../src/index.js';

const ALICE = 'alice';
const BOB = 'bob';

const journal: DomainEvent[] = [
  { type: 'member.added', seq: 1, payload: { v: 1, memberId: ALICE, name: 'Alice' } },
  { type: 'member.added', seq: 2, payload: { v: 1, memberId: BOB, name: 'Bob' } },
  // Alice porte une part, Bob deux : c'est un rapport, pas un salaire.
  {
    type: 'member.weight_set',
    seq: 3,
    payload: { v: 1, memberId: ALICE, weight: 1, effectiveDate: '2026-01-01' },
  },
  {
    type: 'member.weight_set',
    seq: 4,
    payload: { v: 1, memberId: BOB, weight: 2, effectiveDate: '2026-01-01' },
  },
  // Bob change de situation en avril.
  {
    type: 'member.weight_set',
    seq: 5,
    payload: { v: 1, memberId: BOB, weight: 1, effectiveDate: '2026-04-01' },
  },
];

const members = () => [...computeProjections(journal).members.values()];
const find = (id: string): MemberProjection => members().find((m) => m.memberId === id)!;

describe('poids relatifs', () => {
  it('records the weight history in order', () => {
    expect(find(BOB).weights).toEqual([
      { weight: 2, effectiveDate: '2026-01-01' },
      { weight: 1, effectiveDate: '2026-04-01' },
    ]);
  });

  it('replaces a weight set twice for the same effective date', () => {
    const corrected = computeProjections([
      ...journal,
      {
        type: 'member.weight_set',
        seq: 6,
        payload: { v: 1, memberId: BOB, weight: 3, effectiveDate: '2026-04-01' },
      },
    ]);
    expect(corrected.members.get(BOB)?.weights).toEqual([
      { weight: 2, effectiveDate: '2026-01-01' },
      { weight: 3, effectiveDate: '2026-04-01' },
    ]);
  });

  it('gives one part to anyone who never set a weight', () => {
    const plain = computeProjections([journal[0]!]).members.get(ALICE)!;
    expect(weightOn(plain, '2026-06-01')).toBe(DEFAULT_WEIGHT);
  });
});

describe('weightOn — jamais rétroactif', () => {
  /**
   * Le point qui rend sûr le fait de corriger son poids : une dépense de mars
   * se répartit avec le poids de mars, pas avec celui d'avril. Les périodes
   * déjà closes ne bougent donc jamais.
   */
  it('uses the weight in force on the expense date, not the latest one', () => {
    expect(weightOn(find(BOB), '2026-03-15')).toBe(2);
    expect(weightOn(find(BOB), '2026-04-01')).toBe(1);
    expect(weightOn(find(BOB), '2026-09-01')).toBe(1);
  });

  it('falls back to one part before the first effective date', () => {
    expect(weightOn(find(BOB), '2025-12-31')).toBe(DEFAULT_WEIGHT);
  });
});

describe('répartition au prorata', () => {
  /** L'exemple du document : 1 600 € contre 3 200 €, soit un poids de 1 contre 2. */
  it('splits a March expense one third / two thirds', () => {
    const weights = weightsOn(members(), [ALICE, BOB], '2026-03-15');
    const shares = computeSplit(money(300_00), { mode: 'prorata', weights });

    expect(shares.get(ALICE)).toBe(100_00);
    expect(shares.get(BOB)).toBe(200_00);
  });

  it('splits an April expense evenly, once Bob’s weight changed', () => {
    const weights = weightsOn(members(), [ALICE, BOB], '2026-04-15');
    const shares = computeSplit(money(300_00), { mode: 'prorata', weights });

    expect(shares.get(ALICE)).toBe(150_00);
    expect(shares.get(BOB)).toBe(150_00);
  });

  /**
   * Un prorata ne se compte pas en parts entières : `weighted` refuse un poids
   * de 1,73, `prorata` doit l'accepter. C'est toute la raison d'un cinquième
   * mode plutôt que d'une réutilisation.
   */
  it('accepts arbitrary weights, unlike the weighted mode', () => {
    const weights = new Map([
      [ALICE, 1.73],
      [BOB, 2.91],
    ]);
    expect(() => computeSplit(money(100_00), { mode: 'weighted', weights })).toThrow(RangeError);
    expect(() => computeSplit(money(100_00), { mode: 'prorata', weights })).not.toThrow();
  });

  it('never loses a cent, whatever the weights', () => {
    for (let weight = 1; weight <= 40; weight += 1) {
      const weights = new Map([
        [ALICE, weight / 7],
        [BOB, 3],
      ]);
      const shares = computeSplit(money(1000_01), { mode: 'prorata', weights });
      expect([...shares.values()].reduce((a, b) => a + b, 0)).toBe(1000_01);
    }
  });

  it('refuses a zero or negative weight rather than splitting by nothing', () => {
    expect(() =>
      computeSplit(money(100_00), { mode: 'prorata', weights: new Map([[ALICE, 0]]) }),
    ).toThrow(RangeError);
    expect(() =>
      computeSplit(money(100_00), { mode: 'prorata', weights: new Map([[ALICE, -1]]) }),
    ).toThrow(RangeError);
  });
});

describe('sharePercentages — ce que le groupe voit', () => {
  /**
   * La règle de confidentialité rendue concrète : le groupe lit « 33,3 % » et
   * « 66,7 % ». Nulle part un revenu n'a été demandé, saisi ni stocké — le
   * produit n'a aucun champ pour ça.
   */
  it('turns weights into the percentages the group reads', () => {
    const percentages = sharePercentages(
      new Map([
        [ALICE, 1],
        [BOB, 2],
      ]),
    );
    expect(percentages.get(ALICE)).toBe(33.3);
    expect(percentages.get(BOB)).toBe(66.7);
  });

  it('returns nothing when no weight is positive', () => {
    expect(sharePercentages(new Map()).size).toBe(0);
  });
});

describe('le poids ne touche aucun solde par lui-même', () => {
  it('leaves balances untouched — it only shapes future splits', () => {
    const withWeights = computeProjections(journal);
    expect(withWeights.members.size).toBe(2);
    // Aucune dépense dans ce journal : régler un poids ne crée aucun mouvement.
    expect(withWeights.expenses.size).toBe(0);
  });
});
