import type { MemberProjection } from './projections.js';
import type { MemberId } from './split.js';

/**
 * Répartition au prorata des poids relatifs (V2, lot B1).
 *
 * Deux colocataires, l'un gagne 1 600 €, l'autre 3 200 € : le 50/50 est
 * mathématiquement égal et humainement injuste. Ce module donne de quoi
 * répartir autrement — **sans jamais manipuler un revenu**, seulement des poids
 * relatifs que chacun choisit pour lui-même.
 */

/** Poids par défaut de quelqu'un qui n'en a jamais réglé : une part comme tout le monde. */
export const DEFAULT_WEIGHT = 1;

/**
 * Le poids applicable à une date donnée.
 *
 * Le dernier poids dont la date d'effet ne dépasse pas `date`. Une dépense de
 * mars se répartit donc avec le poids de mars, même si celui d'avril a changé
 * depuis : **rien n'est jamais rétroactif**, et c'est ce qui rend sûr le fait de
 * corriger son poids sans toucher aux périodes déjà closes.
 */
export function weightOn(member: MemberProjection, date: string): number {
  let applicable = DEFAULT_WEIGHT;
  for (const entry of member.weights) {
    if (entry.effectiveDate > date) break;
    applicable = entry.weight;
  }
  return applicable;
}

/** Les poids de plusieurs membres à une date, prêts pour `computeSplit`. */
export function weightsOn(
  members: Iterable<MemberProjection>,
  memberIds: readonly MemberId[],
  date: string,
): Map<MemberId, number> {
  const byId = new Map([...members].map((m) => [m.memberId, m]));
  const resolved = new Map<MemberId, number>();
  for (const memberId of memberIds) {
    const member = byId.get(memberId);
    resolved.set(memberId, member ? weightOn(member, date) : DEFAULT_WEIGHT);
  }
  return resolved;
}

/**
 * Le pourcentage que chacun porte, arrondi pour l'affichage.
 *
 * C'est **la seule chose que le groupe voit** : « Alice porte 40 % » est une
 * décision commune, « Alice gagne 1 600 € » ne regarde qu'elle.
 */
export function sharePercentages(weights: ReadonlyMap<MemberId, number>): Map<MemberId, number> {
  const total = [...weights.values()].reduce((sum, w) => sum + w, 0);
  const percentages = new Map<MemberId, number>();
  if (total <= 0) return percentages;
  for (const [memberId, weight] of weights) {
    percentages.set(memberId, Math.round((weight / total) * 1000) / 10);
  }
  return percentages;
}
