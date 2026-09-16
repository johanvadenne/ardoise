import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import {
  addMember,
  removeMember,
  renameMember,
  setMemberWeight,
} from '../src/lib/commands/members.js';
import { loadCachedProjections } from '../src/lib/replay.js';

describe('member commands', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('adds a member, visible locally right away', async () => {
    const groupId = 'g1';
    const memberId = await addMember(groupId, 'Bob');

    expect(await db.outbox.count()).toBe(1);
    const json = await loadCachedProjections(groupId);
    expect(json?.members).toMatchObject([{ memberId, name: 'Bob', removed: false }]);
  });

  it('renames a member', async () => {
    const groupId = 'g1';
    const memberId = await addMember(groupId, 'Bob');
    await renameMember(groupId, memberId, 'Bobby');

    const json = await loadCachedProjections(groupId);
    expect(json?.members).toMatchObject([{ memberId, name: 'Bobby', removed: false }]);
  });

  it('removes a member as a soft flag, never dropping them', async () => {
    const groupId = 'g1';
    const memberId = await addMember(groupId, 'Bob');
    await removeMember(groupId, memberId);

    const json = await loadCachedProjections(groupId);
    // `leftOn` porte le jour du retrait (V1.1 § 2 : « par défaut la date de
    // l'événement ») ; `joinedOn` reste nul, car une date d'entrée par défaut
    // vaut « depuis la création du groupe », pas « depuis aujourd'hui ».
    expect(json?.members).toMatchObject([{ memberId, name: 'Bob', removed: true, joinedOn: null }]);
    expect(json?.members[0]?.leftOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('setMemberWeight (V2, lot B1)', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('records a weight the member set for themselves', async () => {
    const groupId = 'g1';
    const memberId = await addMember(groupId, 'Bob');
    await setMemberWeight(groupId, memberId, 2, '2026-04-01');

    const json = await loadCachedProjections(groupId);
    expect(json?.members[0]?.weights).toEqual([{ weight: 2, effectiveDate: '2026-04-01' }]);
  });

  /**
   * Le poids est un rapport, jamais une somme. Ardoise ou négatif ne veut rien
   * dire — et laisser passer un zéro ferait diviser par zéro plus loin.
   */
  it('refuses a zero, negative or non-finite weight, writing nothing', async () => {
    const groupId = 'g1';
    const memberId = await addMember(groupId, 'Bob');
    const before = await db.outbox.count();

    await expect(setMemberWeight(groupId, memberId, 0)).rejects.toThrow(RangeError);
    await expect(setMemberWeight(groupId, memberId, -1)).rejects.toThrow(RangeError);
    await expect(setMemberWeight(groupId, memberId, Number.POSITIVE_INFINITY)).rejects.toThrow(
      RangeError,
    );

    expect(await db.outbox.count()).toBe(before);
  });

  it('keeps every setting, so a March expense keeps March’s weight', async () => {
    const groupId = 'g1';
    const memberId = await addMember(groupId, 'Bob');
    await setMemberWeight(groupId, memberId, 2, '2026-01-01');
    await setMemberWeight(groupId, memberId, 1, '2026-04-01');

    const json = await loadCachedProjections(groupId);
    expect(json?.members[0]?.weights).toEqual([
      { weight: 2, effectiveDate: '2026-01-01' },
      { weight: 1, effectiveDate: '2026-04-01' },
    ]);
  });
});
