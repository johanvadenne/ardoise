import type { Money } from './money.js';

/**
 * Le contenu d'un QR code de virement européen (norme EPC069-12, dite
 * « EPC QR » ou « Girocode »), lot A de la V1.1.
 *
 * Ce que ça fait concrètement : celui qui doit de l'argent scanne le code avec
 * son application bancaire, qui préremplit le virement — bénéficiaire, IBAN,
 * montant, libellé. Plus de recopie d'IBAN à la main, et plus d'erreur de
 * chiffre.
 *
 * Ce fichier ne produit que **la chaîne à encoder**, pas l'image : le tracé du
 * QR est affaire d'affichage, et `@zero/core` reste sans aucune dépendance
 * externe. Il ne stocke rien non plus — l'IBAN lui est passé, il ne décide pas
 * d'où il vient.
 */

export interface SepaTransferRequest {
  /** Nom du bénéficiaire, 70 caractères maximum. */
  readonly beneficiaryName: string;
  readonly iban: string;
  /** Montant en centimes d'euro. La norme n'admet que l'euro. */
  readonly amount: Money;
  /** Libellé affiché au payeur, 140 caractères maximum. */
  readonly remittanceInfo?: string;
  /** BIC, facultatif dans l'espace européen depuis la version 002. */
  readonly bic?: string;
}

export class SepaQrError extends Error {}

/** Plafond de la norme : au-delà, les applications bancaires refusent de lire. */
const MAX_PAYLOAD_BYTES = 331;
const MIN_CENTS = 1;
const MAX_CENTS = 99_999_999_999;

/**
 * Normalise un IBAN saisi à la main : les gens l'écrivent avec des espaces, en
 * minuscules, ou les deux. La norme le veut d'un seul tenant, en majuscules.
 */
export function normalizeIban(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

/**
 * Vérifie un IBAN par son reste modulo 97 (ISO 13616) : ce n'est pas un
 * formalisme, c'est ce qui attrape un chiffre mal recopié avant qu'un virement
 * ne parte dans le vide.
 */
export function isValidIban(raw: string): boolean {
  const iban = normalizeIban(raw);
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;

  // Les quatre premiers caractères passent à la fin, puis chaque lettre devient
  // sa position dans l'alphabet + 9 (A = 10 … Z = 35).
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const digits = [...rearranged]
    .map((char) => (/[A-Z]/.test(char) ? String(char.charCodeAt(0) - 55) : char))
    .join('');

  // Modulo par tranches : le nombre dépasse largement `Number.MAX_SAFE_INTEGER`.
  let remainder = 0;
  for (const digit of digits) {
    remainder = (remainder * 10 + Number(digit)) % 97;
  }
  return remainder === 1;
}

function assertLength(value: string, max: number, field: string): void {
  if (value.length > max) {
    throw new SepaQrError(`${field} dépasse ${max} caractères.`);
  }
}

/**
 * Construit la charge utile EPC069-12, version 002.
 *
 * Les douze lignes sont imposées dans cet ordre, séparées par des sauts de
 * ligne, et les lignes de queue vides ne peuvent pas être omises : une
 * application bancaire compte les lignes.
 */
export function buildSepaQrPayload(request: SepaTransferRequest): string {
  const iban = normalizeIban(request.iban);
  if (!isValidIban(iban)) {
    throw new SepaQrError("Cet IBAN n'est pas valide.");
  }

  const name = request.beneficiaryName.trim();
  if (name.length === 0) throw new SepaQrError('Le nom du bénéficiaire est obligatoire.');
  assertLength(name, 70, 'Le nom du bénéficiaire');

  if (request.amount < MIN_CENTS || request.amount > MAX_CENTS) {
    throw new SepaQrError('Le montant doit être compris entre 0,01 € et 999 999 999,99 €.');
  }

  const remittance = (request.remittanceInfo ?? '').trim();
  assertLength(remittance, 140, 'Le libellé');

  const payload = [
    'BCD', // Service tag
    '002', // Version
    '1', // Jeu de caractères : UTF-8
    'SCT', // Virement SEPA
    request.bic ?? '',
    name,
    iban,
    `EUR${(request.amount / 100).toFixed(2)}`,
    '', // Code de motif, inutilisé
    '', // Référence structurée — exclusive du libellé libre ci-dessous
    remittance,
    '', // Information du bénéficiaire au donneur d'ordre
  ].join('\n');

  const bytes = new TextEncoder().encode(payload).length;
  if (bytes > MAX_PAYLOAD_BYTES) {
    throw new SepaQrError(
      `Le contenu du QR code dépasse ${MAX_PAYLOAD_BYTES} octets — raccourcissez le libellé.`,
    );
  }

  return payload;
}
