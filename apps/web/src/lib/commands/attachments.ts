import { generateEventId, type WireEvent } from '@zero/core';
import { deleteAttachment, uploadAttachment } from '../api-client.js';
import { compressImage } from '../image-compress.js';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

/**
 * Uploading needs the network — unlike every other write in this app, a
 * photo has nowhere durable to live locally first. The event that records
 * it, though, still goes through the normal local-first outbox.
 */
export async function addAttachment(
  groupId: string,
  deviceToken: string,
  expenseId: string,
  file: File,
): Promise<void> {
  const compressed = await compressImage(file);
  const { attachmentId, storageKey } = await uploadAttachment(
    groupId,
    deviceToken,
    expenseId,
    compressed,
  );

  const event: WireEvent = {
    id: generateEventId(),
    type: 'attachment.added',
    clientTs: new Date().toISOString(),
    payload: { v: 1, attachmentId, expenseId, storageKey },
  };

  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

export async function removeAttachment(
  groupId: string,
  deviceToken: string,
  attachmentId: string,
): Promise<void> {
  await deleteAttachment(groupId, deviceToken, attachmentId);

  const event: WireEvent = {
    id: generateEventId(),
    type: 'attachment.removed',
    clientTs: new Date().toISOString(),
    payload: { v: 1, attachmentId },
  };

  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}
