import { generateEventId, type WireEvent } from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

async function enqueueAndRefresh(groupId: string, event: WireEvent): Promise<void> {
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

/**
 * Règle — ou corrige après coup — l'étiquette de type du groupe (coloc,
 * vacances…). Purement descriptive, voir `GroupUpdatedPayload.kind`.
 */
export async function setGroupKind(groupId: string, kind: string): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'group.updated',
    clientTs: new Date().toISOString(),
    payload: { v: 1, groupId, kind },
  });
}
