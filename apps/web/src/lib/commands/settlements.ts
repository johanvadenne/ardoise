import { generateEventId,
  generateId, money, type WireEvent } from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

export async function recordSettlement(
  groupId: string,
  fromMemberId: string,
  toMemberId: string,
  amountCents: number,
): Promise<void> {
  const amount = money(amountCents);
  if (amount <= 0) {
    throw new RangeError(`A settlement amount must be positive, got ${amountCents}`);
  }

  const event: WireEvent = {
    id: generateEventId(),
    type: 'settlement.created',
    clientTs: new Date().toISOString(),
    payload: { v: 1, settlementId: generateId(), fromMemberId, toMemberId, amount: amountCents },
  };

  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}
