import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import { recordSettlement } from '../src/lib/commands/settlements.js';
import { loadCachedProjections } from '../src/lib/replay.js';

describe('recordSettlement', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('records a settlement, visible locally right away', async () => {
    const groupId = 'g1';
    await recordSettlement(groupId, 'bob', 'alice', 2000);

    expect(await db.outbox.count()).toBe(1);
    const json = await loadCachedProjections(groupId);
    expect(json?.settlements).toEqual([
      { settlementId: expect.any(String), fromMemberId: 'bob', toMemberId: 'alice', amount: 2000 },
    ]);
  });

  it('rejects a non-positive amount', async () => {
    await expect(recordSettlement('g1', 'bob', 'alice', 0)).rejects.toThrow();
    await expect(recordSettlement('g1', 'bob', 'alice', -100)).rejects.toThrow();
  });
});
