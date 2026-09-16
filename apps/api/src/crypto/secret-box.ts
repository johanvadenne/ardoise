import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Chiffrement au repos des données bancaires (V1.1, lot A).
 *
 * AES-256-GCM : chiffrement **authentifié**, donc un enregistrement modifié en
 * base est rejeté au déchiffrement au lieu de produire silencieusement un IBAN
 * faux. Sur une coordonnée bancaire, c'est la propriété qui compte le plus —
 * un IBAN altéré enverrait de l'argent ailleurs.
 *
 * **Ce que cela protège, et ce que cela ne protège pas.** La clé vit dans une
 * variable d'environnement du serveur, pas dans la base. Une sauvegarde qui
 * fuit, un dump SQL, un disque mal effacé : les IBAN restent illisibles. En
 * revanche, cela ne protège **pas** d'un serveur applicatif compromis, qui a la
 * clé en mémoire. Un chiffrement de bout en bout — où le serveur ne pourrait
 * jamais lire — supposerait de distribuer une clé de groupe entre les
 * appareils, ce que l'architecture actuelle ne fait pas. Il ne faut donc pas
 * présenter ce chiffrement comme davantage que ce qu'il est.
 */

const ALGORITHM = 'aes-256-gcm';
const KEY_BYTES = 32;
const IV_BYTES = 12;
const VERSION = 'v1';

export class SecretBoxError extends Error {}

/**
 * Lit la clé depuis sa forme base64. Refuser une clé de mauvaise taille au
 * démarrage vaut mieux que de chiffrer des mois durant avec une clé faible.
 */
export function parseEncryptionKey(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new SecretBoxError(
      `La clé de chiffrement doit faire ${KEY_BYTES} octets une fois décodée, ${key.length} reçus.`,
    );
  }
  return key;
}

/** Génère une clé utilisable, à coller dans la variable d'environnement. */
export function generateEncryptionKey(): string {
  return randomBytes(KEY_BYTES).toString('base64');
}

/**
 * Chiffre une chaîne. Le résultat est autodescriptif — `v1.iv.tag.chiffré` —
 * pour qu'une rotation d'algorithme reste possible sans deviner le format des
 * anciennes lignes.
 */
export function seal(plaintext: string, key: Buffer): string {
  // Un IV neuf à chaque chiffrement : réutiliser un IV en GCM casse la
  // confidentialité **et** l'authentification. Ce n'est pas une précaution,
  // c'est une condition de correction.
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    VERSION,
    iv.toString('base64'),
    tag.toString('base64'),
    ciphertext.toString('base64'),
  ].join('.');
}

/** Déchiffre, ou lève : une donnée altérée n'est jamais rendue telle quelle. */
export function open(sealed: string, key: Buffer): string {
  const parts = sealed.split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new SecretBoxError('Format de donnée chiffrée inconnu.');
  }

  const [, ivB64, tagB64, ciphertextB64] = parts as [string, string, string, string];
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  if (iv.length !== IV_BYTES || tag.length !== 16) {
    throw new SecretBoxError('Donnée chiffrée malformée.');
  }

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertextB64, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    // `final()` échoue si le tag ne correspond pas : contenu modifié, ou
    // mauvaise clé. On ne distingue pas les deux, et on ne dit rien de plus.
    throw new SecretBoxError('Déchiffrement impossible : donnée altérée ou clé incorrecte.');
  }
}

/** Comparaison à temps constant, pour les jetons comparés côté serveur. */
export function safeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}
