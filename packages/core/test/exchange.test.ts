import { describe, expect, it } from 'vitest';
import {
  computeBalances,
  computeProjections,
  computeSplit,
  convertToGroupCurrency,
  crossRate,
  currencyDecimals,
  ExchangeError,
  formatMinorUnits,
  isCurrencyCode,
  money,
  parseAmountToMinorUnits,
  resolveRate,
  type DomainEvent,
  type ReferenceRates,
} from '../src/index.js';

describe('décimales des devises', () => {
  it('knows the ordinary two-decimal case', () => {
    expect(currencyDecimals('EUR')).toBe(2);
    expect(currencyDecimals('USD')).toBe(2);
    expect(currencyDecimals('CHF')).toBe(2);
  });

  /** Le cas que la feuille de route nomme : « devise sans centimes ». */
  it('knows the currencies with no minor unit at all', () => {
    expect(currencyDecimals('JPY')).toBe(0);
    expect(currencyDecimals('KRW')).toBe(0);
    expect(currencyDecimals('XOF')).toBe(0);
  });

  it('knows the three-decimal Gulf currencies', () => {
    expect(currencyDecimals('KWD')).toBe(3);
    expect(currencyDecimals('BHD')).toBe(3);
  });

  /**
   * Deux décimales par défaut, y compris pour un code inconnu : se tromper vers
   * deux décimales sur une devise rare est bien moins grave que de diviser un
   * yen par cent.
   */
  it('assumes two decimals for anything unknown', () => {
    expect(currencyDecimals('ZZZ')).toBe(2);
  });

  it('is case-insensitive on the code', () => {
    expect(currencyDecimals('jpy')).toBe(0);
  });

  it('validates ISO 4217 shape', () => {
    expect(isCurrencyCode('EUR')).toBe(true);
    expect(isCurrencyCode('eur')).toBe(false);
    expect(isCurrencyCode('EURO')).toBe(false);
    expect(isCurrencyCode('E1R')).toBe(false);
  });
});

describe('saisie et affichage des montants', () => {
  it('reads a comma as a decimal separator, like a French keyboard types it', () => {
    expect(parseAmountToMinorUnits('12,34', 'EUR')).toBe(1234);
    expect(parseAmountToMinorUnits('12.34', 'EUR')).toBe(1234);
  });

  it('reads a yen amount as whole units', () => {
    expect(parseAmountToMinorUnits('5000', 'JPY')).toBe(5000);
    expect(parseAmountToMinorUnits('12,34', 'KWD')).toBe(12340);
  });

  it('refuses anything that is not a number', () => {
    expect(parseAmountToMinorUnits('', 'EUR')).toBeNull();
    expect(parseAmountToMinorUnits('douze', 'EUR')).toBeNull();
    expect(parseAmountToMinorUnits('12,3,4', 'EUR')).toBeNull();
  });

  it('formats with the right number of decimals', () => {
    expect(formatMinorUnits(1234, 'EUR')).toBe('12.34');
    expect(formatMinorUnits(5000, 'JPY')).toBe('5000');
    expect(formatMinorUnits(12340, 'KWD')).toBe('12.340');
  });
});

describe('convertToGroupCurrency', () => {
  it('converts between two two-decimal currencies', () => {
    // 100,00 CHF à 1,07 € le franc.
    expect(convertToGroupCurrency(10000, 'CHF', 'EUR', 1.07)).toBe(10700);
  });

  /**
   * Le piège du lot : un `/ 100` codé en dur donnerait ici un résultat cent
   * fois faux. 5 000 ¥ à 0,0061 € le yen font 30,50 €, soit 3 050 centimes.
   */
  it('handles a currency with no minor unit without losing a factor of a hundred', () => {
    expect(convertToGroupCurrency(5000, 'JPY', 'EUR', 0.0061)).toBe(3050);
  });

  it('handles the other direction, into a currency with no minor unit', () => {
    // 1 000,00 € à 160 ¥ l'euro : 160 000 ¥, et pas 16 000 000.
    expect(convertToGroupCurrency(100000, 'EUR', 'JPY', 160)).toBe(160000);
  });

  it('handles a three-decimal currency', () => {
    // 10,000 KWD à 3,00 € le dinar.
    expect(convertToGroupCurrency(10000, 'KWD', 'EUR', 3)).toBe(3000);
  });

  it('rounds to the nearest minor unit of the target currency', () => {
    expect(convertToGroupCurrency(1000, 'USD', 'EUR', 0.92345)).toBe(923);
  });

  it('refuses a non-integer amount rather than silently truncating', () => {
    expect(() => convertToGroupCurrency(12.5, 'USD', 'EUR', 1)).toThrow(ExchangeError);
  });

  it('refuses a zero, negative or non-finite rate', () => {
    expect(() => convertToGroupCurrency(1000, 'USD', 'EUR', 0)).toThrow(ExchangeError);
    expect(() => convertToGroupCurrency(1000, 'USD', 'EUR', -1)).toThrow(ExchangeError);
    expect(() => convertToGroupCurrency(1000, 'USD', 'EUR', Number.NaN)).toThrow(ExchangeError);
  });
});

describe('crossRate', () => {
  /** La forme que publie la BCE : tout rapporté à l'euro. */
  const table: ReferenceRates = {
    base: 'EUR',
    asOf: '2026-09-15',
    rates: new Map([
      ['USD', 1.09],
      ['CHF', 0.94],
      ['JPY', 160],
    ]),
  };

  it('gives the rate from a listed currency to the base', () => {
    // 1 CHF = 1/0,94 EUR.
    expect(crossRate(table, 'CHF', 'EUR')).toBeCloseTo(1.0638, 4);
  });

  it('gives the rate from the base to a listed currency', () => {
    expect(crossRate(table, 'EUR', 'USD')).toBe(1.09);
  });

  /** Une coloc suisse avec une dépense en dollars : ni l'une ni l'autre n'est l'euro. */
  it('crosses two non-base currencies through the base', () => {
    expect(crossRate(table, 'USD', 'CHF')).toBeCloseTo(0.94 / 1.09, 6);
  });

  it('gives exactly one for a currency to itself', () => {
    expect(crossRate(table, 'USD', 'USD')).toBe(1);
    expect(crossRate(table, 'EUR', 'EUR')).toBe(1);
  });

  /**
   * « Taux indisponible » : on renvoie `null` plutôt que 1. Retomber sur 1
   * convertirait en silence avec un chiffre faux — c'est précisément ce que
   * l'écran doit détecter pour demander le taux à la main.
   */
  it('returns null rather than falling back to one when a currency is missing', () => {
    expect(crossRate(table, 'GBP', 'EUR')).toBeNull();
    expect(crossRate(table, 'EUR', 'GBP')).toBeNull();
  });

  it('returns null for a rate that is zero or negative in the table', () => {
    const broken: ReferenceRates = { ...table, rates: new Map([['GBP', 0]]) };
    expect(crossRate(broken, 'GBP', 'EUR')).toBeNull();
  });
});

describe('resolveRate — le taux manuel l’emporte', () => {
  const reference = { rate: 1.09, asOf: '2026-09-15' };

  it('uses the reference rate when nothing was typed', () => {
    expect(resolveRate({ reference })).toEqual({
      rate: 1.09,
      rateSource: 'reference',
      rateAsOf: '2026-09-15',
    });
  });

  /**
   * La banque a prélevé ce qu'elle a prélevé : c'est ce montant-là qui a quitté
   * le compte, et aucun taux de référence ne peut le contredire.
   */
  it('prefers the hand-typed rate over the reference one', () => {
    expect(resolveRate({ manualRate: 1.14, reference })).toEqual({
      rate: 1.14,
      rateSource: 'manual',
    });
  });

  it('carries no asOf for a manual rate, since it belongs to no publication day', () => {
    expect(resolveRate({ manualRate: 1.14, reference })).not.toHaveProperty('rateAsOf');
  });

  it('gives nothing at all when neither is available', () => {
    expect(resolveRate({})).toBeNull();
    expect(resolveRate({ reference: null })).toBeNull();
  });

  it('gives nothing for an unusable hand-typed rate', () => {
    expect(resolveRate({ manualRate: 0, reference })).toBeNull();
    expect(resolveRate({ manualRate: -2, reference })).toBeNull();
    expect(resolveRate({ manualRate: Number.NaN, reference })).toBeNull();
  });
});

describe('une dépense v3 dans le journal', () => {
  const foreign = {
    currency: 'CHF',
    amount: 10000,
    rate: 1.07,
    rateSource: 'reference' as const,
    rateAsOf: '2026-03-10',
  };

  /** 100 CHF à 1,07, soit 107,00 € répartis en deux parts égales. */
  const shares = computeSplit(money(10700), { mode: 'equal', memberIds: ['alice', 'bob'] });

  const journal: DomainEvent[] = [
    { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'alice', name: 'Alice' } },
    { type: 'member.added', seq: 2, payload: { v: 1, memberId: 'bob', name: 'Bob' } },
    {
      type: 'expense.created',
      seq: 3,
      payload: {
        v: 3,
        expenseId: 'x1',
        label: 'Fondue',
        date: '2026-03-10',
        payers: new Map([['alice', money(10700)]]),
        amount: money(10700),
        shares,
        original: foreign,
      },
    },
  ];

  it('keeps the balances in the group currency, summing to zero', () => {
    const balances = computeBalances(journal);
    expect(balances.get('alice')).toBe(5350);
    expect(balances.get('bob')).toBe(-5350);
    expect([...balances.values()].reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('carries what was really paid alongside, for the reader', () => {
    const expense = computeProjections(journal).expenses.get('x1');
    expect(expense?.amount).toBe(10700);
    expect(expense?.original).toEqual(foreign);
  });

  /**
   * Le cas nommé par la feuille de route : « dépense modifiée un mois plus
   * tard ». Corriger le libellé réémet `original` tel quel — le taux de mars
   * reste celui de mars, donc le solde ne bouge pas d'un centime.
   */
  it('does not move a cent when the expense is edited a month later', () => {
    const edited: DomainEvent[] = [
      ...journal,
      {
        type: 'expense.updated',
        seq: 4,
        payload: {
          v: 3,
          expenseId: 'x1',
          label: 'Fondue au restaurant',
          date: '2026-03-10',
          payers: new Map([['alice', money(10700)]]),
          amount: money(10700),
          shares,
          original: foreign,
        },
      },
    ];

    const before = computeBalances(journal);
    const after = computeBalances(edited);
    expect(after.get('alice')).toBe(before.get('alice'));
    expect(after.get('bob')).toBe(before.get('bob'));
    expect(computeProjections(edited).expenses.get('x1')?.original?.rate).toBe(1.07);
  });

  /** Une v2 reste une v2 : pas de provenance inventée là où il n'y en a pas. */
  it('leaves a same-currency expense without any foreign provenance', () => {
    const plain = computeProjections([
      ...journal.slice(0, 2),
      {
        type: 'expense.created',
        seq: 3,
        payload: {
          v: 2,
          expenseId: 'x2',
          label: 'Courses',
          date: '2026-03-11',
          payers: new Map([['alice', money(5000)]]),
          amount: money(5000),
          shares: computeSplit(money(5000), { mode: 'equal', memberIds: ['alice', 'bob'] }),
        },
      },
    ]);
    expect(plain.expenses.get('x2')?.original).toBeUndefined();
  });
});
