import type { SubscriptionRecord, SubscriptionStore } from './subscription-store.js';

export class InMemorySubscriptionStore implements SubscriptionStore {
  private readonly byGroupId = new Map<string, SubscriptionRecord>();

  async find(groupId: string): Promise<SubscriptionRecord | null> {
    return this.byGroupId.get(groupId) ?? null;
  }

  async upsert(record: SubscriptionRecord): Promise<void> {
    this.byGroupId.set(record.groupId, record);
  }

  async delete(groupId: string): Promise<void> {
    this.byGroupId.delete(groupId);
  }

  async listAll(): Promise<SubscriptionRecord[]> {
    return [...this.byGroupId.values()];
  }
}
