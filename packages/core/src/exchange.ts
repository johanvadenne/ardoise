import { currencyDecimals } from './currency.js';
import { money, type Money } from './money.js';

/**
 * Le change (V2, lot B2).
 *
 * **La décision qui structure tout le lot :** une dépense en devise étrangère
 * est convertie **une seule fois, à la saisie**, et c'est le montant converti
 * qui est stocké dans `amount`, `payers` et `shares`. Le taux et le montant
 * d'origine sont conservés à côté, comme une provenance.
 *
 * Trois conséquences, toutes voulues :
 *
 * 1. Les soldes restent au centime dans la devise du groupe, et leur somme
 *    reste nulle. Convertir des parts déjà réparties aurait introduit un
 *    arrondi par membre — donc de l'argent créé ou perdu à chaque lecture.
 * 2. Le taux est figé dans l'événement : une dépense de mars relue en décembre
 *    donne exactement le même solde qu'en mars. Aucun écran ne peut changer le
 *    passé parce que l'euro a bougé.
 * 3. Modifier une dépense un mois plus tard **ne va pas rechercher le taux du
 *    jour** : on reprend celui de l'événement, sauf demande explicite.
 */

/** D'où vient le taux. Les deux sont légitimes, et l'écran doit dire lequel. */
export type RateSource =
  /** Taux de référence quotidien de la Banque centrale européenne. */
  | 'reference'
  /** Le taux réellement appliqué par la banque, saisi à la main. Prime sur le précédent. */
  | 'manual';

/**
 * Ce qui a réellement été dépensé, avant conversion.
 *
 * Purement descriptif : rien dans le calcul des soldes ne le lit. Il sert à
 * afficher « 45,00 CHF » sous « 48,20 € », et à pouvoir refaire le calcul à la
 * main dix mois plus tard — « aucune boîte noire ».
 */
export interface ForeignAmount {
  /** Code ISO 4217 de la devise de la dépense, distincte de celle du groupe. */
  readonly currency: string;
  /** Le montant dans cette devise, en unités mineures **de cette devise**. */
  readonly amount: number;
  /**
   * Une unité de `currency` vaut `rate` unités de la devise du groupe.
   *
   * En unités principales, pas mineures : 1 CHF = 1,07 EUR se note `1.07`,
   * quelles que soient les décimales des deux devises. C'est le seul nombre
   * flottant que le journal accepte, et il est figé pour toujours.
   */
  readonly rate: number;
  readonly rateSource: RateSource;
  /** Le jour du taux de référence, `YYYY-MM-DD`. Absent pour un taux saisi à la main. */
  readonly rateAsOf?: string | undefined;
}

export class ExchangeError extends Error {}

/**
 * Convertit un montant étranger vers la devise du groupe.
 *
 * Le facteur d'échelle rattrape la différence de décimales entre les deux
 * devises : 5 000 ¥ (zéro décimale) vers l'euro (deux) se multiplie par cent en
 * plus du taux. C'est exactement l'endroit où un `/ 100` codé en dur donnerait
 * un résultat cent fois faux.
 */
export function convertToGroupCurrency(
  amount: number,
  fromCurrency: string,
  toCurrency: string,
  rate: number,
): Money {
  if (!Number.isInteger(amount)) {
    throw new ExchangeError(`Un montant se compte en unités mineures entières, reçu ${amount}.`);
  }
  if (!(rate > 0) || !Number.isFinite(rate)) {
    throw new ExchangeError(`Taux de change invalide : ${rate}.`);
  }
  const scale = 10 ** (currencyDecimals(toCurrency) - currencyDecimals(fromCurrency));
  return money(Math.round(amount * rate * scale));
}

/**
 * Une table de taux de référence, telle que la publie la BCE : tous les taux
 * rapportés à une même devise de base.
 */
export interface ReferenceRates {
  /** La devise de référence de la table — « EUR » pour la BCE. */
  readonly base: string;
  /** Le jour de publication, `YYYY-MM-DD`. */
  readonly asOf: string;
  /** Une unité de `base` vaut `rate` unités de la devise citée. */
  readonly rates: ReadonlyMap<string, number>;
}

/**
 * Le taux entre deux devises quelconques, dérivé d'une table à base unique.
 *
 * Renvoie `null` dès qu'une des deux devises manque à la table, plutôt que de
 * retomber sur 1. C'est le cas « taux indisponible » de la feuille de route :
 * il doit conduire l'écran à demander le taux, jamais à convertir en silence
 * avec un chiffre faux.
 */
export function crossRate(table: ReferenceRates, from: string, to: string): number | null {
  const rateOf = (currency: string): number | null => {
    if (currency === table.base) return 1;
    const rate = table.rates.get(currency);
    return rate !== undefined && rate > 0 ? rate : null;
  };

  const fromRate = rateOf(from);
  const toRate = rateOf(to);
  if (fromRate === null || toRate === null) return null;
  return toRate / fromRate;
}

/**
 * Le taux à retenir pour une dépense, entre celui de référence et celui saisi.
 *
 * Le taux manuel l'emporte toujours (feuille de route, lot B2) : la banque a
 * prélevé ce qu'elle a prélevé, et c'est ce montant-là qui a quitté le compte.
 * Le taux de la BCE est une référence utile, pas une vérité comptable.
 */
export function resolveRate(options: {
  readonly manualRate?: number | null;
  readonly reference?: { readonly rate: number; readonly asOf: string } | null;
}): { readonly rate: number; readonly rateSource: RateSource; readonly rateAsOf?: string } | null {
  const { manualRate, reference } = options;
  if (manualRate !== undefined && manualRate !== null) {
    if (!(manualRate > 0) || !Number.isFinite(manualRate)) return null;
    return { rate: manualRate, rateSource: 'manual' };
  }
  if (reference && reference.rate > 0) {
    return { rate: reference.rate, rateSource: 'reference', rateAsOf: reference.asOf };
  }
  return null;
}
