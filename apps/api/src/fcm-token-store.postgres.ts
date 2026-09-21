import { eq } from 'drizzle-orm';
import type { Database } from './db/client.js';
import { fcmTokens } from './db/schema.js';
import type { FcmTokenRecord, FcmTokenStore } from './fcm-token-store.js';

type FcmTokenRow = typeof fcmTokens.$inferSelect;

function toRecord(row: FcmTokenRow): FcmTokenRecord {
  return {
    groupId: row.groupId,
    memberId: row.memberId,
    token: row.token,
    createdAt: row.createdAt.toISOString(),
  };
}

export class PostgresFcmTokenStore implements FcmTokenStore {
  constructor(private readonly db: Database) {}

  async listForGroup(groupId: string): Promise<FcmTokenRecord[]> {
    const rows = await this.db.select().from(fcmTokens).where(eq(fcmTokens.groupId, groupId));
    return rows.map(toRecord);
  }

  async upsert(record: FcmTokenRecord): Promise<void> {
    // Le jeton est la clé : le même appareil qui se réabonne remplace sa
    // ligne au lieu d'en accumuler une par ouverture de l'application.
    await this.db
      .insert(fcmTokens)
      .values({ groupId: record.groupId, memberId: record.memberId, token: record.token })
      .onConflictDoUpdate({
        target: [fcmTokens.token, fcmTokens.groupId],
        set: { memberId: record.memberId },
      });
  }

  async remove(token: string): Promise<void> {
    await this.db.delete(fcmTokens).where(eq(fcmTokens.token, token));
  }

  async removeForGroup(groupId: string): Promise<void> {
    await this.db.delete(fcmTokens).where(eq(fcmTokens.groupId, groupId));
  }
}
