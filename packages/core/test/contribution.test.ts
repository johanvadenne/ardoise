import { describe, expect, it } from 'vitest';
import {
  acceptedContributions,
  approversOf,
  computeBalances,
  computeContributions,
  computeSplit,
  contributionStatus,
  DEFAULT_MILEAGE_RATE_CENTS,
  mileageValue,
  money,
  type DomainEvent,
} from '../src/index.js';

const ALICE = 'alice';
const BOB = 'bob';
const CHLOE = 'chloe';

/** 400 km au barème par défaut : 400 × 0,64 € = 256 €, partagés en trois. */
const AMOUNT = mileageValue(400, DEFAULT_MILEAGE_RATE_CENTS);
const SHARES = computeSplit(AMOUNT, { mode: 'equal', memberIds: [ALICE, BOB, CHLOE] });

const proposal: DomainEvent = {
  type: 'contribution.proposed',
  seq: 3,
  payload: {
    v: 1,
    contributionId: 'c1',
    memberId: ALICE,
    kind: 'mileage',
    label: 'Aller chercher le matériel',
    date: '2026-09-12',
    amount: AMOUNT,
    shares: SHARES,
    mileage: { distanceKm: 400, ratePerKmCents: DEFAULT_MILEAGE_RATE_CENTS },
  },
};

const members: DomainEvent[] = [
  { type: 'member.added', seq: 1, payload: { v: 1, memberId: ALICE, name: 'Alice' } },
  { type: 'member.added', seq: 2, payload: { v: 1, memberId: BOB, name: 'Bob' } },
  { type: 'member.added', seq: 2.5, payload: { v: 1, memberId: CHLOE, name: 'Chloé' } },
];

function accept(memberId: string, seq: number): DomainEvent {
  return {
    type: 'contribution.accepted',
    seq,
    payload: { v: 1, contributionId: 'c1', memberId },
  };
}

function reject(memberId: string, seq: number, reason?: string): DomainEvent {
  return {
    type: 'contribution.rejected',
    seq,
    payload: { v: 1, contributionId: 'c1', memberId, ...(reason ? { reason } : {}) },
  };
}

describe('barème kilométrique', () => {
  it('multiplies the distance by the rate, to the cent', () => {
    expect(mileageValue(400, 64)).toBe(25600);
    expect(mileageValue(12.5, 64)).toBe(800);
  });

  it('rounds a fractional result rather than dropping it', () => {
    // 10,3 km × 0,64 € = 6,592 € → 6,59 €.
    expect(mileageValue(10.3, 64)).toBe(659);
  });

  it('refuses a distance or a rate that makes no sense', () => {
    expect(() => mileageValue(0, 64)).toThrow(RangeError);
    expect(() => mileageValue(-10, 64)).toThrow(RangeError);
    expect(() => mileageValue(100, 0)).toThrow(RangeError);
    expect(() => mileageValue(Number.POSITIVE_INFINITY, 64)).toThrow(RangeError);
  });

  /**
   * Le barème est figé dans la contribution, comme le taux de change d'une
   * dépense en devise étrangère : le changer plus tard ne doit pas réécrire ce
   * qui a déjà été accepté.
   */
  it('keeps the rate that was applied, alongside the distance', () => {
    const { mileage } = computeContributions([...members, proposal]).get('c1')!;
    expect(mileage).toEqual({ distanceKm: 400, ratePerKmCents: 64 });
  });
});

describe('qui doit accepter', () => {
  it('asks every beneficiary except the contributor', () => {
    expect(approversOf({ memberId: ALICE, shares: SHARES }).sort()).toEqual([BOB, CHLOE]);
  });

  /** S'accepter soi-même ne veut rien dire, et l'exiger bloquerait tout. */
  it('never asks the contributor to approve their own contribution', () => {
    expect(approversOf({ memberId: ALICE, shares: SHARES })).not.toContain(ALICE);
  });
});

describe('le cycle d’acceptation', () => {
  it('starts pending, with nobody having answered', () => {
    const c = computeContributions([...members, proposal]).get('c1')!;
    expect(c.status).toBe('pending');
    expect(c.acceptedBy).toEqual([]);
  });

  it('stays pending while one beneficiary has not answered', () => {
    const c = computeContributions([...members, proposal, accept(BOB, 4)]).get('c1')!;
    expect(c.status).toBe('pending');
  });

  it('becomes accepted once every beneficiary has said yes', () => {
    const c = computeContributions([...members, proposal, accept(BOB, 4), accept(CHLOE, 5)]).get(
      'c1',
    )!;
    expect(c.status).toBe('accepted');
  });

  /**
   * Un seul refus suffit, et c'est voulu : celui qui devrait porter une part
   * qu'il juge excessive doit pouvoir dire non tout seul, sans avoir à
   * convaincre les autres.
   */
  it('is rejected outright by a single refusal', () => {
    const c = computeContributions([
      ...members,
      proposal,
      accept(BOB, 4),
      reject(CHLOE, 5, 'On avait dit qu’on partageait l’essence.'),
    ]).get('c1')!;

    expect(c.status).toBe('rejected');
    expect(c.rejectedBy).toEqual([
      { memberId: CHLOE, reason: 'On avait dit qu’on partageait l’essence.' },
    ]);
  });

  it('lets someone change their mind, without counting them twice', () => {
    const c = computeContributions([
      ...members,
      proposal,
      reject(CHLOE, 4),
      accept(CHLOE, 5),
      accept(BOB, 6),
    ]).get('c1')!;

    expect(c.status).toBe('accepted');
    expect([...c.acceptedBy].sort()).toEqual([BOB, CHLOE]);
    expect(c.rejectedBy).toEqual([]);
  });

  it('lets someone withdraw an acceptance too', () => {
    const c = computeContributions([
      ...members,
      proposal,
      accept(BOB, 4),
      accept(CHLOE, 5),
      reject(CHLOE, 6),
    ]).get('c1')!;

    expect(c.status).toBe('rejected');
    expect(c.acceptedBy).toEqual([BOB]);
  });

  it('ignores an answer to a contribution that does not exist', () => {
    expect(computeContributions([...members, accept(BOB, 4)]).size).toBe(0);
  });

  /** Reproposer remet les compteurs à zéro : les réponses portaient sur une autre valeur. */
  it('forgets every answer when the contribution is proposed again', () => {
    const cheaper: DomainEvent = {
      ...proposal,
      seq: 6,
      payload: { ...proposal.payload, amount: money(10000), shares: computeSplit(money(10000), { mode: 'equal', memberIds: [ALICE, BOB, CHLOE] }) },
    } as DomainEvent;

    const c = computeContributions([...members, proposal, accept(BOB, 4), accept(CHLOE, 5), cheaper]).get('c1')!;
    expect(c.status).toBe('pending');
    expect(c.acceptedBy).toEqual([]);
  });

  it('disappears for good once withdrawn, even if events arrive out of order', () => {
    const withdrawn = computeContributions([
      ...members,
      proposal,
      { type: 'contribution.withdrawn', seq: 4, payload: { v: 1, contributionId: 'c1' } },
      { ...proposal, seq: 5 } as DomainEvent,
    ]);
    expect(withdrawn.size).toBe(0);
  });

  /** Personne d'autre ne porte de part : il n'y a rien à quoi s'opposer. */
  it('needs no approval when nobody else bears a share', () => {
    expect(
      contributionStatus({
        memberId: ALICE,
        shares: new Map([[ALICE, money(1000)]]),
        acceptedBy: [],
        rejectedBy: [],
      }),
    ).toBe('accepted');
  });
});

describe('effet sur les soldes', () => {
  /**
   * La règle centrale du lot : une valorisation non acceptée ne rend personne
   * débiteur. Tant que tout le monde n'a pas dit oui, le solde est celui d'un
   * groupe sans contribution du tout.
   */
  it('moves nothing at all while the contribution is pending', () => {
    const balances = computeBalances([...members, proposal, accept(BOB, 4)]);
    expect([...balances.values()].every((v) => v === 0) || balances.size === 0).toBe(true);
  });

  it('moves nothing when it has been rejected', () => {
    const balances = computeBalances([...members, proposal, accept(BOB, 4), reject(CHLOE, 5)]);
    expect([...balances.values()].every((v) => v === 0) || balances.size === 0).toBe(true);
  });

  /** Acceptée, elle compte exactement comme une dépense avancée par le contributeur. */
  it('credits the contributor and debits the beneficiaries once accepted', () => {
    const balances = computeBalances([...members, proposal, accept(BOB, 4), accept(CHLOE, 5)]);

    // 256 € avancés, 85,34 / 85,33 / 85,33 portés (reste au premier id).
    expect(balances.get(ALICE)).toBe(25600 - 8534);
    expect(balances.get(BOB)).toBe(-8533);
    expect(balances.get(CHLOE)).toBe(-8533);
  });

  /** L'invariant de toute l'application tient aussi ici. */
  it('keeps the sum of balances at exactly zero', () => {
    const balances = computeBalances([...members, proposal, accept(BOB, 4), accept(CHLOE, 5)]);
    expect([...balances.values()].reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('stops counting as soon as someone changes their mind and refuses', () => {
    const accepted = computeBalances([...members, proposal, accept(BOB, 4), accept(CHLOE, 5)]);
    expect(accepted.get(ALICE)).not.toBe(0);

    const reversed = computeBalances([
      ...members,
      proposal,
      accept(BOB, 4),
      accept(CHLOE, 5),
      reject(CHLOE, 6),
    ]);
    expect([...reversed.values()].every((v) => v === 0)).toBe(true);
  });

  it('adds up with ordinary expenses rather than replacing them', () => {
    const withExpense: DomainEvent[] = [
      ...members,
      {
        type: 'expense.created',
        seq: 2.8,
        payload: {
          v: 2,
          expenseId: 'x1',
          label: 'Courses',
          date: '2026-09-12',
          payers: new Map([[BOB, money(3000)]]),
          amount: money(3000),
          shares: computeSplit(money(3000), { mode: 'equal', memberIds: [ALICE, BOB, CHLOE] }),
        },
      },
      proposal,
      accept(BOB, 4),
      accept(CHLOE, 5),
    ];

    const balances = computeBalances(withExpense);
    expect([...balances.values()].reduce((a, b) => a + b, 0)).toBe(0);
    // Bob a avancé 30 € et porte 10 € de courses, plus 85,33 € de trajet.
    expect(balances.get(BOB)).toBe(3000 - 1000 - 8533);
  });

  it('lists only the accepted ones', () => {
    const contributions = computeContributions([...members, proposal, accept(BOB, 4)]);
    expect(acceptedContributions(contributions.values())).toEqual([]);
  });
});
