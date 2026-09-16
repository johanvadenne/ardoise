import { generateEventId, generateId, money, type WireEvent } from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

/**
 * Dépôts de garantie (V1.1, lot B).
 *
 * Registre volontairement séparé des dépenses : cet argent n'est pas partagé,
 * il est immobilisé et revient — en tout ou en partie — au départ. Aucun de ces
 * événements ne touche les soldes courants, et `computeBalances` les ignore
 * explicitement.
 */

async function enqueueAndRefresh(groupId: string, event: WireEvent): Promise<void> {
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

export async function recordDeposit(
  groupId: string,
  memberId: string,
  amountCents: number,
  date: string,
): Promise<string> {
  const depositId = generateId();
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'deposit.paid',
    clientTs: new Date().toISOString(),
    payload: { v: 1, depositId, memberId, amount: money(amountCents), date },
  });
  return depositId;
}

/**
 * Restitue un dépôt, en tout ou en partie. Le motif n'est obligatoire nulle
 * part, mais c'est lui qui évite la dispute six mois plus tard : une retenue
 * sans explication est une retenue contestée.
 */
export async function refundDeposit(
  groupId: string,
  depositId: string,
  amountCents: number,
  date: string,
  reason?: string,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'deposit.refunded',
    clientTs: new Date().toISOString(),
    payload: {
      v: 1,
      depositId,
      amount: money(amountCents),
      date,
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
    },
  });
}
