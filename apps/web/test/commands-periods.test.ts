import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import { closePeriod, reopenPeriod } from '../src/lib/commands/periods.js';
import { loadCachedProjections } from '../src/lib/replay.js';

describe('period commands', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('closes a period, visible locally right away', async () => {
    const groupId = 'g1';
    await closePeriod(groupId, '2026-09');

    const json = await loadCachedProjections(groupId);
    expect(json?.periods).toEqual([{ periodId: '2026-09', closed: true, closedAtSeq: 1 }]);
  });

  it('reopens a closed period', async () => {
    const groupId = 'g1';
    await closePeriod(groupId, '2026-09');
    await reopenPeriod(groupId, '2026-09');

    const json = await loadCachedProjections(groupId);
    expect(json?.periods).toEqual([{ periodId: '2026-09', closed: false, closedAtSeq: null }]);
  });
});
