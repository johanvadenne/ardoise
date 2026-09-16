import type { ReferenceRates } from '@zero/core';
import type { RateProvider } from './rate-provider.js';

/**
 * Une source de taux en mémoire, pour le développement et les tests.
 *
 * Aucun appel réseau : les taux sont ceux qu'on lui donne. Elle applique la
 * même règle de repli que la vraie — le jour demandé, ou la dernière
 * publication avant lui — pour que le comportement du week-end se teste sans
 * dépendre d'un serveur distant.
 */
export class InMemoryRateProvider implements RateProvider {
  private readonly days: ReferenceRates[];

  constructor(days: readonly ReferenceRates[] = []) {
    this.days = [...days].sort((a, b) => (a.asOf < b.asOf ? 1 : -1));
  }

  ratesOn(date: string): Promise<ReferenceRates | null> {
    return Promise.resolve(this.days.find((day) => day.asOf <= date) ?? null);
  }
}

/** Une table de démonstration, pour pouvoir manipuler l'écran sans réseau. */
export function demoRates(asOf: string): ReferenceRates {
  return {
    base: 'EUR',
    asOf,
    rates: new Map([
      ['USD', 1.09],
      ['GBP', 0.85],
      ['CHF', 0.94],
      ['JPY', 160],
      ['CAD', 1.48],
      ['SEK', 11.2],
      ['NOK', 11.6],
      ['DKK', 7.46],
      ['PLN', 4.28],
      ['CZK', 25.2],
      ['AUD', 1.63],
      ['MAD', 10.75],
      ['TND', 3.42],
    ]),
  };
}
