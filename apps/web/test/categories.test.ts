import { describe, expect, it } from 'vitest';
import {
  EXPENSE_CATEGORIES,
  categoryLabel,
  isLegacyCategory,
  resolveCategory,
} from '../src/lib/categories.js';

describe('EXPENSE_CATEGORIES', () => {
  it('has a unique id for every entry', () => {
    const ids = EXPENSE_CATEGORIES.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every entry an emoji and a label', () => {
    for (const category of EXPENSE_CATEGORIES) {
      expect(category.emoji.length).toBeGreaterThan(0);
      expect(category.label.length).toBeGreaterThan(0);
    }
  });

  /**
   * L'id est ce qui part dans le journal d'événements, qu'on ne réécrit jamais.
   * Le garder en minuscules sans accent évite d'avoir un jour à choisir entre
   * corriger la casse et laisser des valeurs incohérentes en base.
   */
  it('keeps stored ids plain and lowercase', () => {
    for (const category of EXPENSE_CATEGORIES) {
      expect(category.id).toMatch(/^[a-z]+$/);
    }
  });
});

describe('resolveCategory', () => {
  it('returns null when nothing is stored', () => {
    expect(resolveCategory(undefined)).toBeNull();
    expect(resolveCategory(null)).toBeNull();
    expect(resolveCategory('')).toBeNull();
    expect(resolveCategory('   ')).toBeNull();
  });

  it('resolves a stored id to its catalogue entry', () => {
    expect(resolveCategory('courses')).toEqual({ id: 'courses', emoji: '🛒', label: 'Courses' });
  });

  /**
   * Les dépenses saisies avant le catalogue portent un texte libre. Celles dont
   * le texte correspond à un libellé récupèrent leur émoji sans qu'on touche au
   * journal d'événements — aucune migration de données n'est nécessaire.
   */
  it('recognises a legacy free-text value that matches a label', () => {
    expect(resolveCategory('Courses')?.id).toBe('courses');
    expect(resolveCategory('TRANSPORT')?.id).toBe('transport');
  });

  it('ignores accents when matching', () => {
    expect(resolveCategory('Énergie')?.id).toBe('energie');
    expect(resolveCategory('energie')?.id).toBe('energie');
    expect(resolveCategory('ÉNERGIE')?.id).toBe('energie');
  });

  it('preserves an unknown free-text value instead of dropping it', () => {
    const resolved = resolveCategory('Alimentation');
    expect(resolved).toEqual({ id: 'Alimentation', emoji: '🏷️', label: 'Alimentation' });
  });
});

describe('isLegacyCategory', () => {
  it('is false for catalogue values and true for anything else', () => {
    expect(isLegacyCategory('courses')).toBe(false);
    expect(isLegacyCategory('Courses')).toBe(false);
    expect(isLegacyCategory('Alimentation')).toBe(true);
    expect(isLegacyCategory('')).toBe(false);
    expect(isLegacyCategory(undefined)).toBe(false);
  });
});

describe('categoryLabel', () => {
  it('renders the readable label for an export, never the stored id', () => {
    expect(categoryLabel('courses')).toBe('Courses');
    expect(categoryLabel('energie')).toBe('Énergie');
    expect(categoryLabel('Alimentation')).toBe('Alimentation');
    expect(categoryLabel(undefined)).toBe('');
  });
});
