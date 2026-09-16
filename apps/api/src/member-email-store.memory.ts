import type { MemberEmailRecord, MemberEmailStore } from './member-email-store.js';

function key(groupId: string, memberId: string): string {
  return `${groupId}:${memberId}`;
}

export class InMemoryMemberEmailStore implements MemberEmailStore {
  private readonly byMember = new Map<string, MemberEmailRecord>();

  async find(groupId: string, memberId: string): Promise<MemberEmailRecord | null> {
    return this.byMember.get(key(groupId, memberId)) ?? null;
  }

  async listForGroup(groupId: string): Promise<MemberEmailRecord[]> {
    return [...this.byMember.values()].filter((record) => record.groupId === groupId);
  }

  async findByToken(token: string): Promise<MemberEmailRecord | null> {
    return [...this.byMember.values()].find((record) => record.token === token) ?? null;
  }

  async upsert(record: MemberEmailRecord): Promise<void> {
    this.byMember.set(key(record.groupId, record.memberId), record);
  }

  async remove(groupId: string, memberId: string): Promise<void> {
    this.byMember.delete(key(groupId, memberId));
  }

  async removeAllForGroup(groupId: string): Promise<void> {
    for (const [mapKey, record] of this.byMember) {
      if (record.groupId === groupId) this.byMember.delete(mapKey);
    }
  }
}
