import { type Money, money, sum } from './money.js';

export type MemberId = string;

export interface EqualSplitInput {
  readonly mode: 'equal';
  readonly memberIds: readonly MemberId[];
}

export interface WeightedSplitInput {
  readonly mode: 'weighted';
  /** One entry per member. Integer or half-integer (e.g. 1, 1.5, 2). */
  readonly weights: ReadonlyMap<MemberId, number>;
}

export interface PercentageSplitInput {
  readonly mode: 'percentage';
  /** One entry per member. Must sum to exactly 100. */
  readonly percentages: ReadonlyMap<MemberId, number>;
}

export interface FixedSplitInput {
  readonly mode: 'fixed';
  /** One entry per member. Must sum to the expense total. */
  readonly amounts: ReadonlyMap<MemberId, Money>;
}

export type SplitInput =
  | EqualSplitInput
  | WeightedSplitInput
  | PercentageSplitInput
  | FixedSplitInput;

/**
 * Splits `total` across the weighted members. After flooring each member's
 * proportional share, the leftover cents are handed out one by one, in
 * ascending member id order, so the same input always produces the same
 * result regardless of when or where it runs.
 */
function allocateProportionally(
  total: Money,
  weights: ReadonlyMap<MemberId, number>,
): Map<MemberId, Money> {
  const memberIds = [...weights.keys()];
  const totalWeight = [...weights.values()].reduce((acc, w) => acc + w, 0);

  const base = new Map<MemberId, number>();
  for (const id of memberIds) {
    const weight = weights.get(id) as number;
    base.set(id, Math.floor((total * weight) / totalWeight));
  }

  const distributed = [...base.values()].reduce((acc, v) => acc + v, 0);
  let remainder = total - distributed;

  const ascending = [...memberIds].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  for (const id of ascending) {
    if (remainder <= 0) break;
    base.set(id, (base.get(id) as number) + 1);
    remainder -= 1;
  }

  const result = new Map<MemberId, Money>();
  for (const id of memberIds) {
    result.set(id, money(base.get(id) as number));
  }
  return result;
}

function assertNonEmpty(memberIds: readonly MemberId[]): void {
  if (memberIds.length === 0) {
    throw new RangeError('A split needs at least one member.');
  }
}

const FLOAT_EPSILON = 1e-9;

export function computeSplit(total: Money, input: SplitInput): Map<MemberId, Money> {
  switch (input.mode) {
    case 'equal': {
      assertNonEmpty(input.memberIds);
      const weights = new Map(input.memberIds.map((id) => [id, 1]));
      return allocateProportionally(total, weights);
    }

    case 'weighted': {
      assertNonEmpty([...input.weights.keys()]);
      for (const [id, weight] of input.weights) {
        if (weight <= 0) {
          throw new RangeError(`Weight for member ${id} must be positive, got ${weight}`);
        }
        if (Math.abs(weight * 2 - Math.round(weight * 2)) > FLOAT_EPSILON) {
          throw new RangeError(
            `Weight for member ${id} must be an integer or half-integer, got ${weight}`,
          );
        }
      }
      return allocateProportionally(total, input.weights);
    }

    case 'percentage': {
      assertNonEmpty([...input.percentages.keys()]);
      const totalPercentage = [...input.percentages.values()].reduce((acc, p) => acc + p, 0);
      if (Math.abs(totalPercentage - 100) > FLOAT_EPSILON) {
        throw new RangeError(`Percentages must sum to 100, got ${totalPercentage}`);
      }
      return allocateProportionally(total, input.percentages);
    }

    case 'fixed': {
      assertNonEmpty([...input.amounts.keys()]);
      const provided = sum([...input.amounts.values()]);
      if (provided !== total) {
        throw new RangeError(`Fixed amounts must sum to the total ${total}, got ${provided}`);
      }
      return new Map(input.amounts);
    }
  }
}
