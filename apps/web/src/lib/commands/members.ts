import { generateEventId, type WireEvent } from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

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
  const memberId = crypto.randomUUID();
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'member.added',
    clientTs: new Date().toISOString(),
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
    payload: { v: 1, memberId },
  });
}
