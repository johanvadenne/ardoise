import { randomUUID } from 'node:crypto';
import {
  computeDueRecurringGenerations,
  computeProjections,
  sharesToJSON,
  type WireEvent,
} from '@zero/core';
import { deterministicEventId } from './deterministic-id.js';
import type { EventStore } from './event-store.js';
import { toDomainEvent } from './wire.js';

/**
 * The daily job (Lot 2 "Génération automatique côté serveur, tâche
 * quotidienne"): for every group, generate today's due recurring expenses.
 * Meant to run once a day from a plain OS crontab entry invoking
 * `recurring-cron.js` — see that file — not as an always-on scheduler.
 */
export async function generateDueRecurringExpenses(
  eventStore: EventStore,
  today: Date = new Date(),
): Promise<{ groupId: string; recurringId: string }[]> {
  const dayOfMonth = today.getDate();
  const date = today.toISOString().slice(0, 10);
  const yearMonth = today.toISOString().slice(0, 7);
  const generated: { groupId: string; recurringId: string }[] = [];

  for (const groupId of await eventStore.listGroupIds()) {
    const stored = await eventStore.listAll(groupId);
    const projections = computeProjections(stored.map(toDomainEvent));
    // Le prorata des jours de présence (V1.1, lot B) s'applique ici, à la
    // génération : c'est le seul endroit qui connaît à la fois le modèle, le
    // mois concerné et les dates d'entrée/sortie de chacun.
    const due = computeDueRecurringGenerations(projections.recurringExpenses.values(), dayOfMonth, {
      members: [...projections.members.values()],
      month: yearMonth,
    });

    for (const generation of due) {
      const event: WireEvent = {
        id: deterministicEventId(`recurring:${generation.recurringId}:${yearMonth}`),
        type: 'expense.created',
        clientTs: today.toISOString(),
        payload: {
          v: 1,
          expenseId: randomUUID(),
          label: generation.label,
          date,
          payerId: generation.payerId,
          amount: generation.amount,
          shares: sharesToJSON(generation.shares),
        },
      };
      await eventStore.append(groupId, [event], { deviceId: 'system-recurring' });
      generated.push({ groupId, recurringId: generation.recurringId });
    }
  }

  return generated;
}
