import { generateEventId,
  generateId, splitInputToJSON, type SplitInput, type WireEvent } from '@zero/core';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

async function enqueueAndRefresh(groupId: string, event: WireEvent): Promise<void> {
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

export async function createSplitProfile(
  groupId: string,
  name: string,
  definition: SplitInput,
): Promise<string> {
  const profileId = generateId();
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'split_profile.created',
    clientTs: new Date().toISOString(),
    payload: { v: 1, profileId, name, definition: splitInputToJSON(definition) },
  });
  return profileId;
}

export async function updateSplitProfile(
  groupId: string,
  profileId: string,
  name: string,
  definition: SplitInput,
): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'split_profile.updated',
    clientTs: new Date().toISOString(),
    payload: { v: 1, profileId, name, definition: splitInputToJSON(definition) },
  });
}

export async function deleteSplitProfile(groupId: string, profileId: string): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'split_profile.deleted',
    clientTs: new Date().toISOString(),
    payload: { v: 1, profileId },
  });
}

/**
 * `group.updated` is a partial update (see `@zero/core`) — this never
 * touches the group name. There is deliberately no way to clear the
 * default back to "none": omitting the field means "don't touch it", so
 * an explicit unset isn't representable without a separate sentinel, and
 * nothing in the product doc asks for one.
 */
export async function setDefaultSplitProfile(groupId: string, profileId: string): Promise<void> {
  await enqueueAndRefresh(groupId, {
    id: generateEventId(),
    type: 'group.updated',
    clientTs: new Date().toISOString(),
    payload: { v: 1, groupId, defaultSplitProfileId: profileId },
  });
}
