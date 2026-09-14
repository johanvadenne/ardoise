import type { SerializedProjections } from '@zero/core';

/**
 * Client-side mirror of the server's period lock (see `@zero/api`'s
 * `period-lock.ts`): checked *before* writing to the outbox, so a locked
 * edit is refused immediately with a clear message instead of silently
 * failing later when `syncGroup` pushes it and the server rejects it —
 * that push failure is easy to miss since it runs in the background.
 */
export function isDateLocked(projections: SerializedProjections, date: string): boolean {
  const periodId = date.slice(0, 7);
  return projections.periods.some((period) => period.periodId === periodId && period.closed);
}
