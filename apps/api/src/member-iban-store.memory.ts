import type { MemberIbanRecord, MemberIbanStore } from './member-iban-store.js';

function key(groupId: string, memberId: string): string {
  return `${groupId}:${memberId}`;
}

export class InMemoryMemberIbanStore implements MemberIbanStore {
  private readonly byMember = new Map<string, MemberIbanRecord>();

  async find(groupId: string, memberId: string): Promise<MemberIbanRecord | null> {
    return this.byMember.get(key(groupId, memberId)) ?? null;
  }

  async listForGroup(groupId: string): Promise<MemberIbanRecord[]> {
    return [...this.byMember.values()].filter((record) => record.groupId === groupId);
  }

  async upsert(record: MemberIbanRecord): Promise<void> {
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
