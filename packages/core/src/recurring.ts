import { computeSplit } from './split.js';
import type { Money } from './money.js';
import type { ExpenseProjection, RecurringExpenseProjection } from './projections.js';
import type { MemberId, SplitInput } from './split.js';

export interface DueRecurringGeneration {
  readonly recurringId: string;
  readonly label: string;
  readonly payerId: MemberId;
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
}

/**
 * Which recurring templates should generate an expense today, and the
 * ventilation to generate it with. Pure and I/O-free: the daily job (Lot 2
 * "Génération automatique côté serveur") supplies `dayOfMonth` and persists
 * the result — this only decides what's due.
 *
 * A variable-amount template (`amount: null`) is never auto-generated: the
 * product doc requires manual confirmation before it becomes a real
 * expense ("Notification dans l'application, validation ou correction
 * avant clôture") — see `computePendingRecurringConfirmations` below for
 * that half.
 */
export function computeDueRecurringGenerations(
  recurringExpenses: Iterable<RecurringExpenseProjection>,
  dayOfMonth: number,
): DueRecurringGeneration[] {
  const due: DueRecurringGeneration[] = [];

  for (const recurring of recurringExpenses) {
    if (recurring.suspended) continue;
    if (recurring.amount === null) continue;
    if (recurring.dayOfMonth !== dayOfMonth) continue;

    due.push({
      recurringId: recurring.recurringId,
      label: recurring.label,
      payerId: recurring.payerId,
      amount: recurring.amount,
      shares: computeSplit(recurring.amount, recurring.split),
    });
  }

  return due;
}

export interface PendingRecurringConfirmation {
  readonly recurringId: string;
  readonly label: string;
  readonly payerId: MemberId;
  readonly split: SplitInput;
}

/**
 * Variable-amount templates whose day has come and gone this month with no
 * confirming expense yet — the notification half of "validation ou
 * correction avant clôture". An expense confirms a template by carrying
 * its `recurringId`; once one exists for the current month, the reminder
 * clears itself without needing any separate "acknowledged" state.
 */
export function computePendingRecurringConfirmations(
  recurringExpenses: Iterable<RecurringExpenseProjection>,
  expenses: Iterable<ExpenseProjection>,
  /** `YYYY-MM-DD` */
  today: string,
): PendingRecurringConfirmation[] {
  const currentYearMonth = today.slice(0, 7);
  const currentDay = Number(today.slice(8, 10));

  const confirmedRecurringIds = new Set<string>();
  for (const expense of expenses) {
    if (expense.recurringId !== undefined && expense.date.startsWith(currentYearMonth)) {
      confirmedRecurringIds.add(expense.recurringId);
    }
  }

  const pending: PendingRecurringConfirmation[] = [];
  for (const recurring of recurringExpenses) {
    if (recurring.suspended) continue;
    if (recurring.amount !== null) continue;
    if (recurring.dayOfMonth > currentDay) continue;
    if (confirmedRecurringIds.has(recurring.recurringId)) continue;

    pending.push({
      recurringId: recurring.recurringId,
      label: recurring.label,
      payerId: recurring.payerId,
      split: recurring.split,
    });
  }

  return pending;
}
