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
      role: invite.role ?? null,
      memberId: invite.memberId ?? null,
    });
  }

  async find(tokenHash: string): Promise<Invite | null> {
    const [row] = await this.db
      .select()
      .from(invites)
      .where(eq(invites.tokenHash, tokenHash))
      .limit(1);
    if (!row) return null;
    return {
      tokenHash: row.tokenHash,
      groupId: row.groupId,
      expiresAt: row.expiresAt.toISOString(),
      // Une colonne nulle veut dire « aucun rôle porté par ce lien », pas
      // « rôle nul » : le champ disparaît plutôt que de valoir null.
      ...(row.role ? { role: row.role as Invite['role'] } : {}),
      ...(row.memberId ? { memberId: row.memberId } : {}),
    };
  }

  async revoke(tokenHash: string): Promise<void> {
    await this.db.delete(invites).where(eq(invites.tokenHash, tokenHash));
  }

  async revokeAllForGroup(groupId: string): Promise<void> {
    await this.db.delete(invites).where(eq(invites.groupId, groupId));
  }
}
