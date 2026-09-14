import type { IncomingEvent, StoredEvent } from './wire.js';

export interface AppendResult {
  readonly id: string;
  readonly seq: number;
}

/**
 * Ports-and-adapters boundary around the event journal, so the Hono routes
 * — and their tests — never depend on Postgres being reachable.
 */
export interface EventStore {
  /**
   * Appends a batch of events for a group. Idempotent per event `id`: an
   * `id` already seen for this group is skipped and its original `seq`
   * returned, never re-applied and never double-counted.
   */
  append(
    groupId: string,
    events: readonly IncomingEvent[],
    context: { deviceId: string },
  ): Promise<AppendResult[]>;

  /** Every event for the group with `seq` strictly greater than `since`. */
  listSince(groupId: string, since: number): Promise<StoredEvent[]>;

  /** All events for the group, in order — the basis for a fresh snapshot. */
  listAll(groupId: string): Promise<StoredEvent[]>;

  /** Every distinct group with at least one event — what the daily recurring-expense job iterates over. */
  listGroupIds(): Promise<string[]>;

  /**
   * Erases every event for the group, permanently. The one deliberate
   * exception to "never delete from the journal" (section 6.5): a full
   * group deletion is a real GDPR erasure request, not an in-group edit —
   * there's nothing left to reconstruct history from once the group itself
   * is gone.
   */
  deleteGroup(groupId: string): Promise<void>;
}
