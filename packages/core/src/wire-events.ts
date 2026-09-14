import { money } from './money.js';
import { sharesFromJSON, splitInputFromJSON, type SplitInputJSON } from './serialization.js';
import type { DomainEvent } from './events.js';

/**
 * The JSON-safe shape of one event as it travels over the wire (client <->
 * API) and sits in the `events.payload` JSONB column — `Map` fields become
 * plain objects. Shared by `@zero/api` and `@zero/web` so the two never
 * drift: the client replays its local journal with the exact same
 * conversion the server uses to build a snapshot.
 */
export interface WireEnvelope<Type extends string, Payload> {
  readonly id: string;
  readonly type: Type;
  readonly clientTs: string;
  readonly actorMemberId?: string | undefined;
  readonly deviceId?: string | undefined;
  readonly payload: Payload;
}

export type WireEvent =
  | WireEnvelope<'group.created', { v: 1; groupId: string; name: string; currency: string }>
  | WireEnvelope<
      'group.updated',
      { v: 1; groupId: string; name?: string | undefined; defaultSplitProfileId?: string | undefined }
    >
  | WireEnvelope<'member.added', { v: 1; memberId: string; name: string }>
  | WireEnvelope<'member.updated', { v: 1; memberId: string; name: string }>
  | WireEnvelope<'member.removed', { v: 1; memberId: string }>
  | WireEnvelope<'device.linked', { v: 1; deviceId: string; memberId: string }>
  | WireEnvelope<
      'expense.created',
      {
        v: 1;
        expenseId: string;
        label: string;
        date: string;
        payerId: string;
        amount: number;
        shares: Record<string, number>;
        category?: string | undefined;
        recurringId?: string | undefined;
      }
    >
  | WireEnvelope<
      'expense.updated',
      {
        v: 1;
        expenseId: string;
        label: string;
        date: string;
        payerId: string;
        amount: number;
        shares: Record<string, number>;
        category?: string | undefined;
        recurringId?: string | undefined;
      }
    >
  | WireEnvelope<'expense.deleted', { v: 1; expenseId: string }>
  | WireEnvelope<
      'settlement.created',
      { v: 1; settlementId: string; fromMemberId: string; toMemberId: string; amount: number }
    >
  | WireEnvelope<'settlement.deleted', { v: 1; settlementId: string }>
  | WireEnvelope<
      'recurring.created',
      {
        v: 1;
        recurringId: string;
        label: string;
        payerId: string;
        amount: number | null;
        dayOfMonth: number;
        split: SplitInputJSON;
      }
    >
  | WireEnvelope<
      'recurring.updated',
      {
        v: 1;
        recurringId: string;
        label: string;
        payerId: string;
        amount: number | null;
        dayOfMonth: number;
        split: SplitInputJSON;
        suspended: boolean;
      }
    >
  | WireEnvelope<'recurring.deleted', { v: 1; recurringId: string }>
  | WireEnvelope<
      'split_profile.created',
      { v: 1; profileId: string; name: string; definition: SplitInputJSON }
    >
  | WireEnvelope<
      'split_profile.updated',
      { v: 1; profileId: string; name: string; definition: SplitInputJSON }
    >
  | WireEnvelope<'split_profile.deleted', { v: 1; profileId: string }>
  | WireEnvelope<
      'attachment.added',
      { v: 1; attachmentId: string; expenseId: string; storageKey: string }
    >
  | WireEnvelope<'attachment.removed', { v: 1; attachmentId: string }>
  | WireEnvelope<'period.closed', { v: 1; periodId: string }>
  | WireEnvelope<'period.reopened', { v: 1; periodId: string }>;

/**
 * A wire event, plus what only the server ever assigns. Intersecting
 * `WireEvent` (rather than re-declaring `type`/`payload` as their own
 * flattened unions) is what keeps this a discriminated union: it's the only
 * way `event.type` narrows `event.payload` in `toDomainEvent` below.
 */
export type StoredWireEvent = WireEvent & {
  readonly groupId: string;
  readonly seq: number;
  readonly serverTs: string;
};

/**
 * Converts a stored (JSON-safe) event into the `Map`-bearing shape this
 * package's replay functions (`computeBalances`, `computeProjections`, ...)
 * expect. This is the only place that conversion happens on the read path,
 * for both the API and the client's local replay engine.
 */
export function toDomainEvent(event: StoredWireEvent): DomainEvent {
  switch (event.type) {
    case 'expense.created':
    case 'expense.updated':
      return {
        type: event.type,
        seq: event.seq,
        payload: {
          ...event.payload,
          amount: money(event.payload.amount),
          shares: sharesFromJSON(event.payload.shares),
        },
      };

    case 'settlement.created':
      return {
        type: event.type,
        seq: event.seq,
        payload: { ...event.payload, amount: money(event.payload.amount) },
      };

    case 'recurring.created':
      return {
        type: event.type,
        seq: event.seq,
        payload: {
          ...event.payload,
          amount: event.payload.amount === null ? null : money(event.payload.amount),
          split: splitInputFromJSON(event.payload.split),
        },
      };

    case 'recurring.updated':
      return {
        type: event.type,
        seq: event.seq,
        payload: {
          ...event.payload,
          amount: event.payload.amount === null ? null : money(event.payload.amount),
          split: splitInputFromJSON(event.payload.split),
        },
      };

    case 'split_profile.created':
    case 'split_profile.updated':
      return {
        type: event.type,
        seq: event.seq,
        payload: { ...event.payload, definition: splitInputFromJSON(event.payload.definition) },
      };

    default:
      // Every remaining event type carries only plain strings/numbers/booleans:
      // its wire shape and its @zero/core payload shape are identical.
      return { type: event.type, seq: event.seq, payload: event.payload } as DomainEvent;
  }
}
