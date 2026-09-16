import { and, eq } from 'drizzle-orm';
import type { Database } from './db/client.js';
import { memberEmails } from './db/schema.js';
import type { MemberEmailRecord, MemberEmailStore } from './member-email-store.js';

type MemberEmailRow = typeof memberEmails.$inferSelect;

function toRecord(row: MemberEmailRow): MemberEmailRecord {
  return {
    groupId: row.groupId,
    memberId: row.memberId,
    email: row.email,
    token: row.token,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Postgres-backed MemberEmailStore. NOTE: like the other Postgres adapters
 * in this codebase, written against the schema but not exercised against a
 * real Postgres instance in this environment (no Docker/psql available
 * here).
 */
export class PostgresMemberEmailStore implements MemberEmailStore {
  constructor(private readonly db: Database) {}

  async find(groupId: string, memberId: string): Promise<MemberEmailRecord | null> {
    const [row] = await this.db
      .select()
      .from(memberEmails)
      .where(and(eq(memberEmails.groupId, groupId), eq(memberEmails.memberId, memberId)))
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async listForGroup(groupId: string): Promise<MemberEmailRecord[]> {
    const rows = await this.db
      .select()
      .from(memberEmails)
      .where(eq(memberEmails.groupId, groupId));
    return rows.map(toRecord);
  }

  async findByToken(token: string): Promise<MemberEmailRecord | null> {
    const [row] = await this.db
      .select()
      .from(memberEmails)
      .where(eq(memberEmails.token, token))
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async upsert(record: MemberEmailRecord): Promise<void> {
    const values = {
      groupId: record.groupId,
      memberId: record.memberId,
      email: record.email,
      token: record.token,
      createdAt: new Date(record.createdAt),
    };
    await this.db
      .insert(memberEmails)
      .values(values)
      .onConflictDoUpdate({
        target: [memberEmails.groupId, memberEmails.memberId],
        set: { email: values.email, token: values.token },
      });
  }

  async remove(groupId: string, memberId: string): Promise<void> {
    await this.db
      .delete(memberEmails)
      .where(and(eq(memberEmails.groupId, groupId), eq(memberEmails.memberId, memberId)));
  }

  async removeAllForGroup(groupId: string): Promise<void> {
    await this.db.delete(memberEmails).where(eq(memberEmails.groupId, groupId));
  }
}
