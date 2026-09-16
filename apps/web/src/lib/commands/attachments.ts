import { generateEventId, type WireEvent } from '@zero/core';
import { deleteAttachment, uploadAttachment } from '../api-client.js';
import { compressImage } from '../image-compress.js';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

export interface AddedAttachment {
  readonly attachmentId: string;
  /**
   * Les octets réellement envoyés, rendus à l'appelant pour qu'il affiche la
   * vignette **sans redemander l'image au serveur**.
   *
   * C'est ce qui manquait : l'écran téléversait, puis retéléchargeait aussitôt
   * la même photo pour l'afficher. Or l'événement `attachment.added` n'avait
   * pas encore été synchronisé, le serveur ne le connaissait donc pas, et la
   * vignette restait vide jusqu'au rechargement de la page — le moment où la
   * synchronisation avait fini par passer. On a l'image dans la main, autant
   * s'en servir.
   */
  readonly bytes: Blob;
}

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
): Promise<AddedAttachment> {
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

  return { attachmentId, bytes: compressed };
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
