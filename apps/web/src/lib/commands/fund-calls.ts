import {
  computeSplit,
  generateEventId,
  generateId,
  money,
  sharesToJSON,
  type MemberId,
  type SplitInput,
  type WireEvent,
} from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

async function enqueueAndRefresh(groupId: string, event: WireEvent): Promise<void> {
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

export interface FundCallInput {
  readonly groupId: string;
  readonly label: string;
  /** Qui encaisse les versements. */
  readonly collectorId: MemberId;
  readonly amountCents: number;
  readonly split: SplitInput;
  /** Date limite de versement, `YYYY-MM-DD`. */
  readonly dueDate: string;
  /** Date prévue de la dépense elle-même, quand elle est connue. */
  readonly expectedOn?: string;
  readonly note?: string;
}

function payloadFor(input: FundCallInput, fundCallId: string) {
  const amount = money(input.amountCents);
  if (!(amount > 0)) {
    throw new RangeError('Un appel de fonds doit porter sur un montant strictement positif.');
  }

  return {
    v: 1 as const,
    fundCallId,
    label: input.label,
    collectorId: input.collectorId,
    amount: input.amountCents,
    shares: sharesToJSON(computeSplit(amount, input.split)),
    dueDate: input.dueDate,
    ...(input.expectedOn ? { expectedOn: input.expectedOn } : {}),
    ...(input.note ? { note: input.note } : {}),
  };
}

/**
 * Ouvre un appel de fonds (V2, lot B3).
 *
 * Rien n'est dépensé, rien n'est dû : l'appel **annonce** ce que chacun devra
 * verser. Les soldes ne bougeront qu'aux versements, qui sont de l'argent
 * réellement transféré.
 */
export async function createFundCall(input: FundCallInput): Promise<string> {
  const fundCallId = generateId();
  await enqueueAndRefresh(input.groupId, {
    id: generateEventId(),
    type: 'fund_call.created',
    clientTs: new Date().toISOString(),
    payload: payloadFor(input, fundCallId),
  });
  return fundCallId;
}

/** Corrige un appel : montant, parts, échéance. Les versements déjà reçus restent. */
export async function updateFundCall(
  input: FundCallInput & { fundCallId: string },
): Promise<void> {
  await enqueueAndRefresh(input.groupId, {
    id: generateEventId(),
    type: 'fund_call.updated',
    clientTs: new Date().toISOString(),
    payload: payloadFor(input, input.fundCallId),
  });
}

/** Enregistre un versement reçu. Compte dans les soldes comme un remboursement. */
export async function recordContribution(
  groupId: string,
  fundCallId: string,
  memberId: MemberId,
  amountCents: number,
  date: string,
): Promise<void> {
  if (!Number.isInteger(amountCents) || amountCents <= 0) {
    throw new RangeError('Un versement doit être un montant strictement positif.');
  }
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'fund_call.contributed',
    clientTs: new Date().toISOString(),
    payload: { v: 1, fundCallId, memberId, amount: amountCents, date },
  });
}

/**
 * Rattache la dépense réelle à l'appel qui l'a financée.
 *
 * **La dépense n'est pas créée ici, ni automatiquement nulle part.** La
 * feuille de route parle de « bascule automatique en dépense réelle une fois
 * payée » ; ce qui est automatisé est la saisie — l'écran pré-remplit tout
 * depuis l'appel — mais la création reste un geste, parce qu'une dépense créée
 * toute seule affirmerait que 1 200 € ont été payés alors que peut-être
 * personne n'a encore réservé quoi que ce soit. Et l'argent déjà collecté
 * disparaîtrait alors des soldes, alors qu'il est bien quelque part.
 */
export async function markFundCallConverted(
  groupId: string,
  fundCallId: string,
  expenseId: string,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'fund_call.converted',
    clientTs: new Date().toISOString(),
    payload: { v: 1, fundCallId, expenseId },
  });
}

/**
 * Abandonne l'appel. Les versements déjà reçus **restent comptés** : cet argent
 * existe, et celui qui l'a encaissé le doit toujours. Les soldes le disent, et
 * les remboursements se font comme n'importe quel remboursement.
 */
export async function cancelFundCall(
  groupId: string,
  fundCallId: string,
  reason?: string,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'fund_call.cancelled',
    clientTs: new Date().toISOString(),
    payload: { v: 1, fundCallId, ...(reason?.trim() ? { reason: reason.trim() } : {}) },
  });
}
