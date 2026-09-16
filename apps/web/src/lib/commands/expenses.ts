import {
  assertPayersCoverAmount,
  computeSplit,
  generateEventId,
  generateId,
  money,
  sharesToJSON,
  type ForeignAmount,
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
  /**
   * Les avances : qui a sorti combien (V1.2, lot A). La somme doit valoir
   * exactement `amountCents` — le formulaire le contrôle, le serveur le
   * revérifie, et `buildExpensePayload` refuse d'écrire sinon.
   */
  readonly payers: ReadonlyMap<MemberId, number>;
  readonly amountCents: number;
  readonly split: SplitInput;
  readonly category?: string;
  /** Set when this expense confirms a variable-amount recurring template for the month. */
  readonly recurringId?: string;
  /**
   * Ce qui a réellement été payé, quand ce n'était pas dans la devise du groupe
   * (V2, lot B2). `amountCents` est alors **déjà converti** : la conversion a
   * lieu dans le formulaire, une fois, et ce champ n'en garde que la trace.
   *
   * Sa présence est ce qui fait passer l'événement en v3.
   */
  readonly original?: ForeignAmount;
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

  const payers = new Map([...input.payers].map(([id, cents]) => [id, money(cents)]));
  // Dernier rempart avant l'écriture dans un journal qu'on ne réécrit jamais :
  // des avances qui ne totalisent pas le montant créeraient de l'argent à
  // partir de rien, et la somme des soldes cesserait de valoir zéro.
  assertPayersCoverAmount(payers, total);

  const common = {
    expenseId: input.expenseId,
    label: input.label,
    date: input.date,
    payers: sharesToJSON(payers),
    amount: input.amountCents,
    shares: sharesToJSON(shares),
    ...(input.category ? { category: input.category } : {}),
    ...(input.recurringId ? { recurringId: input.recurringId } : {}),
  };

  // Une dépense en devise étrangère s'écrit en v3, et **elle seule** : on ne
  // fabrique pas une provenance là où il n'y a rien à raconter. Les montants
  // sont identiques dans les deux cas — déjà dans la devise du groupe — donc
  // les soldes ne dépendent en rien de la version choisie ici.
  if (input.original) {
    return { v: 3 as const, ...common, original: input.original };
  }

  // On écrit sinon toujours en v2, y compris pour un payeur unique : un
  // seul chemin d'écriture, donc un seul chemin à tester. Les événements v1
  // déjà en base continuent de se rejouer exactement comme avant.
  return { v: 2 as const, ...common };
}

/** Enqueues the event locally and replays immediately — "écriture locale immédiate". */
async function enqueueAndRefresh(groupId: string, event: WireEvent): Promise<void> {
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

export async function createExpense(input: CreateExpenseInput): Promise<string> {
  const expenseId = generateId();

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
