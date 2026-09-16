import { generateEventId, type WireEvent } from '@zero/core';
import type { ExpenseCategory } from '../categories.js';
import { enqueueEvent } from '../sync.js';
import { replayGroup } from '../replay.js';

/**
 * Règle les catégories du groupe (V2.1).
 *
 * La configuration est remplacée **en entier** à chaque fois, et non modifiée
 * par touches successives : une liste complète se relit d'un coup d'œil dans le
 * journal, une suite d'ajouts et de retraits ne se comprend qu'en la rejouant.
 *
 * **Désactiver n'efface rien.** Une catégorie retirée disparaît du sélecteur,
 * mais les dépenses qui la portent la gardent — le journal ne se réécrit pas,
 * et une dépense ne doit pas perdre son étiquette parce que le groupe a changé
 * d'avis après coup.
 */
export async function setGroupCategories(
  groupId: string,
  custom: readonly ExpenseCategory[],
  disabled: readonly string[],
): Promise<void> {
  const event: WireEvent = {
    id: generateEventId(),
    type: 'group.categories_updated',
    clientTs: new Date().toISOString(),
    payload: { v: 1, groupId, custom, disabled },
  };
  await enqueueEvent(groupId, event);
  await replayGroup(groupId);
}

/** Un identifiant stable dérivé du libellé : minuscule, sans accent ni espace. */
export function categoryIdFrom(label: string): string {
  return label
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}
