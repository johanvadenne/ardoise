import type { AppendResult, EventStore } from './event-store.js';
import type { IncomingEvent, StoredEvent } from './wire.js';

/**
 * A process-local EventStore, used in tests and local development without
 * Docker/Postgres running. Mirrors exactly the idempotency and ordering
 * contract the Postgres-backed store must uphold.
 */
export class InMemoryEventStore implements EventStore {
  private readonly byGroup = new Map<string, StoredEvent[]>();
  private readonly seenIds = new Map<string, Map<string, number>>();
  private nextSeq = 1;

  async append(
    groupId: string,
    events: readonly IncomingEvent[],
    context: { deviceId: string },
  ): Promise<AppendResult[]> {
    const groupEvents = this.byGroup.get(groupId) ?? [];
    const groupSeenIds = this.seenIds.get(groupId) ?? new Map<string, number>();
    const results: AppendResult[] = [];

    for (const event of events) {
      const existingSeq = groupSeenIds.get(event.id);
      if (existingSeq !== undefined) {
        results.push({ id: event.id, seq: existingSeq });
        continue;
      }

      const seq = this.nextSeq++;
      groupEvents.push({
        ...event,
        groupId,
        seq,
        deviceId: context.deviceId,
        serverTs: new Date().toISOString(),
      });
      groupSeenIds.set(event.id, seq);
      results.push({ id: event.id, seq });
    }

    this.byGroup.set(groupId, groupEvents);
    this.seenIds.set(groupId, groupSeenIds);
    return results;
  }

  async listSince(groupId: string, since: number): Promise<StoredEvent[]> {
    const groupEvents = this.byGroup.get(groupId) ?? [];
    return groupEvents.filter((event) => event.seq > since);
  }

  async listAll(groupId: string): Promise<StoredEvent[]> {
    return this.byGroup.get(groupId) ?? [];
  }

  async listGroupIds(): Promise<string[]> {
    return [...this.byGroup.keys()];
  }

  async deleteGroup(groupId: string): Promise<void> {
    this.byGroup.delete(groupId);
    this.seenIds.delete(groupId);
  }
}
