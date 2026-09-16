import { describe, expect, it } from 'vitest';
import {
  generateEncryptionKey,
  open,
  parseEncryptionKey,
  seal,
  SecretBoxError,
} from '../src/crypto/secret-box.js';

const key = parseEncryptionKey(generateEncryptionKey());
const IBAN = 'FR7630006000011234567890189';

describe('secret box', () => {
  it('round-trips a value', () => {
    expect(open(seal(IBAN, key), key)).toBe(IBAN);
  });

  it('round-trips accented text without mangling it', () => {
    const value = 'Café — crème brûlée';
    expect(open(seal(value, key), key)).toBe(value);
  });

  /**
   * Un IV neuf à chaque chiffrement. Deux chiffrés identiques révéleraient que
   * deux membres ont le même IBAN — et en GCM, réutiliser un IV casse aussi
   * l'authentification.
   */
  it('never produces the same ciphertext twice for the same input', () => {
    const first = seal(IBAN, key);
    const second = seal(IBAN, key);
    expect(first).not.toBe(second);
    expect(open(first, key)).toBe(open(second, key));
  });

  /** La propriété qui compte sur un IBAN : un octet modifié est rejeté, pas lu de travers. */
  it('refuses a tampered ciphertext instead of returning wrong digits', () => {
    const sealed = seal(IBAN, key);
    const parts = sealed.split('.');
    const bytes = Buffer.from(parts[3] as string, 'base64');
    bytes[0] = (bytes[0] as number) ^ 0xff;
    const tampered = [parts[0], parts[1], parts[2], bytes.toString('base64')].join('.');

    expect(() => open(tampered, key)).toThrow(SecretBoxError);
  });

  it('refuses a tampered authentication tag', () => {
    const parts = seal(IBAN, key).split('.');
    const tag = Buffer.from(parts[2] as string, 'base64');
    tag[0] = (tag[0] as number) ^ 0xff;
    const tampered = [parts[0], parts[1], tag.toString('base64'), parts[3]].join('.');

    expect(() => open(tampered, key)).toThrow(SecretBoxError);
  });

  it('refuses to decrypt with a different key', () => {
    const otherKey = parseEncryptionKey(generateEncryptionKey());
    expect(() => open(seal(IBAN, key), otherKey)).toThrow(SecretBoxError);
  });

  it('refuses a malformed envelope', () => {
    expect(() => open('n’importe quoi', key)).toThrow(SecretBoxError);
    expect(() => open('v2.a.b.c', key)).toThrow(SecretBoxError);
    expect(() => open('v1.trop.court', key)).toThrow(SecretBoxError);
  });

  /** Mieux vaut refuser au démarrage qu'écrire des mois avec une clé faible. */
  it('refuses a key of the wrong size', () => {
    expect(() => parseEncryptionKey(Buffer.alloc(16).toString('base64'))).toThrow(SecretBoxError);
    expect(() => parseEncryptionKey('')).toThrow(SecretBoxError);
  });

  it('generates a key of exactly the right size', () => {
    expect(Buffer.from(generateEncryptionKey(), 'base64')).toHaveLength(32);
  });

  it('never leaves the plaintext readable in the envelope', () => {
    expect(seal(IBAN, key)).not.toContain(IBAN);
    expect(seal(IBAN, key)).not.toContain('FR76');
  });
});
