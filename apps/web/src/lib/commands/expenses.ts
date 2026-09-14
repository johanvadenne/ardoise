import {
  computeSplit,
  generateEventId,
  money,
  sharesToJSON,
  type MemberId,
  type SplitInput,
  type WireEvent,
} from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

export interface CreateExpenseInput {
  readonly groupId: string;
  readonly label: string;
  /** `YYYY-MM-DD` */
  readonly date: string;
  readonly payerId: MemberId;
  readonly amountCents: number;
  readonly split: SplitInput;
  readonly category?: string;
  /** Set when this expense confirms a variable-amount recurring template for the month. */
  readonly recurringId?: string;
}

export interface UpdateExpenseInput extends CreateExpenseInput {
  readonly expenseId: string;
}

/**
 * Computes the ventilation once, here, and never again: the shares get
 * stored in the event itself (section 6.2 of the product doc) so a later
 * change to the split algorithm can't silently rewrite history.
 */
function buildExpensePayload(input: CreateExpenseInput & { expenseId: string }) {
  const total = money(input.amountCents);
  const shares = computeSplit(total, input.split);

  return {
    v: 1 as const,
    expenseId: input.expenseId,
    label: input.label,
    date: input.date,
    payerId: input.payerId,
    amount: input.amountCents,
    shares: sharesToJSON(shares),
    ...(input.category ? { category: input.category } : {}),
    ...(input.recurringId ? { recurringId: input.recurringId } : {}),
  };
}

/** Enqueues the event locally and replays immediately — "écriture locale immédiate". */
async function enqueueAndRefresh(groupId: string, event: WireEvent): Promise<void> {
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

export async function createExpense(input: CreateExpenseInput): Promise<string> {
  const expenseId = crypto.randomUUID();

  const event: WireEvent = {
    id: generateEventId(),
    type: 'expense.created',
    clientTs: new Date().toISOString(),
    payload: buildExpensePayload({ ...input, expenseId }),
  };

  await enqueueAndRefresh(input.groupId, event);
  return expenseId;
}

export async function updateExpense(input: UpdateExpenseInput): Promise<void> {
  const event: WireEvent = {
    id: generateEventId(),
    type: 'expense.updated',
    clientTs: new Date().toISOString(),
    payload: buildExpensePayload(input),
  };

  await enqueueAndRefresh(input.groupId, event);
}

export async function deleteExpense(groupId: string, expenseId: string): Promise<void> {
  const event: WireEvent = {
    id: generateEventId(),
    type: 'expense.deleted',
    clientTs: new Date().toISOString(),
    payload: { v: 1, expenseId },
  };

  await enqueueAndRefresh(groupId, event);
}
