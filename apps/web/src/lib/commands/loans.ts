import { generateEventId, generateId, money, type WireEvent } from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

/**
 * Prêts entre membres (V1.2, lot C).
 *
 * Un registre à part, comme les cautions : ces événements ne touchent **jamais**
 * les soldes de charges ni les totaux de dépenses. C'est ce qui évite qu'un
 * dépannage de 200 € vienne polluer le « on a dépensé combien ce mois-ci ».
 */

async function enqueueAndRefresh(groupId: string, event: WireEvent): Promise<void> {
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

export interface CreateLoanInput {
  readonly lenderId: string;
  readonly borrowerId: string;
  readonly amountCents: number;
  readonly date: string;
  readonly note?: string;
  readonly dueDate?: string;
}

export async function createLoan(groupId: string, input: CreateLoanInput): Promise<string> {
  const loanId = generateId();
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'loan.created',
    clientTs: new Date().toISOString(),
    payload: {
      v: 1,
      loanId,
      lenderId: input.lenderId,
      borrowerId: input.borrowerId,
      amount: money(input.amountCents),
      date: input.date,
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      ...(input.dueDate ? { dueDate: input.dueDate } : {}),
    },
  });
  return loanId;
}

export async function updateLoan(
  groupId: string,
  loanId: string,
  input: Omit<CreateLoanInput, 'lenderId' | 'borrowerId'>,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'loan.updated',
    clientTs: new Date().toISOString(),
    payload: {
      v: 1,
      loanId,
      amount: money(input.amountCents),
      date: input.date,
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
      ...(input.dueDate ? { dueDate: input.dueDate } : {}),
    },
  });
}

/**
 * Un remboursement, total ou partiel. Plusieurs peuvent se suivre — c'est même
 * le cas courant : « tu me rends quand tu peux » veut rarement dire en une fois.
 */
export async function repayLoan(
  groupId: string,
  loanId: string,
  amountCents: number,
  date: string,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'loan.repaid',
    clientTs: new Date().toISOString(),
    payload: { v: 1, loanId, amount: money(amountCents), date },
  });
}

/** Annule un prêt : plus aucun effet sur les soldes, mais il reste lisible. */
export async function cancelLoan(groupId: string, loanId: string): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'loan.cancelled',
    clientTs: new Date().toISOString(),
    payload: { v: 1, loanId },
  });
}

/**
 * Fondre — ou non — les prêts dans le solde net affiché.
 *
 * Réglage du **groupe** et non de l'appareil : tout le monde doit lire les
 * mêmes chiffres, sinon « tu me dois 20 € » et « tu me dois 220 € » coexistent
 * dans la même conversation.
 */
export async function setMergeLoansIntoBalance(
  groupId: string,
  merge: boolean,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'group.updated',
    clientTs: new Date().toISOString(),
    payload: { v: 1, groupId, mergeLoansIntoBalance: merge },
  });
}
