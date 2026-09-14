import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import {
  createSplitProfile,
  deleteSplitProfile,
  setDefaultSplitProfile,
  updateSplitProfile,
} from '../src/lib/commands/split-profiles.js';
import { loadCachedProjections } from '../src/lib/replay.js';

describe('split profile commands', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('creates a named, reusable split profile', async () => {
    const groupId = 'g1';
    const profileId = await createSplitProfile(groupId, 'Courses 40/40/20', {
      mode: 'percentage',
      percentages: new Map([
        ['alice', 40],
        ['bob', 40],
        ['carol', 20],
      ]),
    });

    const json = await loadCachedProjections(groupId);
    expect(json?.splitProfiles).toEqual([
      {
        profileId,
        name: 'Courses 40/40/20',
        definition: { mode: 'percentage', percentages: { alice: 40, bob: 40, carol: 20 } },
      },
    ]);
  });

  it('updates a profile, replacing its definition entirely', async () => {
    const groupId = 'g1';
    const profileId = await createSplitProfile(groupId, 'Loyer', {
      mode: 'equal',
      memberIds: ['alice', 'bob'],
    });

    await updateSplitProfile(groupId, profileId, 'Loyer (2 parts)', {
      mode: 'weighted',
      weights: new Map([
        ['alice', 2],
        ['bob', 1],
      ]),
    });

    const json = await loadCachedProjections(groupId);
    expect(json?.splitProfiles).toEqual([
      {
        profileId,
        name: 'Loyer (2 parts)',
        definition: { mode: 'weighted', weights: { alice: 2, bob: 1 } },
      },
    ]);
  });

  it('deletes a profile', async () => {
    const groupId = 'g1';
    const profileId = await createSplitProfile(groupId, 'Loyer', {
      mode: 'equal',
      memberIds: ['alice'],
    });
    await deleteSplitProfile(groupId, profileId);

    const json = await loadCachedProjections(groupId);
    expect(json?.splitProfiles).toEqual([]);
  });

  it('sets the group default profile without touching the group name', async () => {
    const groupId = 'g1';
    await db.events.add({
      id: 'e1',
      groupId,
      seq: 1,
      type: 'group.created',
      clientTs: new Date().toISOString(),
      serverTs: new Date().toISOString(),
      payload: { v: 1, groupId, name: 'La Coloc', currency: 'EUR' },
    });

    const profileId = await createSplitProfile(groupId, 'Courses', {
      mode: 'equal',
      memberIds: ['alice'],
    });
    await setDefaultSplitProfile(groupId, profileId);

    const json = await loadCachedProjections(groupId);
    expect(json?.groups[0]).toMatchObject({ name: 'La Coloc', defaultSplitProfileId: profileId });
  });
});
