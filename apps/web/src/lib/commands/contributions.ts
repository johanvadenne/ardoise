import {
  computeSplit,
  generateEventId,
  generateId,
  mileageValue,
  money,
  sharesToJSON,
  type ContributionKind,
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

export interface ProposeContributionInput {
  readonly groupId: string;
  /** Celui qui contribue — normalement la personne qui tient le téléphone. */
  readonly memberId: MemberId;
  readonly kind: ContributionKind;
  readonly label: string;
  /** `YYYY-MM-DD` */
  readonly date: string;
  readonly split: SplitInput;
  readonly note?: string;
  /** Pour une contribution libre : la valeur annoncée, en centimes. */
  readonly amountCents?: number;
  /** Pour une contribution kilométrique : la distance et le barème appliqué. */
  readonly mileage?: { distanceKm: number; ratePerKmCents: number };
}

/**
 * Propose une contribution non monétaire (V2, lot B4).
 *
 * Proposer, et rien de plus : l'événement écrit ne déplace aucun solde. Il
 * faudra que chaque bénéficiaire accepte, et le libellé de la fonction le dit
 * exprès — `addContribution` aurait laissé croire que c'était acquis.
 */
export async function proposeContribution(input: ProposeContributionInput): Promise<string> {
  const contributionId = generateId();

  // La valeur vient soit du barème, soit de la saisie libre — jamais des deux,
  // pour qu'il n'y ait aucun doute sur ce qui fait foi.
  const amount =
    input.kind === 'mileage'
      ? mileageValue(input.mileage!.distanceKm, input.mileage!.ratePerKmCents)
      : money(input.amountCents ?? 0);

  if (!(amount > 0)) {
    throw new RangeError('Une contribution doit avoir une valeur strictement positive.');
  }

  const shares = computeSplit(amount, input.split);

  await enqueueAndRefresh(input.groupId, {
    id: generateEventId(),
    type: 'contribution.proposed',
    clientTs: new Date().toISOString(),
    payload: {
      v: 1,
      contributionId,
      memberId: input.memberId,
      kind: input.kind,
      label: input.label,
      date: input.date,
      amount,
      shares: sharesToJSON(shares),
      ...(input.kind === 'mileage' && input.mileage ? { mileage: input.mileage } : {}),
      ...(input.note ? { note: input.note } : {}),
    },
  });

  return contributionId;
}

export async function acceptContribution(
  groupId: string,
  contributionId: string,
  memberId: MemberId,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'contribution.accepted',
    clientTs: new Date().toISOString(),
    payload: { v: 1, contributionId, memberId },
  });
}

/**
 * Refuse. Un seul refus bloque la contribution : celui qui devrait porter une
 * part qu'il juge excessive n'a pas à convaincre les autres d'abord.
 */
export async function rejectContribution(
  groupId: string,
  contributionId: string,
  memberId: MemberId,
  reason?: string,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'contribution.rejected',
    clientTs: new Date().toISOString(),
    payload: { v: 1, contributionId, memberId, ...(reason?.trim() ? { reason: reason.trim() } : {}) },
  });
}

/** Le contributeur retire sa proposition. Rien n'avait bougé, rien ne bouge. */
export async function withdrawContribution(
  groupId: string,
  contributionId: string,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'contribution.withdrawn',
    clientTs: new Date().toISOString(),
    payload: { v: 1, contributionId },
  });
}

/** Règle le barème kilométrique du groupe (V2, lot B4). */
export async function setMileageRate(groupId: string, ratePerKmCents: number): Promise<void> {
  if (!Number.isInteger(ratePerKmCents) || ratePerKmCents <= 0) {
    throw new RangeError('Le barème doit être un nombre entier de centimes, strictement positif.');
  }
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'group.updated',
    clientTs: new Date().toISOString(),
    payload: { v: 1, groupId, mileageRateCents: ratePerKmCents },
  });
}
