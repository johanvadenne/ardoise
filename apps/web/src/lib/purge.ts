import { computePurgeableEventIds } from '@zero/core';
import { db } from './db.js';
import { replayGroup } from './replay.js';

/**
 * Lot 3: "purge des événements locaux anciens, conservation des
 * projections". Safe by construction — see `@zero/core`'s
 * `computePurgeableEventIds` for why deleting these specific rows can
 * never change a computed balance or projection. Cheap and idempotent
 * (nothing to do most of the time), so it's fine to call after every sync.
 */
export async function purgeOldEvents(groupId: string): Promise<number> {
  const events = await db.events.where('groupId').equals(groupId).toArray();
  const purgeableIds = computePurgeableEventIds(events);
  if (purgeableIds.length === 0) return 0;

  await db.events.bulkDelete(purgeableIds);
  await replayGroup(groupId);
  return purgeableIds.length;
}
