import type { PushSubscriptionRecord, PushSubscriptionStore } from './push-subscription-store.js';

export class InMemoryPushSubscriptionStore implements PushSubscriptionStore {
  private readonly byEndpoint = new Map<string, PushSubscriptionRecord>();

  async listForGroup(groupId: string): Promise<PushSubscriptionRecord[]> {
    return [...this.byEndpoint.values()].filter((record) => record.groupId === groupId);
  }

  async upsert(record: PushSubscriptionRecord): Promise<void> {
    this.byEndpoint.set(record.endpoint, record);
  }

  async remove(endpoint: string): Promise<void> {
    this.byEndpoint.delete(endpoint);
  }

  async removeForGroup(groupId: string): Promise<void> {
    for (const [endpoint, record] of this.byEndpoint) {
      if (record.groupId === groupId) this.byEndpoint.delete(endpoint);
    }
  }
}
