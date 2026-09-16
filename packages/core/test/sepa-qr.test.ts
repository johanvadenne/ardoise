import { describe, expect, it } from 'vitest';
import { buildSepaQrPayload, isValidIban, money, normalizeIban, SepaQrError } from '../src/index.js';

/** IBAN de test français, clé de contrôle valide. */
const IBAN = 'FR7630006000011234567890189';

describe('normalizeIban', () => {
  it('strips the spaces people naturally type, and upper-cases', () => {
    expect(normalizeIban('fr76 3000 6000 0112 3456 7890 189')).toBe(IBAN);
  });
});

describe('isValidIban', () => {
  it('accepts a well-formed IBAN', () => {
    expect(isValidIban(IBAN)).toBe(true);
    expect(isValidIban('DE89370400440532013000')).toBe(true);
    expect(isValidIban('BE68539007547034')).toBe(true);
  });

  /**
   * Le vrai travail de la clé modulo 97 : attraper un chiffre mal recopié. Ici
   * le dernier chiffre passe de 9 à 8, et rien d'autre ne change.
   */
  it('rejects an IBAN with a single mistyped digit', () => {
    expect(isValidIban('FR7630006000011234567890188')).toBe(false);
  });

  it('rejects malformed input outright', () => {
    expect(isValidIban('')).toBe(false);
    expect(isValidIban('pas un iban')).toBe(false);
    expect(isValidIban('FR76')).toBe(false);
  });
});

describe('buildSepaQrPayload', () => {
  it('lays out the twelve EPC lines in order', () => {
    const payload = buildSepaQrPayload({
      beneficiaryName: 'Alice Martin',
      iban: IBAN,
      amount: money(4250),
      remittanceInfo: 'Remboursement septembre',
    });

    expect(payload.split('\n')).toEqual([
      'BCD',
      '002',
      '1',
      'SCT',
      '',
      'Alice Martin',
      IBAN,
      'EUR42.50',
      '',
      '',
      'Remboursement septembre',
      '',
    ]);
  });

  /** Les lignes de queue vides ne s'omettent pas : une banque compte les lignes. */
  it('always emits exactly twelve lines, even with nothing optional', () => {
    const payload = buildSepaQrPayload({
      beneficiaryName: 'Bob',
      iban: IBAN,
      amount: money(100),
    });
    expect(payload.split('\n')).toHaveLength(12);
  });

  it('formats the amount in euros with two decimals', () => {
    const line = (cents: number) =>
      buildSepaQrPayload({ beneficiaryName: 'Bob', iban: IBAN, amount: money(cents) }).split('\n')[7];

    expect(line(1)).toBe('EUR0.01');
    expect(line(100_000)).toBe('EUR1000.00');
    expect(line(4299)).toBe('EUR42.99');
  });

  it('accepts a spaced IBAN and normalises it into the payload', () => {
    const payload = buildSepaQrPayload({
      beneficiaryName: 'Bob',
      iban: 'fr76 3000 6000 0112 3456 7890 189',
      amount: money(500),
    });
    expect(payload.split('\n')[6]).toBe(IBAN);
  });

  it('refuses an invalid IBAN rather than producing an unusable code', () => {
    expect(() =>
      buildSepaQrPayload({ beneficiaryName: 'Bob', iban: 'FR76300060000', amount: money(500) }),
    ).toThrow(SepaQrError);
  });

  it('refuses an amount outside what the standard allows', () => {
    expect(() =>
      buildSepaQrPayload({ beneficiaryName: 'Bob', iban: IBAN, amount: money(0) }),
    ).toThrow(SepaQrError);
    expect(() =>
      buildSepaQrPayload({ beneficiaryName: 'Bob', iban: IBAN, amount: money(100_000_000_000) }),
    ).toThrow(SepaQrError);
  });

  it('refuses a beneficiary name longer than the standard allows', () => {
    expect(() =>
      buildSepaQrPayload({ beneficiaryName: 'x'.repeat(71), iban: IBAN, amount: money(500) }),
    ).toThrow(SepaQrError);
  });

  /**
   * Le plafond de 331 octets se compte en **octets**, pas en caractères : un
   * libellé d'accents passe deux fois plus vite qu'on ne le croit.
   */
  it('refuses a payload over 331 bytes, counting accents as the two bytes they are', () => {
    expect(() =>
      buildSepaQrPayload({
        beneficiaryName: 'Alice',
        iban: IBAN,
        amount: money(500),
        remittanceInfo: 'é'.repeat(140),
      }),
    ).toThrow(SepaQrError);
  });

  it('carries the BIC when one is supplied', () => {
    const payload = buildSepaQrPayload({
      beneficiaryName: 'Bob',
      iban: IBAN,
      amount: money(500),
      bic: 'AGRIFRPP',
    });
    expect(payload.split('\n')[4]).toBe('AGRIFRPP');
  });
});
