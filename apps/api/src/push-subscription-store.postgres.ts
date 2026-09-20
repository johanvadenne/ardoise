import { eq } from 'drizzle-orm';
import type { Database } from './db/client.js';
import { pushSubscriptions } from './db/schema.js';
import type { PushSubscriptionRecord, PushSubscriptionStore } from './push-subscription-store.js';

type PushSubscriptionRow = typeof pushSubscriptions.$inferSelect;

function toRecord(row: PushSubscriptionRow): PushSubscriptionRecord {
  return {
    groupId: row.groupId,
    memberId: row.memberId,
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PostgresPushSubscriptionStore implements PushSubscriptionStore {
  constructor(private readonly db: Database) {}

  async listForGroup(groupId: string): Promise<PushSubscriptionRecord[]> {
    const rows = await this.db
      .select()
      .from(pushSubscriptions)
      .where(eq(pushSubscriptions.groupId, groupId));
    return rows.map(toRecord);
  }

  async upsert(record: PushSubscriptionRecord): Promise<void> {
    // L'endpoint est la clé : le même appareil qui se réabonne remplace sa
    // ligne au lieu d'en accumuler une par ouverture de l'application.
    await this.db
      .insert(pushSubscriptions)
      .values({
        groupId: record.groupId,
        memberId: record.memberId,
        endpoint: record.endpoint,
        p256dh: record.p256dh,
        auth: record.auth,
      })
      .onConflictDoUpdate({
        target: [pushSubscriptions.endpoint, pushSubscriptions.groupId],
        set: { memberId: record.memberId, p256dh: record.p256dh, auth: record.auth },
      });
  }

  async remove(endpoint: string): Promise<void> {
    await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.endpoint, endpoint));
  }

  async removeForGroup(groupId: string): Promise<void> {
    await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.groupId, groupId));
  }
}
