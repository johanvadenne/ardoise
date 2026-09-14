import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import { addMember, removeMember, renameMember } from '../src/lib/commands/members.js';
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
    expect(json?.members).toEqual([{ memberId, name: 'Bob', removed: false }]);
  });

  it('renames a member', async () => {
    const groupId = 'g1';
    const memberId = await addMember(groupId, 'Bob');
    await renameMember(groupId, memberId, 'Bobby');

    const json = await loadCachedProjections(groupId);
    expect(json?.members).toEqual([{ memberId, name: 'Bobby', removed: false }]);
  });

  it('removes a member as a soft flag, never dropping them', async () => {
    const groupId = 'g1';
    const memberId = await addMember(groupId, 'Bob');
    await removeMember(groupId, memberId);

    const json = await loadCachedProjections(groupId);
    expect(json?.members).toEqual([{ memberId, name: 'Bob', removed: true }]);
  });
});
