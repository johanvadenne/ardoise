import { describe, expect, it } from 'vitest';
import { formatDate, formatDateShort, formatMonth, shiftMonth } from '../src/lib/format.js';

describe('formatDate', () => {
  it('renders an ISO date in French', () => {
    expect(formatDate('2026-09-14')).toBe('14 septembre 2026');
  });

  /**
   * `new Date('2026-01-01')` is parsed as UTC midnight, which is still
   * 31 December in any timezone west of Greenwich. Parsing the parts by hand
   * is the whole reason `parseIsoDate` exists — this test is what keeps it.
   */
  it('does not shift the day across a timezone boundary', () => {
    expect(formatDate('2026-01-01')).toBe('1 janvier 2026');
    expect(formatDate('2026-12-31')).toBe('31 décembre 2026');
  });

  it('renders a compact form for list rows', () => {
    expect(formatDateShort('2026-09-14')).toBe('14 sept.');
  });
});

describe('formatMonth', () => {
  it('renders a YYYY-MM month in French', () => {
    expect(formatMonth('2026-09')).toBe('septembre 2026');
    expect(formatMonth('2026-01')).toBe('janvier 2026');
  });
});

describe('shiftMonth', () => {
  it('steps forward and backward inside a year', () => {
    expect(shiftMonth('2026-09', 1)).toBe('2026-10');
    expect(shiftMonth('2026-09', -1)).toBe('2026-08');
  });

  it('crosses the year boundary in both directions', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });

  it('keeps the two-digit month padding', () => {
    expect(shiftMonth('2026-10', -1)).toBe('2026-09');
    expect(shiftMonth('2026-11', 12)).toBe('2027-11');
  });
});
