import { generateEventId, type WireEvent } from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

/** `periodId` is the calendar month, `YYYY-MM` (section 5 of the product doc). */
export async function closePeriod(groupId: string, periodId: string): Promise<void> {
  const event: WireEvent = {
    id: generateEventId(),
    type: 'period.closed',
    clientTs: new Date().toISOString(),
    payload: { v: 1, periodId },
  };
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

/** Leaves a trace by design (section 6.4): reopening is its own event, never an edit of the closure. */
export async function reopenPeriod(groupId: string, periodId: string): Promise<void> {
  const event: WireEvent = {
    id: generateEventId(),
    type: 'period.reopened',
    clientTs: new Date().toISOString(),
    payload: { v: 1, periodId },
  };
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}
