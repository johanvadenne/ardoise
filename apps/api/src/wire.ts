import { z } from 'zod';
import type { SplitInputJSON, WireEvent } from '@zero/core';

export { toDomainEvent } from '@zero/core';
export type { StoredWireEvent as StoredEvent } from '@zero/core';

const uuid = z.string().uuid();
const cents = z.number().int();
const shares = z.record(z.string(), cents);

const splitInputSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('equal'), memberIds: z.array(uuid).min(1) }),
  z.object({ mode: z.literal('weighted'), weights: z.record(z.string(), z.number()) }),
  z.object({ mode: z.literal('percentage'), percentages: z.record(z.string(), z.number()) }),
  z.object({ mode: z.literal('fixed'), amounts: shares }),
]) satisfies z.ZodType<SplitInputJSON>;

function envelope<Type extends string, Payload extends z.ZodRawShape>(
  type: Type,
  payload: Payload,
) {
  return z.object({
    id: uuid,
    type: z.literal(type),
    clientTs: z.string().datetime(),
    actorMemberId: uuid.optional(),
    deviceId: uuid.optional(),
    payload: z.object(payload),
  });
}

/**
 * Validates untrusted input into `@zero/core`'s `WireEvent` shape. Kept as
 * its own union (rather than generated from `WireEvent`) because Zod has no
 * way to derive a validator from a TypeScript type — the `satisfies` clause
 * below is what keeps the two from drifting.
 */
export const incomingEventSchema = z.discriminatedUnion('type', [
  envelope('group.created', { v: z.literal(1), groupId: uuid, name: z.string().min(1), currency: z.string().length(3) }),
  envelope('group.updated', {
    v: z.literal(1),
    groupId: uuid,
    name: z.string().min(1).optional(),
    defaultSplitProfileId: uuid.optional(),
  }),

  envelope('member.added', { v: z.literal(1), memberId: uuid, name: z.string().min(1) }),
  envelope('member.updated', { v: z.literal(1), memberId: uuid, name: z.string().min(1) }),
  envelope('member.removed', { v: z.literal(1), memberId: uuid }),

  envelope('device.linked', { v: z.literal(1), deviceId: uuid, memberId: uuid }),

  envelope('expense.created', {
    v: z.literal(1),
    expenseId: uuid,
    label: z.string().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    payerId: uuid,
    amount: cents,
    shares,
    category: z.string().min(1).optional(),
    recurringId: uuid.optional(),
  }),
  envelope('expense.updated', {
    v: z.literal(1),
    expenseId: uuid,
    label: z.string().min(1),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    payerId: uuid,
    amount: cents,
    shares,
    category: z.string().min(1).optional(),
    recurringId: uuid.optional(),
  }),
  envelope('expense.deleted', { v: z.literal(1), expenseId: uuid }),

  envelope('settlement.created', {
    v: z.literal(1),
    settlementId: uuid,
    fromMemberId: uuid,
    toMemberId: uuid,
    amount: cents,
  }),
  envelope('settlement.deleted', { v: z.literal(1), settlementId: uuid }),

  envelope('recurring.created', {
    v: z.literal(1),
    recurringId: uuid,
    label: z.string().min(1),
    payerId: uuid,
    amount: cents.nullable(),
    dayOfMonth: z.number().int().min(1).max(28),
    split: splitInputSchema,
  }),
  envelope('recurring.updated', {
    v: z.literal(1),
    recurringId: uuid,
    label: z.string().min(1),
    payerId: uuid,
    amount: cents.nullable(),
    dayOfMonth: z.number().int().min(1).max(28),
    split: splitInputSchema,
    suspended: z.boolean(),
  }),
  envelope('recurring.deleted', { v: z.literal(1), recurringId: uuid }),

  envelope('split_profile.created', { v: z.literal(1), profileId: uuid, name: z.string().min(1), definition: splitInputSchema }),
  envelope('split_profile.updated', { v: z.literal(1), profileId: uuid, name: z.string().min(1), definition: splitInputSchema }),
  envelope('split_profile.deleted', { v: z.literal(1), profileId: uuid }),

  envelope('attachment.added', { v: z.literal(1), attachmentId: uuid, expenseId: uuid, storageKey: z.string().min(1) }),
  envelope('attachment.removed', { v: z.literal(1), attachmentId: uuid }),

  // "Par défaut un mois calendaire" (product doc, section 5): the id is the
  // human-readable YYYY-MM, not a UUID — no V1 period is anything else.
  envelope('period.closed', { v: z.literal(1), periodId: z.string().regex(/^\d{4}-\d{2}$/) }),
  envelope('period.reopened', { v: z.literal(1), periodId: z.string().regex(/^\d{4}-\d{2}$/) }),
]) satisfies z.ZodType<WireEvent>;

export type IncomingEvent = WireEvent;
