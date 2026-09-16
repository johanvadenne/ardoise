/**
 * Les devises proposées à la saisie (V2, lot B2).
 *
 * Volontairement courte : celles que publie la Banque centrale européenne, plus
 * l'euro, plus quelques monnaies de destinations proches. Une liste de 180
 * codes ISO serait plus « complète » et strictement moins utile — personne ne
 * fait défiler cent quatre-vingts lignes pour trouver la livre sterling.
 *
 * Rien n'empêche par ailleurs un groupe d'être tenu dans une devise absente de
 * cette liste : elle ne sert qu'au sélecteur, pas au calcul.
 */
export interface CurrencyOption {
  readonly code: string;
  readonly name: string;
}

export const CURRENCY_OPTIONS: readonly CurrencyOption[] = [
  { code: 'EUR', name: 'Euro' },
  { code: 'USD', name: 'Dollar américain' },
  { code: 'GBP', name: 'Livre sterling' },
  { code: 'CHF', name: 'Franc suisse' },
  { code: 'CAD', name: 'Dollar canadien' },
  { code: 'JPY', name: 'Yen japonais' },
  { code: 'AUD', name: 'Dollar australien' },
  { code: 'NZD', name: 'Dollar néo-zélandais' },
  { code: 'SEK', name: 'Couronne suédoise' },
  { code: 'NOK', name: 'Couronne norvégienne' },
  { code: 'DKK', name: 'Couronne danoise' },
  { code: 'ISK', name: 'Couronne islandaise' },
  { code: 'PLN', name: 'Zloty polonais' },
  { code: 'CZK', name: 'Couronne tchèque' },
  { code: 'HUF', name: 'Forint hongrois' },
  { code: 'RON', name: 'Leu roumain' },
  { code: 'BGN', name: 'Lev bulgare' },
  { code: 'TRY', name: 'Livre turque' },
  { code: 'MAD', name: 'Dirham marocain' },
  { code: 'TND', name: 'Dinar tunisien' },
  { code: 'THB', name: 'Baht thaïlandais' },
  { code: 'SGD', name: 'Dollar de Singapour' },
  { code: 'KRW', name: 'Won sud-coréen' },
  { code: 'MXN', name: 'Peso mexicain' },
  { code: 'BRL', name: 'Réal brésilien' },
  { code: 'ZAR', name: 'Rand sud-africain' },
];

/** Le nom lisible d'une devise, ou son code si on ne la connaît pas. */
export function currencyName(code: string): string {
  return CURRENCY_OPTIONS.find((option) => option.code === code)?.name ?? code;
}

/**
 * La liste à présenter, la devise du groupe toujours en tête.
 *
 * Et elle y figure même si elle n'est pas dans la liste de base : un groupe
 * tenu en dinars koweïtiens doit pouvoir choisir « KWD » comme devise de
 * dépense, ne serait-ce que pour revenir en arrière.
 */
export function currencyChoices(groupCurrency: string): readonly CurrencyOption[] {
  const rest = CURRENCY_OPTIONS.filter((option) => option.code !== groupCurrency);
  const own = CURRENCY_OPTIONS.find((option) => option.code === groupCurrency) ?? {
    code: groupCurrency,
    name: groupCurrency,
  };
  return [own, ...rest];
}
