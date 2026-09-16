import { isValidIban, normalizeIban } from '@zero/core';
import { ApiError, fetchMemberIban, linkMemberIban, unlinkMemberIban } from './api-client.js';
import { db } from './db.js';
import { openLocally, sealLocally } from './local-vault.js';

/**
 * Où vit l'IBAN d'un membre (V1.1, lot A).
 *
 * Trois modes, et c'est la personne concernée qui choisit — pas nous. Une
 * coordonnée bancaire n'engage qu'elle, et les trois arbitrages entre confort
 * et exposition sont tous défendables :
 *
 *  - `none` : rien n'est conservé. L'IBAN est saisi au moment de produire le QR
 *    et disparaît avec l'écran. Aucune donnée, aucun risque, une saisie à
 *    chaque fois.
 *  - `local` : gardé sur cet appareil uniquement, **chiffré** avec une clé non
 *    exportable (voir `local-vault.ts`). Jamais envoyé nulle part. Perdu si
 *    l'appareil change, et invisible aux autres membres.
 *  - `synced` : rangé côté serveur, **chiffré au repos**, visible des autres
 *    membres du groupe pour qu'ils puissent vous rembourser sans rien demander.
 *
 * Aucun de ces modes ne met quoi que ce soit dans le journal d'événements :
 * celui-ci est append-only, donc incompatible avec le droit à l'effacement.
 */
export type IbanStorageMode = 'none' | 'local' | 'synced';

export class IbanError extends Error {}

function localKey(groupId: string, memberId: string): string {
  return `${groupId}:iban:${memberId}`;
}

/** Valide puis normalise, ou lève. Rien n'est jamais rangé sans cette étape. */
function requireValidIban(raw: string): string {
  const iban = normalizeIban(raw);
  if (!isValidIban(iban)) {
    throw new IbanError("Cet IBAN n'est pas valide — vérifiez les chiffres.");
  }
  return iban;
}

/**
 * Où l'IBAN de ce membre est-il rangé, et lequel ?
 *
 * Le local est consulté avant le serveur : si les deux existent, c'est le choix
 * le plus restrictif qui fait foi, et c'est celui-là qu'il faut montrer.
 */
export async function loadIban(
  groupId: string,
  memberId: string,
  deviceToken: string,
): Promise<{ mode: IbanStorageMode; iban: string | null }> {
  const local = await db.localSecrets.get(localKey(groupId, memberId));
  if (local) {
    try {
      return { mode: 'local', iban: await openLocally(local.iv, local.data) };
    } catch {
      // Clé d'appareil perdue : on le dit plutôt que de faire semblant.
      return { mode: 'local', iban: null };
    }
  }

  try {
    const { iban } = await fetchMemberIban(groupId, deviceToken, memberId);
    if (iban) return { mode: 'synced', iban };
  } catch (err) {
    // Hors ligne, ou serveur sans clé de chiffrement : on ne sait pas, et on
    // ne prétend pas que rien n'existe.
    if (!(err instanceof ApiError)) throw err;
  }

  return { mode: 'none', iban: null };
}

/**
 * Enregistre — ou cesse d'enregistrer — l'IBAN, selon le mode choisi.
 *
 * Change toujours d'abord l'ancien emplacement : passer de « synchronisé » à
 * « local » doit réellement effacer la copie du serveur, sinon le choix ne veut
 * rien dire.
 */
export async function saveIban(
  groupId: string,
  memberId: string,
  deviceToken: string,
  mode: IbanStorageMode,
  rawIban: string,
): Promise<void> {
  await forgetIban(groupId, memberId, deviceToken);
  if (mode === 'none') return;

  const iban = requireValidIban(rawIban);

  if (mode === 'local') {
    const { iv, data } = await sealLocally(iban);
    await db.localSecrets.put({ id: localKey(groupId, memberId), iv, data });
    return;
  }

  try {
    await linkMemberIban(groupId, deviceToken, memberId, iban);
  } catch (err) {
    if (err instanceof ApiError && err.code === 'encryption_not_configured') {
      throw new IbanError(
        "Le partage d'IBAN n'est pas disponible sur ce serveur. Vous pouvez le garder sur cet appareil.",
      );
    }
    throw err;
  }
}

/** Efface l'IBAN des deux emplacements possibles, sans supposer lequel est utilisé. */
export async function forgetIban(
  groupId: string,
  memberId: string,
  deviceToken: string,
): Promise<void> {
  await db.localSecrets.delete(localKey(groupId, memberId));
  try {
    await unlinkMemberIban(groupId, deviceToken, memberId);
  } catch (err) {
    // Hors ligne : la copie locale est déjà partie, la distante suivra au
    // prochain essai. On ne bloque pas l'effacement pour autant.
    if (!(err instanceof ApiError)) throw err;
  }
}

/** L'IBAN d'un autre membre, s'il a choisi de le partager. */
export async function loadSharedIban(
  groupId: string,
  memberId: string,
  deviceToken: string,
): Promise<string | null> {
  try {
    return (await fetchMemberIban(groupId, deviceToken, memberId)).iban;
  } catch {
    return null;
  }
}
