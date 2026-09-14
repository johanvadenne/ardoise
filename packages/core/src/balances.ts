import type { DomainEvent } from './events.js';
import { add, type Money, subtract, ZERO } from './money.js';
import type { MemberId } from './split.js';

interface ExpenseState {
  readonly payerId: MemberId;
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
}

interface SettlementState {
  readonly fromMemberId: MemberId;
  readonly toMemberId: MemberId;
  readonly amount: Money;
}

/**
 * Balances are never stored, only ever recalculated from the event journal.
 * Replaying out of order is safe: events are sorted by server `seq` first,
 * and each entity's state is the payload of its most recent event.
 */
export function computeBalances(events: readonly DomainEvent[]): Map<MemberId, Money> {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);

  const expenses = new Map<string, ExpenseState | null>();
  const settlements = new Map<string, SettlementState | null>();

  for (const event of ordered) {
    switch (event.type) {
      case 'expense.created':
      case 'expense.updated':
        // A deletion is a permanent tombstone: a stray update replayed after
        // it (out of order, or a bug upstream) must never resurrect it.
        if (expenses.get(event.payload.expenseId) === null) break;
        expenses.set(event.payload.expenseId, {
          payerId: event.payload.payerId,
          amount: event.payload.amount,
          shares: event.payload.shares,
        });
        break;
      case 'expense.deleted':
        expenses.set(event.payload.expenseId, null);
        break;
      case 'settlement.created':
        if (settlements.get(event.payload.settlementId) === null) break;
        settlements.set(event.payload.settlementId, {
          fromMemberId: event.payload.fromMemberId,
          toMemberId: event.payload.toMemberId,
          amount: event.payload.amount,
        });
        break;
      case 'settlement.deleted':
        settlements.set(event.payload.settlementId, null);
        break;
      case 'member.added':
      case 'member.removed':
      case 'period.closed':
      case 'period.reopened':
        break;
    }
  }

  const balances = new Map<MemberId, Money>();
  const credit = (id: MemberId, amount: Money): void => {
    balances.set(id, add(balances.get(id) ?? ZERO, amount));
  };
  const debit = (id: MemberId, amount: Money): void => {
    balances.set(id, subtract(balances.get(id) ?? ZERO, amount));
  };

  for (const expense of expenses.values()) {
    if (!expense) continue;
    credit(expense.payerId, expense.amount);
    for (const [memberId, share] of expense.shares) {
      debit(memberId, share);
    }
  }

  for (const settlement of settlements.values()) {
    if (!settlement) continue;
    credit(settlement.fromMemberId, settlement.amount);
    debit(settlement.toMemberId, settlement.amount);
  }

  return balances;
}
