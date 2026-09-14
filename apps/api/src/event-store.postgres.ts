import { and, asc, eq, gt, inArray } from 'drizzle-orm';
import type { Database } from './db/client.js';
import { events as eventsTable } from './db/schema.js';
import type { AppendResult, EventStore } from './event-store.js';
import type { IncomingEvent, StoredEvent } from './wire.js';

type EventRow = typeof eventsTable.$inferSelect;

// `type` and `payload` are independent, loosely-typed columns (text and
// jsonb) — Postgres can't correlate them for us. This cast is the one place
// we trust that only `incomingEventSchema`-validated rows ever landed here.
function toStoredEvent(row: EventRow): StoredEvent {
  return {
    id: row.id,
    groupId: row.groupId,
    seq: row.seq,
    type: row.type,
    payload: row.payload,
    actorMemberId: row.actorMemberId ?? undefined,
    deviceId: row.deviceId ?? undefined,
    clientTs: row.clientTs.toISOString(),
    serverTs: row.serverTs.toISOString(),
  } as StoredEvent;
}

/**
 * Postgres-backed EventStore. NOTE: written against the schema in
 * `db/schema.ts` but not exercised against a real Postgres instance in this
 * environment (no Docker/psql available here) — run the integration test
 * once `docker compose up` is available, before relying on this in prod.
 */
export class PostgresEventStore implements EventStore {
  constructor(private readonly db: Database) {}

  async append(
    groupId: string,
    incoming: readonly IncomingEvent[],
    context: { deviceId: string },
  ): Promise<AppendResult[]> {
    if (incoming.length === 0) return [];

    return this.db.transaction(async (tx) => {
      const rows = incoming.map((event) => ({
        id: event.id,
        groupId,
        type: event.type,
        payload: event.payload,
        actorMemberId: event.actorMemberId ?? null,
        deviceId: context.deviceId,
        clientTs: new Date(event.clientTs),
      }));

      const inserted = await tx
        .insert(eventsTable)
        .values(rows)
        .onConflictDoNothing({ target: eventsTable.id })
        .returning({ id: eventsTable.id, seq: eventsTable.seq });

      const insertedIds = new Set(inserted.map((row) => row.id));
      const skippedIds = incoming.map((event) => event.id).filter((id) => !insertedIds.has(id));

      const alreadyStored =
        skippedIds.length === 0
          ? []
          : await tx
              .select({ id: eventsTable.id, seq: eventsTable.seq })
              .from(eventsTable)
              .where(inArray(eventsTable.id, skippedIds));

      const seqById = new Map<string, number>();
      for (const row of [...inserted, ...alreadyStored]) {
        seqById.set(row.id, row.seq);
      }

      return incoming.map((event) => ({ id: event.id, seq: seqById.get(event.id) as number }));
    });
  }

  async listSince(groupId: string, since: number): Promise<StoredEvent[]> {
    const rows = await this.db
      .select()
      .from(eventsTable)
      .where(and(gt(eventsTable.seq, since), eq(eventsTable.groupId, groupId)))
      .orderBy(asc(eventsTable.seq));
    return rows.map(toStoredEvent);
  }

  async listAll(groupId: string): Promise<StoredEvent[]> {
    const rows = await this.db
      .select()
      .from(eventsTable)
      .where(eq(eventsTable.groupId, groupId))
      .orderBy(asc(eventsTable.seq));
    return rows.map(toStoredEvent);
  }

  async listGroupIds(): Promise<string[]> {
    const rows = await this.db.selectDistinct({ groupId: eventsTable.groupId }).from(eventsTable);
    return rows.map((row) => row.groupId);
  }

  async deleteGroup(groupId: string): Promise<void> {
    await this.db.delete(eventsTable).where(eq(eventsTable.groupId, groupId));
  }
}
