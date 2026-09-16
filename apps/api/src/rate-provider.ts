import type { ReferenceRates } from '@zero/core';

/**
 * La source des taux de référence (V2, lot B2).
 *
 * Même frontière que `EmailProvider` et `PaymentProvider` : les routes ne
 * connaissent que cette interface, jamais le format XML d'un organisme
 * particulier ni l'état de sa disponibilité.
 *
 * **Un taux est une commodité, jamais une dépendance dure.** Toute la chaîne
 * doit continuer de fonctionner quand cette source est muette : l'écran demande
 * alors le taux à la main, et le taux saisi prime de toute façon sur celui-ci.
 */
export interface RateProvider {
  /**
   * Les taux publiés pour ce jour, ou le jour ouvré publié le plus proche
   * avant lui.
   *
   * Renvoie `null` quand rien n'est disponible — week-end trop ancien, source
   * injoignable, date antérieure à l'historique publié. **Jamais** une table
   * vide ni des taux à 1 : un taux faux est pire que pas de taux.
   */
  ratesOn(date: string): Promise<ReferenceRates | null>;
}

/** Les taux sont publiés une fois par jour : les regarder plus souvent ne sert à rien. */
export const RATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
