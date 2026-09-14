declare const moneyBrand: unique symbol;

/**
 * An integer number of cents. Never a float — money is never divided
 * into anything smaller than a cent outside of this module.
 */
export type Money = number & { readonly [moneyBrand]: true };

export function money(cents: number): Money {
  if (!Number.isInteger(cents)) {
    throw new TypeError(`Money must be an integer number of cents, got ${cents}`);
  }
  return cents as Money;
}

export const ZERO: Money = money(0);

export function add(a: Money, b: Money): Money {
  return money(a + b);
}

export function subtract(a: Money, b: Money): Money {
  return money(a - b);
}

export function negate(a: Money): Money {
  return money(-a);
}

export function sum(values: readonly Money[]): Money {
  return money(values.reduce((total, value) => total + value, 0));
}

export function isZero(a: Money): boolean {
  return a === 0;
}

export function compare(a: Money, b: Money): number {
  return a - b;
}
