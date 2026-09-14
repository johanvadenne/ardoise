import type { Invite, InviteStore } from './invite-store.js';

export class InMemoryInviteStore implements InviteStore {
  private readonly byHash = new Map<string, Invite>();

  async create(invite: Invite): Promise<void> {
    this.byHash.set(invite.tokenHash, invite);
  }

  async find(tokenHash: string): Promise<Invite | null> {
    return this.byHash.get(tokenHash) ?? null;
  }

  async revoke(tokenHash: string): Promise<void> {
    this.byHash.delete(tokenHash);
  }

  async revokeAllForGroup(groupId: string): Promise<void> {
    for (const [tokenHash, invite] of this.byHash) {
      if (invite.groupId === groupId) this.byHash.delete(tokenHash);
    }
  }
}
