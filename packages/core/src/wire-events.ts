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

/**
 * `ForeignAmount` sur le fil (V2, lot B2). Identique au type du domaine : il ne
 * contient ni `Map` ni `Money`, donc rien à convertir dans un sens ou l'autre.
 */
export interface WireForeignAmount {
  readonly currency: string;
  readonly amount: number;
  readonly rate: number;
  readonly rateSource: 'reference' | 'manual';
  readonly rateAsOf?: string | undefined;
}

export type WireEvent =
  | WireEnvelope<
      'group.created',
      { v: 1; groupId: string; name: string; currency: string; kind?: string | undefined }
    >
  | WireEnvelope<
      'group.updated',
      {
        v: 1;
        groupId: string;
        name?: string | undefined;
        defaultSplitProfileId?: string | undefined;
        mergeLoansIntoBalance?: boolean | undefined;
        mileageRateCents?: number | undefined;
        kind?: string | undefined;
      }
    >
  | WireEnvelope<
      'member.added',
      { v: 1; memberId: string; name: string; effectiveDate?: string | undefined }
    >
  | WireEnvelope<'member.updated', { v: 1; memberId: string; name: string }>
  | WireEnvelope<'member.removed', { v: 1; memberId: string; effectiveDate?: string | undefined }>
  | WireEnvelope<'member.joined', { v: 1; memberId: string; effectiveDate: string }>
  | WireEnvelope<'member.left', { v: 1; memberId: string; effectiveDate: string }>
  | WireEnvelope<'member.rejoined', { v: 1; memberId: string; effectiveDate: string }>
  | WireEnvelope<
      'member.weight_set',
      { v: 1; memberId: string; weight: number; effectiveDate: string }
    >
  | WireEnvelope<
      'member.role_set',
      { v: 1; memberId: string; role: 'admin' | 'contributor' | 'reader' }
    >
  | WireEnvelope<'device.revoked', { v: 1; deviceId: string }>
  | WireEnvelope<
      'group.categories_updated',
      {
        v: 1;
        groupId: string;
        custom: readonly { id: string; emoji: string; label: string }[];
        disabled: readonly string[];
      }
    >
  | WireEnvelope<
      'fund_call.created' | 'fund_call.updated',
      {
        v: 1;
        fundCallId: string;
        label: string;
        collectorId: string;
        amount: number;
        shares: Record<string, number>;
        dueDate: string;
        expectedOn?: string | undefined;
        note?: string | undefined;
      }
    >
  | WireEnvelope<
      'fund_call.contributed',
      { v: 1; fundCallId: string; memberId: string; amount: number; date: string }
    >
  | WireEnvelope<'fund_call.converted', { v: 1; fundCallId: string; expenseId: string }>
  | WireEnvelope<
      'fund_call.cancelled',
      { v: 1; fundCallId: string; reason?: string | undefined }
    >
  | WireEnvelope<
      'contribution.proposed',
      {
        v: 1;
        contributionId: string;
        memberId: string;
        kind: 'mileage' | 'valued';
        label: string;
        date: string;
        amount: number;
        shares: Record<string, number>;
        mileage?: { distanceKm: number; ratePerKmCents: number } | undefined;
        note?: string | undefined;
      }
    >
  | WireEnvelope<'contribution.accepted', { v: 1; contributionId: string; memberId: string }>
  | WireEnvelope<
      'contribution.rejected',
      { v: 1; contributionId: string; memberId: string; reason?: string | undefined }
    >
  | WireEnvelope<'contribution.withdrawn', { v: 1; contributionId: string }>
  | WireEnvelope<
      'member.notification_prefs_updated',
      { v: 1; memberId: string; level: 'all' | 'closures' | 'none' }
    >
  | WireEnvelope<
      'loan.created',
      {
        v: 1;
        loanId: string;
        lenderId: string;
        borrowerId: string;
        amount: number;
        date: string;
        note?: string | undefined;
        dueDate?: string | undefined;
      }
    >
  | WireEnvelope<
      'loan.updated',
      {
        v: 1;
        loanId: string;
        amount: number;
        date: string;
        note?: string | undefined;
        dueDate?: string | undefined;
      }
    >
  | WireEnvelope<'loan.repaid', { v: 1; loanId: string; amount: number; date: string }>
  | WireEnvelope<'loan.cancelled', { v: 1; loanId: string }>
  | WireEnvelope<
      'deposit.paid',
      { v: 1; depositId: string; memberId: string; amount: number; date: string }
    >
  | WireEnvelope<
      'deposit.refunded',
      { v: 1; depositId: string; amount: number; date: string; reason?: string | undefined }
    >
  | WireEnvelope<'device.linked', { v: 1; deviceId: string; memberId: string }>
  | WireEnvelope<
      'expense.created',
      | {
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
      | {
          v: 2;
          expenseId: string;
          label: string;
          date: string;
          /** Les avances : la somme vaut exactement `amount`. */
          payers: Record<string, number>;
          amount: number;
          shares: Record<string, number>;
          category?: string | undefined;
          recurringId?: string | undefined;
        }
      | {
          v: 3;
          expenseId: string;
          label: string;
          date: string;
          payers: Record<string, number>;
          /** Déjà converti dans la devise du groupe. */
          amount: number;
          shares: Record<string, number>;
          category?: string | undefined;
          recurringId?: string | undefined;
          original: WireForeignAmount;
        }
    >
  | WireEnvelope<
      'expense.updated',
      | {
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
      | {
          v: 2;
          expenseId: string;
          label: string;
          date: string;
          /** Les avances : la somme vaut exactement `amount`. */
          payers: Record<string, number>;
          amount: number;
          shares: Record<string, number>;
          category?: string | undefined;
          recurringId?: string | undefined;
        }
      | {
          v: 3;
          expenseId: string;
          label: string;
          date: string;
          payers: Record<string, number>;
          amount: number;
          shares: Record<string, number>;
          category?: string | undefined;
          recurringId?: string | undefined;
          original: WireForeignAmount;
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
      // Les trois versions traversent ici. La v1 n'a pas d'avances à convertir,
      // et `original` (v3) est déjà une structure JSON plate : il se recopie tel
      // quel, ce qui est tout l'intérêt de n'y avoir mis ni Map ni Money.
      return {
        type: event.type,
        seq: event.seq,
        payload: {
          ...event.payload,
          amount: money(event.payload.amount),
          shares: sharesFromJSON(event.payload.shares),
          ...(event.payload.v === 2 || event.payload.v === 3
            ? { payers: sharesFromJSON(event.payload.payers) }
            : {}),
        },
      } as DomainEvent;

    case 'fund_call.created':
    case 'fund_call.updated':
      return {
        type: event.type,
        seq: event.seq,
        payload: {
          ...event.payload,
          amount: money(event.payload.amount),
          shares: sharesFromJSON(event.payload.shares),
        },
      } as DomainEvent;

    case 'fund_call.contributed':
      return {
        type: event.type,
        seq: event.seq,
        payload: { ...event.payload, amount: money(event.payload.amount) },
      } as DomainEvent;

    case 'contribution.proposed':
      // Seule la proposition porte de l'argent ; accepter, refuser ou retirer
      // n'en porte pas et retombe dans le cas général plus bas.
      return {
        type: event.type,
        seq: event.seq,
        payload: {
          ...event.payload,
          amount: money(event.payload.amount),
          shares: sharesFromJSON(event.payload.shares),
        },
      } as DomainEvent;

    case 'loan.created':
    case 'loan.updated':
    case 'loan.repaid':
      return {
        type: event.type,
        seq: event.seq,
        payload: { ...event.payload, amount: money(event.payload.amount) },
      } as DomainEvent;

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
