import { describe, expect, it } from 'vitest';
import { add, compare, isZero, money, negate, subtract, sum, ZERO } from '../src/money.js';

describe('money', () => {
  it('accepts integer cents', () => {
    expect(money(1050)).toBe(1050);
  });

  it('rejects non-integer amounts', () => {
    expect(() => money(10.5)).toThrow(TypeError);
  });

  it('rejects NaN and infinities', () => {
    expect(() => money(Number.NaN)).toThrow(TypeError);
    expect(() => money(Number.POSITIVE_INFINITY)).toThrow(TypeError);
  });

  it('adds amounts', () => {
    expect(add(money(100), money(250))).toBe(350);
  });

  it('subtracts amounts', () => {
    expect(subtract(money(250), money(100))).toBe(150);
  });

  it('negates amounts', () => {
    expect(negate(money(100))).toBe(-100);
    expect(negate(money(-100))).toBe(100);
  });

  it('sums a list of amounts, empty list is zero', () => {
    expect(sum([money(100), money(200), money(-50)])).toBe(250);
    expect(sum([])).toBe(ZERO);
  });

  it('reports zero', () => {
    expect(isZero(ZERO)).toBe(true);
    expect(isZero(money(0))).toBe(true);
    expect(isZero(money(1))).toBe(false);
  });

  it('compares amounts', () => {
    expect(compare(money(100), money(200))).toBeLessThan(0);
    expect(compare(money(200), money(100))).toBeGreaterThan(0);
    expect(compare(money(100), money(100))).toBe(0);
  });
});
