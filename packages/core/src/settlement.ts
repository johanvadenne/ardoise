import { type Money, money } from './money.js';
import type { MemberId } from './split.js';

export interface Transfer {
  readonly from: MemberId;
  readonly to: MemberId;
  readonly amount: Money;
}

interface Party {
  id: MemberId;
  remaining: number;
}

function byDescendingAmountThenAscendingId(a: Party, b: Party): number {
  if (a.remaining !== b.remaining) return b.remaining - a.remaining;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Greedy debt simplification: repeatedly match the largest debtor to the
 * largest creditor. This does not guarantee the mathematically minimal
 * number of transfers in every adversarial case, but it does in the large
 * majority of real ones, which is enough here.
 */
export function simplifyDebts(balances: ReadonlyMap<MemberId, Money>): Transfer[] {
  const debtors: Party[] = [];
  const creditors: Party[] = [];

  for (const [id, balance] of balances) {
    if (balance < 0) debtors.push({ id, remaining: -balance });
    else if (balance > 0) creditors.push({ id, remaining: balance });
  }

  debtors.sort(byDescendingAmountThenAscendingId);
  creditors.sort(byDescendingAmountThenAscendingId);

  const transfers: Transfer[] = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const debtor = debtors[i] as Party;
    const creditor = creditors[j] as Party;
    const amount = Math.min(debtor.remaining, creditor.remaining);

    if (amount > 0) {
      transfers.push({ from: debtor.id, to: creditor.id, amount: money(amount) });
    }

    debtor.remaining -= amount;
    creditor.remaining -= amount;
    if (debtor.remaining === 0) i += 1;
    if (creditor.remaining === 0) j += 1;
  }

  return transfers;
}
