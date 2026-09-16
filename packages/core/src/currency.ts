/**
 * Les devises et leurs unités mineures (V2, lot B2).
 *
 * Tout le moteur compte en entiers d'unité mineure — jamais en flottants. Mais
 * « unité mineure » ne veut pas dire « centime » partout : le yen n'en a
 * aucune, le dinar koweïtien en a mille. Écrire `amount / 100` quelque part,
 * c'est se tromper d'un facteur cent sur la moitié de l'Asie.
 */

/**
 * Les devises qui ne se divisent pas. 5 000 ¥ s'écrit `5000`, pas `500000` —
 * et un « demi-yen » n'existe pas, donc aucune répartition ne doit en produire.
 */
const ZERO_DECIMAL = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'PYG',
  'RWF',
  'UGX',
  'UYI',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

/** Les devises du Golfe, à trois décimales : 1 KWD = 1 000 fils. */
const THREE_DECIMAL = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);

/** Un code ISO 4217 bien formé : trois lettres majuscules. */
export function isCurrencyCode(code: string): boolean {
  return /^[A-Z]{3}$/.test(code);
}

/**
 * Le nombre de décimales de la devise.
 *
 * Deux par défaut, y compris pour un code inconnu : c'est le cas de l'immense
 * majorité des devises, et se tromper vers deux décimales sur une devise rare
 * est infiniment moins grave que de diviser un yen par cent.
 */
export function currencyDecimals(currency: string): number {
  const code = currency.toUpperCase();
  if (ZERO_DECIMAL.has(code)) return 0;
  if (THREE_DECIMAL.has(code)) return 3;
  return 2;
}

/** Combien d'unités mineures font une unité : 100 pour l'euro, 1 pour le yen. */
export function minorUnitsPerUnit(currency: string): number {
  return 10 ** currencyDecimals(currency);
}

/**
 * Le montant saisi au clavier (« 12,34 », « 5000 ») en unités mineures.
 *
 * Accepte la virgule comme séparateur décimal : le clavier d'un téléphone
 * français en produit une, et refuser « 12,34 » serait absurde.
 */
export function parseAmountToMinorUnits(input: string, currency: string): number | null {
  const cleaned = input.replace(/\s/g, '').replace(',', '.');
  if (cleaned === '' || !/^\d*\.?\d*$/.test(cleaned)) return null;
  const value = Number.parseFloat(cleaned);
  if (!Number.isFinite(value)) return null;
  return Math.round(value * minorUnitsPerUnit(currency));
}

/**
 * Les unités mineures en nombre décimal, pour l'affichage.
 *
 * Volontairement une chaîne : rendre un `number` inviterait à refaire des
 * calculs dessus, et c'est exactement ce que l'entier d'unité mineure existe
 * pour empêcher.
 */
export function formatMinorUnits(amount: number, currency: string): string {
  const decimals = currencyDecimals(currency);
  return (amount / minorUnitsPerUnit(currency)).toFixed(decimals);
}
