import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { computeBalances } from '@zero/core';
import { db } from '../src/lib/db.js';
import {
  acceptContribution,
  proposeContribution,
  rejectContribution,
  setMileageRate,
  withdrawContribution,
} from '../src/lib/commands/contributions.js';
import { loadCachedProjections, loadDomainEventsForBalances } from '../src/lib/replay.js';

const groupId = 'g1';
const ALICE = 'alice';
const BOB = 'bob';

async function propose() {
  return proposeContribution({
    groupId,
    memberId: ALICE,
    kind: 'mileage',
    label: 'Aller chercher le matériel',
    date: '2026-09-12',
    split: { mode: 'equal', memberIds: [ALICE, BOB] },
    mileage: { distanceKm: 100, ratePerKmCents: 64 },
  });
}

describe('contributions non monétaires (V2, lot B4)', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('values kilometres with the rate it was given', async () => {
    await propose();
    const json = await loadCachedProjections(groupId);
    const c = json?.contributions[0];

    expect(c?.amount).toBe(6400);
    expect(c?.shares).toEqual({ alice: 3200, bob: 3200 });
    expect(c?.mileage).toEqual({ distanceKm: 100, ratePerKmCents: 64 });
  });

  it('starts pending, awaiting the other beneficiary', async () => {
    await propose();
    const json = await loadCachedProjections(groupId);
    expect(json?.contributions[0]?.status).toBe('pending');
  });

  /**
   * La règle centrale du lot : proposer ne débite personne. C'est ce qui
   * distingue une contribution d'une dépense, et c'est vérifié sur les soldes
   * eux-mêmes, pas seulement sur un champ « statut ».
   */
  it('moves no balance at all while it is only proposed', async () => {
    await propose();
    const balances = computeBalances(await loadDomainEventsForBalances(groupId));
    expect([...balances.values()].every((v) => v === 0) || balances.size === 0).toBe(true);
  });

  it('counts as an advance once the beneficiary accepts', async () => {
    const id = await propose();
    await acceptContribution(groupId, id, BOB);

    const balances = computeBalances(await loadDomainEventsForBalances(groupId));
    expect(balances.get(ALICE)).toBe(6400 - 3200);
    expect(balances.get(BOB)).toBe(-3200);
    expect([...balances.values()].reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('goes back to moving nothing when the beneficiary refuses', async () => {
    const id = await propose();
    await rejectContribution(groupId, id, BOB, 'On avait dit qu’on partageait l’essence.');

    const json = await loadCachedProjections(groupId);
    expect(json?.contributions[0]?.status).toBe('rejected');
    expect(json?.contributions[0]?.rejectedBy[0]?.reason).toBe(
      'On avait dit qu’on partageait l’essence.',
    );

    const balances = computeBalances(await loadDomainEventsForBalances(groupId));
    expect([...balances.values()].every((v) => v === 0) || balances.size === 0).toBe(true);
  });

  it('disappears when the contributor withdraws it', async () => {
    const id = await propose();
    await withdrawContribution(groupId, id);
    expect((await loadCachedProjections(groupId))?.contributions).toEqual([]);
  });

  it('records a freely valued contribution without any mileage detail', async () => {
    await proposeContribution({
      groupId,
      memberId: ALICE,
      kind: 'valued',
      label: 'Deux nuits chez moi',
      date: '2026-09-12',
      split: { mode: 'equal', memberIds: [ALICE, BOB] },
      amountCents: 12000,
    });

    const c = (await loadCachedProjections(groupId))?.contributions[0];
    expect(c?.kind).toBe('valued');
    expect(c?.amount).toBe(12000);
    expect(c?.mileage).toBeUndefined();
  });

  it('refuses to write a contribution worth nothing', async () => {
    await expect(
      proposeContribution({
        groupId,
        memberId: ALICE,
        kind: 'valued',
        label: 'Rien',
        date: '2026-09-12',
        split: { mode: 'equal', memberIds: [ALICE, BOB] },
        amountCents: 0,
      }),
    ).rejects.toThrow(RangeError);
    expect(await db.outbox.count()).toBe(0);
  });

  describe('barème du groupe', () => {
    it('records the rate as a partial group update, touching nothing else', async () => {
      await setMileageRate(groupId, 70);
      const [queued] = await db.outbox.toArray();
      expect(queued?.payload).toEqual({ v: 1, groupId, mileageRateCents: 70 });
    });

    /**
     * Le barème appliqué est figé dans la contribution : le changer ensuite ne
     * doit rien réécrire, exactement comme un taux de change (lot B2).
     */
    it('leaves an existing contribution at the rate it was proposed with', async () => {
      await propose();
      await setMileageRate(groupId, 100);

      const c = (await loadCachedProjections(groupId))?.contributions[0];
      expect(c?.mileage?.ratePerKmCents).toBe(64);
      expect(c?.amount).toBe(6400);
    });

    it('refuses a rate that is not a positive whole number of cents', async () => {
      await expect(setMileageRate(groupId, 0)).rejects.toThrow(RangeError);
      await expect(setMileageRate(groupId, 64.5)).rejects.toThrow(RangeError);
    });
  });
});
