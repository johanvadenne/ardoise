import { eq } from 'drizzle-orm';
import type { Database } from './db/client.js';
import { invites } from './db/schema.js';
import type { Invite, InviteStore } from './invite-store.js';

/**
 * Postgres-backed InviteStore. NOTE: like `PostgresEventStore`, written
 * against the schema but not exercised against a real Postgres instance in
 * this environment (no Docker/psql available here).
 */
export class PostgresInviteStore implements InviteStore {
  constructor(private readonly db: Database) {}

  async create(invite: Invite): Promise<void> {
    await this.db.insert(invites).values({
      tokenHash: invite.tokenHash,
      groupId: invite.groupId,
      expiresAt: new Date(invite.expiresAt),
    });
  }

  async find(tokenHash: string): Promise<Invite | null> {
    const [row] = await this.db
      .select()
      .from(invites)
      .where(eq(invites.tokenHash, tokenHash))
      .limit(1);
    return row ? { tokenHash: row.tokenHash, groupId: row.groupId, expiresAt: row.expiresAt.toISOString() } : null;
  }

  async revoke(tokenHash: string): Promise<void> {
    await this.db.delete(invites).where(eq(invites.tokenHash, tokenHash));
  }

  async revokeAllForGroup(groupId: string): Promise<void> {
    await this.db.delete(invites).where(eq(invites.groupId, groupId));
  }
}
