import type { Money } from './money.js';
import type { MemberId, SplitInput } from './split.js';

/**
 * Once published, an event type's payload shape is never changed or removed.
 * Evolutions add a new event type, or a new optional field guarded by `v`.
 */
export interface GroupCreatedPayload {
  readonly v: 1;
  readonly groupId: string;
  readonly name: string;
  readonly currency: string;
}

/** A partial update: only the fields present are changed. */
export interface GroupUpdatedPayload {
  readonly v: 1;
  readonly groupId: string;
  readonly name?: string | undefined;
  readonly defaultSplitProfileId?: string | undefined;
}

export interface MemberUpdatedPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  readonly name: string;
}

export interface DeviceLinkedPayload {
  readonly v: 1;
  readonly deviceId: string;
  readonly memberId: MemberId;
}

export interface ExpenseCreatedPayload {
  readonly v: 1;
  readonly expenseId: string;
  readonly label: string;
  /** Calendar date the expense applies to, `YYYY-MM-DD` — not the event's own timestamp. */
  readonly date: string;
  readonly payerId: MemberId;
  readonly amount: Money;
  /** The computed ventilation, stored once and never recalculated. */
  readonly shares: ReadonlyMap<MemberId, Money>;
  /** First to go if the schedule slips (section 3 of the roadmap). */
  readonly category?: string | undefined;
  /** Set when this expense confirms a variable-amount recurring template for the month. */
  readonly recurringId?: string | undefined;
}

export interface ExpenseUpdatedPayload {
  readonly v: 1;
  readonly expenseId: string;
  readonly label: string;
  readonly date: string;
  readonly payerId: MemberId;
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly category?: string | undefined;
  readonly recurringId?: string | undefined;
}

export interface ExpenseDeletedPayload {
  readonly v: 1;
  readonly expenseId: string;
}

export interface SettlementCreatedPayload {
  readonly v: 1;
  readonly settlementId: string;
  /** The member who paid the reimbursement. */
  readonly fromMemberId: MemberId;
  /** The member who received it. */
  readonly toMemberId: MemberId;
  readonly amount: Money;
}

export interface SettlementDeletedPayload {
  readonly v: 1;
  readonly settlementId: string;
}

export interface MemberAddedPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  readonly name: string;
}

export interface MemberRemovedPayload {
  readonly v: 1;
  readonly memberId: MemberId;
}

export interface RecurringExpenseCreatedPayload {
  readonly v: 1;
  readonly recurringId: string;
  readonly label: string;
  readonly payerId: MemberId;
  /** Null for a variable amount: confirmed at generation time each month. */
  readonly amount: Money | null;
  /** Day of month the expense is generated on, 1-28 to stay valid every month. */
  readonly dayOfMonth: number;
  readonly split: SplitInput;
}

export interface RecurringExpenseUpdatedPayload {
  readonly v: 1;
  readonly recurringId: string;
  readonly label: string;
  readonly payerId: MemberId;
  readonly amount: Money | null;
  readonly dayOfMonth: number;
  readonly split: SplitInput;
  readonly suspended: boolean;
}

export interface RecurringExpenseDeletedPayload {
  readonly v: 1;
  readonly recurringId: string;
}

export interface SplitProfileCreatedPayload {
  readonly v: 1;
  readonly profileId: string;
  readonly name: string;
  readonly definition: SplitInput;
}

export interface SplitProfileUpdatedPayload {
  readonly v: 1;
  readonly profileId: string;
  readonly name: string;
  readonly definition: SplitInput;
}

export interface SplitProfileDeletedPayload {
  readonly v: 1;
  readonly profileId: string;
}

export interface AttachmentAddedPayload {
  readonly v: 1;
  readonly attachmentId: string;
  readonly expenseId: string;
  readonly storageKey: string;
}

export interface AttachmentRemovedPayload {
  readonly v: 1;
  readonly attachmentId: string;
}

export interface PeriodClosedPayload {
  readonly v: 1;
  readonly periodId: string;
}

export interface PeriodReopenedPayload {
  readonly v: 1;
  readonly periodId: string;
}

interface EventEnvelope<Type extends string, Payload> {
  readonly type: Type;
  /** Server-assigned order of truth. */
  readonly seq: number;
  readonly payload: Payload;
}

export type DomainEvent =
  | EventEnvelope<'group.created', GroupCreatedPayload>
  | EventEnvelope<'group.updated', GroupUpdatedPayload>
  | EventEnvelope<'member.added', MemberAddedPayload>
  | EventEnvelope<'member.updated', MemberUpdatedPayload>
  | EventEnvelope<'member.removed', MemberRemovedPayload>
  | EventEnvelope<'device.linked', DeviceLinkedPayload>
  | EventEnvelope<'expense.created', ExpenseCreatedPayload>
  | EventEnvelope<'expense.updated', ExpenseUpdatedPayload>
  | EventEnvelope<'expense.deleted', ExpenseDeletedPayload>
  | EventEnvelope<'settlement.created', SettlementCreatedPayload>
  | EventEnvelope<'settlement.deleted', SettlementDeletedPayload>
  | EventEnvelope<'recurring.created', RecurringExpenseCreatedPayload>
  | EventEnvelope<'recurring.updated', RecurringExpenseUpdatedPayload>
  | EventEnvelope<'recurring.deleted', RecurringExpenseDeletedPayload>
  | EventEnvelope<'split_profile.created', SplitProfileCreatedPayload>
  | EventEnvelope<'split_profile.updated', SplitProfileUpdatedPayload>
  | EventEnvelope<'split_profile.deleted', SplitProfileDeletedPayload>
  | EventEnvelope<'attachment.added', AttachmentAddedPayload>
  | EventEnvelope<'attachment.removed', AttachmentRemovedPayload>
  | EventEnvelope<'period.closed', PeriodClosedPayload>
  | EventEnvelope<'period.reopened', PeriodReopenedPayload>;

export type DomainEventType = DomainEvent['type'];

export function byAscendingSeq(events: readonly DomainEvent[]): DomainEvent[] {
  return [...events].sort((a, b) => a.seq - b.seq);
}
