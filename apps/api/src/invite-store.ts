export interface Invite {
  readonly tokenHash: string;
  readonly groupId: string;
  readonly expiresAt: string;
}

/**
 * Invites live outside the event journal (section 10.3): a hashed token,
 * the group it opens, an expiry. Ports-and-adapters boundary, same
 * reasoning as `EventStore` — routes and their tests never depend on
 * Postgres being reachable.
 */
export interface InviteStore {
  create(invite: Invite): Promise<void>;
  find(tokenHash: string): Promise<Invite | null>;
  revoke(tokenHash: string): Promise<void>;
  /** Part of a full group deletion — an orphaned invite must not keep working after its group is gone. */
  revokeAllForGroup(groupId: string): Promise<void>;
}
