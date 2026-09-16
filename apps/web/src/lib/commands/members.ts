import {
  generateEventId,
  generateId,
  type NotificationLevel,
  type WireEvent,
} from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

/** Jour calendaire local, `YYYY-MM-DD` — la présence se compte en jours, pas en instants. */
function today(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

async function enqueueAndRefresh(groupId: string, event: WireEvent): Promise<void> {
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

/**
 * Adds a placeholder member with no device yet — this is what makes the
 * invite link's "qui es-tu ?" screen have someone new to pick. Without it,
 * a group could never grow past its founder (section 4: "un seul membre
 * doit pouvoir faire fonctionner le groupe", the others attach later).
 */
export async function addMember(groupId: string, name: string): Promise<string> {
  const memberId = generateId();
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.added',
    clientTs: new Date().toISOString(),
    /**
     * `effectiveDate` est délibérément **omis** ici, et ce n'est pas un oubli.
     *
     * La V1.1 (§ 2) fixe sa valeur par défaut à « la date de création du
     * groupe », pas à aujourd'hui. Absent, le champ vaut exactement ça :
     * `joinedOn` reste `null`, donc le membre est présent depuis toujours.
     *
     * Y mettre la date du jour créerait le cas que la feuille de route dit
     * justement impossible avant le lot B : quelqu'un ajouté ce matin
     * disparaîtrait de la répartition d'une dépense saisie pour la semaine
     * dernière, sans qu'aucun écran ne permette de corriger sa date d'entrée.
     * Le champ existe, il traverse toute la chaîne — c'est le lot B qui le
     * renseignera, quand il y aura une interface pour le choisir.
     */
    payload: { v: 1, memberId, name },
  });
  return memberId;
}

export async function renameMember(groupId: string, memberId: string, name: string): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.updated',
    clientTs: new Date().toISOString(),
    payload: { v: 1, memberId, name },
  });
}

/** Soft delete only (section 6.5): a removed member's history stays intact. */
export async function removeMember(groupId: string, memberId: string): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.removed',
    clientTs: new Date().toISOString(),
    // Ici la date du jour est bien la valeur par défaut que demande la V1.1
    // (§ 2 : « la date de l'événement »), et elle ne peut surprendre personne :
    // un membre retiré est déjà exclu des nouvelles dépenses par son drapeau
    // `removed`, et `leftOn` au jour même le laisse présent sur tout le passé.
    payload: { v: 1, memberId, effectiveDate: today() },
  });
}

/**
 * Corrige la date d'entrée du séjour en cours (V1.1, lot B). N'ouvre pas un
 * nouveau séjour — c'est `rejoinMember` qui fait ça.
 */
export async function setMemberJoinDate(
  groupId: string,
  memberId: string,
  effectiveDate: string,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.joined',
    clientTs: new Date().toISOString(),
    payload: { v: 1, memberId, effectiveDate },
  });
}

/**
 * Fait sortir un membre à une date donnée, incluse : il partage encore les
 * dépenses de ce jour-là. Il n'est jamais supprimé — son historique reste
 * lisible sur toutes les périodes où il était présent (règle 4 du lot B).
 */
export async function markMemberLeft(
  groupId: string,
  memberId: string,
  effectiveDate: string,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.left',
    clientTs: new Date().toISOString(),
    payload: { v: 1, memberId, effectiveDate },
  });
}

/** Réintègre un membre parti en ouvrant un nouveau séjour, sans le dupliquer. */
export async function rejoinMember(
  groupId: string,
  memberId: string,
  effectiveDate: string,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.rejoined',
    clientTs: new Date().toISOString(),
    payload: { v: 1, memberId, effectiveDate },
  });
}

/**
 * Le niveau de notification vit, lui, dans le journal d'événements : ce n'est
 * pas une donnée personnelle mais un réglage du groupe, rejouable hors ligne
 * comme le reste. L'adresse email, elle, reste dehors (voir `api-client.ts`).
 */
export async function setNotificationLevel(
  groupId: string,
  memberId: string,
  level: NotificationLevel,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.notification_prefs_updated',
    clientTs: new Date().toISOString(),
    payload: { v: 1, memberId, level },
  });
}

/**
 * Règle son propre poids relatif (V2, lot B1).
 *
 * Trois choses que cette fonction ne fait pas, et qui sont le cœur du lot :
 * elle ne demande pas de revenu, elle ne stocke pas de revenu, et elle ne
 * recalcule rien en arrière — `effectiveDate` fixe le jour d'entrée en vigueur,
 * et les dépenses antérieures gardent la ventilation qu'elles ont déjà.
 *
 * Le poids est sans unité : seuls les rapports comptent. « 1 contre 2 » et
 * « 1 600 contre 3 200 » donnent exactement la même répartition — d'où la
 * consigne, côté écran, de proposer des parts et non des euros.
 */
export async function setMemberWeight(
  groupId: string,
  memberId: string,
  weight: number,
  effectiveDate: string = today(),
): Promise<void> {
  if (!(weight > 0) || !Number.isFinite(weight)) {
    throw new RangeError('Le poids doit être un nombre strictement positif.');
  }
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.weight_set',
    clientTs: new Date().toISOString(),
    payload: { v: 1, memberId, weight, effectiveDate },
  });
}
