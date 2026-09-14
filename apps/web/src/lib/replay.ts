import {
  computeProjections,
  projectionsToJSON,
  toDomainEvent,
  type DomainEvent,
  type SerializedProjections,
} from '@zero/core';
import { db } from './db.js';

/**
 * Every event known to this device for a group: synced ones (real `seq`,
 * the order of truth) followed by whatever's still sitting in the outbox
 * (not synced yet, so given a synthetic seq that sorts after all of them).
 * "Écriture locale immédiate" (Lot 3): a pending expense must show up in
 * the UI before the network has ever seen it.
 */
async function loadDomainEvents(
  groupId: string,
): Promise<{ events: DomainEvent[]; syncedSeq: number }> {
  const synced = await db.events.where('groupId').equals(groupId).sortBy('seq');
  const pending = await db.outbox.where('groupId').equals(groupId).sortBy('clientTs');

  const syncedSeq = synced.length > 0 ? (synced[synced.length - 1]?.seq ?? 0) : 0;

  const events = [
    ...synced.map(toDomainEvent),
    ...pending.map((event, index) =>
      toDomainEvent({ ...event, seq: syncedSeq + 1 + index, serverTs: event.clientTs }),
    ),
  ];

  return { events, syncedSeq };
}

/**
 * Replays every locally-known event for a group through `@zero/core` and
 * refreshes the projections cache. "Toute lecture est locale" (section 9.2):
 * this never touches the network, and the cache it writes is disposable —
 * safe to skip, safe to recompute from scratch at any time.
 */
export async function replayGroup(groupId: string): Promise<SerializedProjections> {
  const { events, syncedSeq } = await loadDomainEvents(groupId);
  const json = projectionsToJSON(computeProjections(events));

  await db.projectionsCache.put({ groupId, seq: syncedSeq, json: JSON.stringify(json) });

  return json;
}

/** The last cached render for a group, for an instant cold-start paint. */
export async function loadCachedProjections(
  groupId: string,
): Promise<SerializedProjections | null> {
  const cached = await db.projectionsCache.get(groupId);
  return cached ? (JSON.parse(cached.json) as SerializedProjections) : null;
}

/** Balances aren't cached — like the server, they're always recomputed fresh. */
export async function loadDomainEventsForBalances(groupId: string): Promise<DomainEvent[]> {
  return (await loadDomainEvents(groupId)).events;
}

export interface ExpenseHistoryEntry {
  readonly type: 'expense.created' | 'expense.updated' | 'expense.deleted';
  readonly clientTs: string;
  readonly label?: string;
  readonly date?: string;
  readonly amount?: number;
  readonly payerId?: string;
  readonly category?: string;
}

/**
 * Every `expense.created`/`expense.updated`/`expense.deleted` event that
 * ever touched this expense, oldest first — the modification history the
 * product doc requires (section 6.5), free by construction since the
 * journal never rewrites, only appends.
 */
export async function loadExpenseHistory(
  groupId: string,
  expenseId: string,
): Promise<ExpenseHistoryEntry[]> {
  const synced = await db.events.where('groupId').equals(groupId).sortBy('seq');
  const pending = await db.outbox.where('groupId').equals(groupId).sortBy('clientTs');

  const history: ExpenseHistoryEntry[] = [];
  for (const event of [...synced, ...pending]) {
    switch (event.type) {
      case 'expense.created':
      case 'expense.updated':
        if (event.payload.expenseId !== expenseId) continue;
        history.push({
          type: event.type,
          clientTs: event.clientTs,
          label: event.payload.label,
          date: event.payload.date,
          amount: event.payload.amount,
          payerId: event.payload.payerId,
          category: event.payload.category,
        });
        break;
      case 'expense.deleted':
        if (event.payload.expenseId !== expenseId) continue;
        history.push({ type: event.type, clientTs: event.clientTs });
        break;
      default:
        break;
    }
  }
  return history;
}
