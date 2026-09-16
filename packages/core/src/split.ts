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

/**
 * Répartition au prorata des poids relatifs (V2, lot B1) — le cinquième mode.
 *
 * Distinct de `weighted` pour deux raisons : les poids ne sont pas saisis ici
 * mais **résolus à la date de la dépense** depuis l'historique de chaque
 * membre, et ils sont quelconques — là où `weighted` n'admet que des entiers
 * ou des demis, parce qu'il représente des parts qu'on compte à la main.
 */
export interface ProrataSplitInput {
  readonly mode: 'prorata';
  /** Les poids déjà résolus à la date de la dépense. Voir `weightsOn`. */
  readonly weights: ReadonlyMap<MemberId, number>;
}

export type SplitInput =
  | EqualSplitInput
  | WeightedSplitInput
  | PercentageSplitInput
  | FixedSplitInput
  | ProrataSplitInput;

/**
 * Splits `total` across the weighted members. After flooring each member's
 * proportional share, the leftover cents are handed out one by one, in
 * ascending member id order, so the same input always produces the same
 * result regardless of when or where it runs.
 *
 * Exporté — et non plus seulement interne — pour que le calcul au prorata des
 * jours de présence (`prorata.ts`) distribue ses centimes restants avec
 * **exactement** cette règle, comme l'exige la V1.1 (lot B, règle 3 : « le
 * reste en centimes suit la même règle déterministe que la répartition
 * classique »). Deux implémentations de la même règle finiraient par diverger
 * d'un centime, et ce centime se verrait dans les soldes.
 */
export function allocateProportionally(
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

    case 'prorata': {
      assertNonEmpty([...input.weights.keys()]);
      for (const [id, weight] of input.weights) {
        if (weight <= 0) {
          throw new RangeError(`Weight for member ${id} must be positive, got ${weight}`);
        }
      }
      // Aucune contrainte d'entier : un prorata ne se compte pas en parts, et
      // le reste en centimes suit la même règle déterministe que partout.
      return allocateProportionally(total, input.weights);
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

/**
 * Réécrit une répartition pour un autre groupe (V1.1, lot B — duplication).
 *
 * Dupliquer une colocation pour la rentrée suivante veut dire recréer ses
 * profils et ses récurrentes, alors que **tous les identifiants de membres ont
 * changé** et que certains colocataires ne reviennent pas. Cette fonction fait
 * les deux : elle retrace les identifiants connus, et laisse tomber les autres.
 *
 * Renvoie `null` quand il ne reste personne — l'appelant saute alors le profil
 * ou le modèle plutôt que d'en créer un vide qui planterait au premier calcul.
 */
export function remapSplitMembers(
  split: SplitInput,
  idMap: ReadonlyMap<MemberId, MemberId>,
): SplitInput | null {
  switch (split.mode) {
    case 'equal': {
      const memberIds = split.memberIds
        .filter((id) => idMap.has(id))
        .map((id) => idMap.get(id) as MemberId);
      return memberIds.length > 0 ? { mode: 'equal', memberIds } : null;
    }

    case 'weighted': {
      const weights = new Map<MemberId, number>();
      for (const [id, weight] of split.weights) {
        const mapped = idMap.get(id);
        if (mapped !== undefined) weights.set(mapped, weight);
      }
      return weights.size > 0 ? { mode: 'weighted', weights } : null;
    }

    case 'percentage': {
      const kept: [MemberId, number][] = [];
      for (const [id, percentage] of split.percentages) {
        const mapped = idMap.get(id);
        if (mapped !== undefined) kept.push([mapped, percentage]);
      }
      if (kept.length === 0) return null;

      // Retirer quelqu'un d'un 50/30/20 laisserait un total de 80, que
      // `computeSplit` refuserait. On remet donc les parts restantes à
      // l'échelle, en conservant leur rapport entre elles.
      const total = kept.reduce((acc, [, p]) => acc + p, 0);
      if (total <= 0) return null;

      const percentages = new Map<MemberId, number>();
      let assigned = 0;
      kept.forEach(([id, p], index) => {
        if (index === kept.length - 1) {
          // Le dernier absorbe l'arrondi, pour que la somme vaille exactement
          // 100 et non 99,99 à cause des flottants.
          percentages.set(id, Math.round((100 - assigned) * 100) / 100);
          return;
        }
        const scaled = Math.round(((p * 100) / total) * 100) / 100;
        assigned += scaled;
        percentages.set(id, scaled);
      });
      return { mode: 'percentage', percentages };
    }

    case 'prorata': {
      const weights = new Map<MemberId, number>();
      for (const [id, weight] of split.weights) {
        const mapped = idMap.get(id);
        if (mapped !== undefined) weights.set(mapped, weight);
      }
      return weights.size > 0 ? { mode: 'prorata', weights } : null;
    }

    case 'fixed': {
      const amounts = new Map<MemberId, Money>();
      for (const [id, amount] of split.amounts) {
        const mapped = idMap.get(id);
        if (mapped !== undefined) amounts.set(mapped, amount);
      }
      return amounts.size > 0 ? { mode: 'fixed', amounts } : null;
    }
  }
}
