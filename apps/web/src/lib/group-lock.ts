import { db } from './db.js';

/**
 * Le verrouillage d'un groupe par code (V2, lot B5).
 *
 * **Dire précisément ce que ça protège, et ce que ça ne protège pas.**
 *
 * Ça protège : quelqu'un qui attrape un téléphone déverrouillé posé sur la
 * table et ouvre l'application. C'est le scénario réel dans une colocation, et
 * le seul que la feuille de route vise en plaçant cet item à côté de la
 * révocation d'appareil.
 *
 * Ça ne protège pas : quelqu'un qui possède déjà le jeton d'appareil, ni du
 * code s'exécutant dans l'origine de l'application, ni un vidage d'IndexedDB —
 * les données restent en clair dans la base locale. C'est un verrou d'écran,
 * pas un chiffrement. Promettre davantage serait pire que ne rien promettre.
 *
 * Le code n'est jamais stocké : seulement une empreinte PBKDF2 et son sel. La
 * vérification est donc entièrement locale, ce qui est la condition pour qu'un
 * verrou d'écran fonctionne hors ligne.
 */

/**
 * Coût de dérivation. Élevé à dessein : un code à quatre chiffres n'a que dix
 * mille possibilités, et sans cette lenteur les essayer toutes prendrait un
 * battement de cil. Ça ne rend pas l'attaque impossible — ça la rend lente,
 * ce qui est tout ce qu'un code court peut offrir.
 */
const ITERATIONS = 210_000;

/** Longueur minimale. Quatre chiffres, comme un code de téléphone. */
export const MIN_LOCK_CODE_LENGTH = 4;

function unlockKey(groupId: string): string {
  return `zero:unlocked:${groupId}`;
}

/**
 * `crypto.subtle` n'existe **que dans un contexte sécurisé** : HTTPS, ou
 * `localhost`. Ouverte en HTTP sur une adresse de réseau local — le cas exact
 * d'un téléphone qui rejoint l'application depuis le Wi-Fi — la propriété est
 * tout simplement `undefined`, et poser un code plantait sur un
 * « Cannot read properties of undefined ».
 *
 * C'est le même piège que `crypto.randomUUID`, réglé en V1.1 : les API de
 * cryptographie du navigateur sont réservées aux contextes sécurisés. Ici on ne
 * peut pas contourner — dériver un code à la main serait un faux verrou, et
 * mieux vaut dire franchement que la fonction demande HTTPS que prétendre
 * protéger quelque chose.
 */
export function isLockCodeSupported(): boolean {
  return typeof crypto !== 'undefined' && typeof crypto.subtle?.importKey === 'function';
}

export class LockCodeUnsupportedError extends Error {
  constructor() {
    super(
      'Le code de verrouillage demande une connexion sécurisée (HTTPS). Sur une adresse locale en HTTP, le navigateur n’autorise pas le chiffrement nécessaire.',
    );
    this.name = 'LockCodeUnsupportedError';
  }
}

async function derive(code: string, salt: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (!isLockCodeSupported()) throw new LockCodeUnsupportedError();
  const material = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(code),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' },
    material,
    256,
  );
  return new Uint8Array(bits);
}

/** Comparaison à temps constant : la durée ne doit rien dire du code. */
function equal(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= (a[i] as number) ^ (b[i] as number);
  return diff === 0;
}

export async function hasLockCode(groupId: string): Promise<boolean> {
  try {
    return (await db.groupLocks.get(groupId)) !== undefined;
  } catch {
    // Base locale indisponible : pas de verrou, plutôt qu'un écran de
    // déverrouillage qu'on ne pourrait jamais franchir.
    return false;
  }
}

export async function setLockCode(groupId: string, code: string): Promise<void> {
  if (code.length < MIN_LOCK_CODE_LENGTH) {
    throw new Error(`Le code doit faire au moins ${MIN_LOCK_CODE_LENGTH} caractères.`);
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(code, salt);
  await db.groupLocks.put({ groupId, salt, hash, iterations: ITERATIONS });
  markUnlocked(groupId);
}

export async function verifyLockCode(groupId: string, code: string): Promise<boolean> {
  const row = await db.groupLocks.get(groupId);
  if (!row) return true;
  const hash = await derive(code, row.salt);
  return equal(hash, row.hash);
}

/**
 * Retirer le verrou exige de donner le code en cours.
 *
 * Sans cette condition, le verrou ne servirait à rien : la personne qui vient
 * de trouver le téléphone n'aurait qu'à cliquer « retirer le code ».
 */
export async function clearLockCode(groupId: string, currentCode: string): Promise<void> {
  if (!(await verifyLockCode(groupId, currentCode))) {
    throw new Error('Code incorrect.');
  }
  await db.groupLocks.delete(groupId);
  markUnlocked(groupId);
}

/**
 * Le déverrouillage vaut pour la session de l'onglet, pas au-delà.
 *
 * `sessionStorage` et non `localStorage` : fermer l'application doit
 * reverrouiller, sinon le code ne serait demandé qu'une seule fois dans la vie
 * de l'appareil et ne protégerait plus rien dès le lendemain.
 */
export function markUnlocked(groupId: string): void {
  try {
    sessionStorage.setItem(unlockKey(groupId), '1');
  } catch {
    // Navigation privée ou stockage refusé : on redemandera le code, ce qui est
    // le comportement prudent.
  }
}

export function isUnlocked(groupId: string): boolean {
  try {
    return sessionStorage.getItem(unlockKey(groupId)) === '1';
  } catch {
    return false;
  }
}

export function lockNow(groupId: string): void {
  try {
    sessionStorage.removeItem(unlockKey(groupId));
  } catch {
    // Rien à faire : sans stockage de session, le groupe est déjà verrouillé.
  }
}

/** Faut-il demander le code avant d'ouvrir ce groupe sur cet appareil ? */
export async function needsUnlock(groupId: string): Promise<boolean> {
  if (isUnlocked(groupId)) return false;
  return hasLockCode(groupId);
}
