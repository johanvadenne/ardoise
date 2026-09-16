import { describe, expect, it } from 'vitest';
import { generateEventId, generateId } from '../src/id.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('generateEventId', () => {
  it('produces a well-formed UUID v7', () => {
    expect(generateEventId()).toMatch(UUID_V7_PATTERN);
  });

  it('never repeats across many calls', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => generateEventId()));
    expect(ids.size).toBe(1000);
  });

  it('sorts in generation order — the whole point of using v7 for event ids', () => {
    const first = generateEventId();
    const second = generateEventId();
    expect(first < second || first === second).toBe(true);
  });
});

describe('generateId', () => {
  it('produces a well-formed UUID v4', () => {
    for (let i = 0; i < 50; i += 1) {
      expect(generateId()).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    }
  });

  it('does not repeat itself', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => generateId()));
    expect(ids.size).toBe(1000);
  });

  /**
   * Le bug qu'il évite : `crypto.randomUUID` n'existe que dans un contexte
   * sécurisé. Ouverte depuis un téléphone sur le réseau local en HTTP — la
   * façon normale de tester une PWA avant de la déployer — la fonction est
   * `undefined` et toute écriture plante. `getRandomValues`, lui, est
   * disponible partout ; c'est la seule source d'aléa que ce paquet emploie.
   */
  it('never reaches for crypto.randomUUID', () => {
    const original = crypto.randomUUID;
    // On simule un contexte non sécurisé, où la fonction n'existe pas.
    delete (crypto as { randomUUID?: unknown }).randomUUID;
    try {
      expect(() => generateId()).not.toThrow();
      expect(() => generateEventId()).not.toThrow();
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
    }
  });
});
