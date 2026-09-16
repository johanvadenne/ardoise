import { and, eq } from 'drizzle-orm';
import type { Database } from './db/client.js';
import { memberIbans } from './db/schema.js';
import type { MemberIbanRecord, MemberIbanStore } from './member-iban-store.js';

type MemberIbanRow = typeof memberIbans.$inferSelect;

function toRecord(row: MemberIbanRow): MemberIbanRecord {
  return {
    groupId: row.groupId,
    memberId: row.memberId,
    sealedIban: row.sealedIban,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Postgres-backed MemberIbanStore. NOTE: like the other Postgres adapters
 * in this codebase, written against the schema but not exercised against a
 * real Postgres instance in this environment (no Docker/psql available
 * here).
 */
export class PostgresMemberIbanStore implements MemberIbanStore {
  constructor(private readonly db: Database) {}

  async find(groupId: string, memberId: string): Promise<MemberIbanRecord | null> {
    const [row] = await this.db
      .select()
      .from(memberIbans)
      .where(and(eq(memberIbans.groupId, groupId), eq(memberIbans.memberId, memberId)))
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async listForGroup(groupId: string): Promise<MemberIbanRecord[]> {
    const rows = await this.db.select().from(memberIbans).where(eq(memberIbans.groupId, groupId));
    return rows.map(toRecord);
  }

  async upsert(record: MemberIbanRecord): Promise<void> {
    const values = {
      groupId: record.groupId,
      memberId: record.memberId,
      sealedIban: record.sealedIban,
      createdAt: new Date(record.createdAt),
    };
    await this.db
      .insert(memberIbans)
      .values(values)
      .onConflictDoUpdate({
        target: [memberIbans.groupId, memberIbans.memberId],
        set: { sealedIban: values.sealedIban },
      });
  }

  async remove(groupId: string, memberId: string): Promise<void> {
    await this.db
      .delete(memberIbans)
      .where(and(eq(memberIbans.groupId, groupId), eq(memberIbans.memberId, memberId)));
  }

  async removeAllForGroup(groupId: string): Promise<void> {
    await this.db.delete(memberIbans).where(eq(memberIbans.groupId, groupId));
  }
}
