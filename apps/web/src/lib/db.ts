import Dexie, { type Table } from 'dexie';
import type { StoredWireEvent, WireEvent } from '@zero/core';

/**
 * A synced event, already accepted by the server. `seq` is the order of
 * truth (section 9.1 of the product doc) — everything in this table is
 * replayed through `@zero/core` to derive projections and balances, never
 * trusted as-is. Same shape the API hands back from a pull, hence the
 * direct reuse of `StoredWireEvent` rather than redeclaring it.
 *
 * A union type can't be named via `interface ... extends`, only via a type
 * alias intersection — that's why this (and `OutboxRow` below) are `type`.
 */
export type EventRow = StoredWireEvent;

/**
 * An event created on this device but not yet confirmed by the server.
 * "Écriture locale immédiate, envoi différé" (Lot 3): the UI reads from
 * this queue as if it had already synced, before it necessarily has.
 */
export type OutboxRow = WireEvent & {
  readonly groupId: string;
};

/**
 * Disposable cache of `computeProjections` over the local `events` table,
 * so the app can render instantly on cold start instead of replaying
 * everything before the first paint. Never a source of truth — if it's
 * wrong or missing, recomputing it from `events` is always correct.
 */
export interface ProjectionsCacheRow {
  readonly groupId: string;
  readonly seq: number;
  readonly json: string;
}

/**
 * Lot 4: unlike projections, subscription status has no event in the
 * journal to replay offline (it's server-owned, section 10.3) — so this
 * cache is the only offline-available copy. Refreshed on every sync cycle;
 * checked before writing a gated action locally so a free group gets an
 * immediate upsell message instead of a local write that's silently
 * rejected later when the outbox pushes (same reasoning as `period-lock.ts`).
 */
export interface SubscriptionCacheRow {
  readonly groupId: string;
  readonly status: string;
  readonly currentPeriodEnd: string | null;
}

export class ZeroDatabase extends Dexie {
  events!: Table<EventRow, string>;
  outbox!: Table<OutboxRow, string>;
  projectionsCache!: Table<ProjectionsCacheRow, string>;
  subscriptionCache!: Table<SubscriptionCacheRow, string>;

  constructor(name = 'zero') {
    super(name);
    this.version(1).stores({
      events: 'id, groupId, [groupId+seq]',
      outbox: 'id, groupId, clientTs',
      projectionsCache: 'groupId',
    });
    this.version(2).stores({
      subscriptionCache: 'groupId',
    });
  }
}

export const db = new ZeroDatabase();

/**
 * Wipes every local trace of a group after it's been deleted on the server
 * (see `api-client.ts`'s `deleteGroup`) — this device has no more use for
 * its events, outbox entries, or cached projections/subscription status
 * once the group itself no longer exists there.
 */
export async function clearLocalGroupData(groupId: string): Promise<void> {
  await db.events.where('groupId').equals(groupId).delete();
  await db.outbox.where('groupId').equals(groupId).delete();
  await db.projectionsCache.delete(groupId);
  await db.subscriptionCache.delete(groupId);
}
