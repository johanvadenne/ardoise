import { db } from './db.js';

/**
 * Coffre local chiffré, pour les données que l'utilisateur veut garder sur son
 * appareil sans jamais les envoyer au serveur (V1.1, lot A : l'IBAN en mode
 * « local à l'appareil »).
 *
 * **Le point qui fait la différence : la clé est non exportable.**
 * `generateKey(..., false, ...)` demande à WebCrypto une `CryptoKey` que le
 * navigateur accepte d'utiliser mais refuse de restituer — impossible de la
 * lire en JavaScript, même depuis la page elle-même. Elle est rangée telle
 * quelle dans IndexedDB, à côté du chiffré.
 *
 * Ce que ça protège : quelqu'un qui exfiltre le contenu d'IndexedDB (une
 * extension, un script injecté qui lit la base, un profil de navigateur copié)
 * repart avec du chiffré et une clé qu'il ne peut pas sortir. Ce que ça ne
 * protège pas : du code qui s'exécute dans l'origine peut demander au
 * navigateur de déchiffrer pour lui. Un chiffrement local ne remplace pas un
 * appareil verrouillé — il évite qu'un IBAN traîne en clair sur le disque.
 */

const ALGORITHM = 'AES-GCM';
const IV_BYTES = 12;
const KEY_ID = 'local-vault-v1';

export class LocalVaultError extends Error {}

/**
 * La clé de cet appareil, créée à la première utilisation puis réutilisée.
 * Une seule clé pour tout le coffre : elle ne quitte jamais l'appareil, il n'y
 * a donc rien à cloisonner par groupe.
 */
async function deviceKey(): Promise<CryptoKey> {
  const existing = await db.vaultKeys.get(KEY_ID);
  if (existing) return existing.key;

  const key = await crypto.subtle.generateKey(
    { name: ALGORITHM, length: 256 },
    // `false` : non exportable. C'est toute la valeur de ce fichier.
    false,
    ['encrypt', 'decrypt'],
  );
  await db.vaultKeys.put({ id: KEY_ID, key });
  return key;
}

export async function sealLocally(
  plaintext: string,
): Promise<{ iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }> {
  const key = await deviceKey();
  // Un IV neuf à chaque chiffrement : en GCM, le réutiliser casse tout.
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const data = await crypto.subtle.encrypt(
    { name: ALGORITHM, iv },
    key,
    new TextEncoder().encode(plaintext),
  );
  return { iv, data };
}

export async function openLocally(iv: Uint8Array<ArrayBuffer>, data: ArrayBuffer): Promise<string> {
  const key = await deviceKey();
  try {
    const plaintext = await crypto.subtle.decrypt({ name: ALGORITHM, iv }, key, data);
    return new TextDecoder().decode(plaintext);
  } catch {
    // AES-GCM authentifie : un contenu modifié, ou une clé qui n'est plus la
    // bonne, échoue ici plutôt que de rendre des chiffres faux.
    throw new LocalVaultError('Donnée locale illisible — elle doit être ressaisie.');
  }
}

/** Efface la clé de l'appareil : tout ce qu'elle protégeait devient irrécupérable. */
export async function destroyDeviceKey(): Promise<void> {
  await db.vaultKeys.delete(KEY_ID);
}
