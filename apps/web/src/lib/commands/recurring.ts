import {
  generateEventId,
  generateId,
  splitInputFromJSON,
  splitInputToJSON,
  type MemberId,
  type SplitInput,
  type WireEvent,
} from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { loadCachedProjections, replayGroup } from '../replay.js';

export interface RecurringInput {
  readonly label: string;
  readonly payerId: MemberId;
  /** `null` for a variable amount — see `@zero/core`'s `computeDueRecurringGenerations` for why that's never auto-generated. */
  readonly amountCents: number | null;
  readonly dayOfMonth: number;
  readonly split: SplitInput;
}

export interface RecurringUpdateInput extends RecurringInput {
  readonly suspended: boolean;
}

async function enqueueAndRefresh(groupId: string, event: WireEvent): Promise<void> {
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

export async function createRecurring(groupId: string, input: RecurringInput): Promise<string> {
  const recurringId = generateId();
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'recurring.created',
    clientTs: new Date().toISOString(),
    payload: {
      v: 1,
      recurringId,
      label: input.label,
      payerId: input.payerId,
      amount: input.amountCents,
      dayOfMonth: input.dayOfMonth,
      split: splitInputToJSON(input.split),
    },
  });
  return recurringId;
}

export async function updateRecurring(
  groupId: string,
  recurringId: string,
  input: RecurringUpdateInput,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'recurring.updated',
    clientTs: new Date().toISOString(),
    payload: {
      v: 1,
      recurringId,
      label: input.label,
      payerId: input.payerId,
      amount: input.amountCents,
      dayOfMonth: input.dayOfMonth,
      split: splitInputToJSON(input.split),
      suspended: input.suspended,
    },
  });
}

export async function setRecurringSuspended(
  groupId: string,
  recurringId: string,
  suspended: boolean,
): Promise<void> {
  const cached = await loadCachedProjections(groupId);
  const current = cached?.recurringExpenses.find((r) => r.recurringId === recurringId);
  if (!current) throw new Error(`Unknown recurring template: ${recurringId}`);

  await updateRecurring(groupId, recurringId, {
    label: current.label,
    payerId: current.payerId,
    amountCents: current.amount,
    dayOfMonth: current.dayOfMonth,
    split: splitInputFromJSON(current.split),
    suspended,
  });
}

export async function deleteRecurring(groupId: string, recurringId: string): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'recurring.deleted',
    clientTs: new Date().toISOString(),
    payload: { v: 1, recurringId },
  });
}
