import {
  assertAdminRemains,
  generateEventId,
  type MemberProjection,
  type MemberRole,
  type WireEvent,
} from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

async function enqueueAndRefresh(groupId: string, event: WireEvent): Promise<void> {
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

/**
 * Attribue un rôle (V2, lot B5).
 *
 * Le contrôle « au moins un administrateur » a lieu **avant** l'écriture
 * locale, et pas seulement côté serveur. Sans ça, se rétrograder hors ligne
 * écrirait l'événement dans la file, verrouillerait l'interface aussitôt, et
 * n'échouerait qu'à la prochaine synchronisation — trop tard pour comprendre
 * pourquoi les boutons ont disparu.
 */
export async function setMemberRole(
  groupId: string,
  members: readonly MemberProjection[],
  memberId: string,
  role: MemberRole,
): Promise<void> {
  assertAdminRemains(members, { memberId, role });
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.role_set',
    clientTs: new Date().toISOString(),
    payload: { v: 1, memberId, role },
  });
}

/**
 * Transfère l'administration en un seul geste : on nomme, puis on se retire.
 *
 * Les deux événements partent ensemble et dans cet ordre. Dans l'ordre inverse,
 * le contrôle du serveur refuserait le lot entier — à juste titre, puisqu'il y
 * aurait un instant sans aucun administrateur.
 */
export async function handOverAdmin(
  groupId: string,
  members: readonly MemberProjection[],
  fromMemberId: string,
  toMemberId: string,
  keepRole: MemberRole = 'contributor',
): Promise<void> {
  const promoted = members.map((m) =>
    m.memberId === toMemberId ? { ...m, role: 'admin' as const } : m,
  );
  assertAdminRemains(promoted, { memberId: fromMemberId, role: keepRole });

  await enqueueEvent(groupId, {
    id: generateEventId(),
    type: 'member.role_set',
    clientTs: new Date().toISOString(),
    payload: { v: 1, memberId: toMemberId, role: 'admin' },
  });
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.role_set',
    clientTs: new Date().toISOString(),
    payload: { v: 1, memberId: fromMemberId, role: keepRole },
  });
}

/**
 * Révoque un appareil (V2, lot B5).
 *
 * Ce qu'il a déjà écrit reste en place : on lui retire l'avenir, pas le passé.
 * Un journal amputé serait pire que le problème qu'on cherche à régler.
 */
export async function revokeDevice(groupId: string, deviceId: string): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'device.revoked',
    clientTs: new Date().toISOString(),
    payload: { v: 1, deviceId },
  });
}
