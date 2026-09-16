import { money, type Money } from './money.js';
import { isMemberPresentOn } from './presence.js';
import type { MemberProjection } from './projections.js';
import { allocateProportionally, type MemberId } from './split.js';

/**
 * Répartition au prorata des jours de présence (V1.1, lot B, règle 3).
 *
 * Le cas que toutes les applications concurrentes obligent à traiter dans un
 * tableur : quelqu'un arrive le 12, le loyer du mois tombe quand même en
 * entier. Le propriétaire veut ses 1000 €, la question n'est pas *combien le
 * groupe paie* mais *qui paie quoi*.
 *
 * C'est pourquoi le montant total ne bouge jamais : il est redistribué entre
 * les présents, pondéré par leur part habituelle **et** par leur nombre de
 * jours. Réduire le total à la place laisserait un trou à combler par
 * personne.
 */

/** Nombre de jours du mois `YYYY-MM`, février et années bissextiles compris. */
export function daysInMonth(month: string): number {
  const [year, monthNumber] = month.split('-').map(Number);
  // Le jour 0 du mois suivant est le dernier jour de celui-ci — la règle
  // bissextile est alors celle du calendrier, pas une que l'on réécrit.
  return new Date(year ?? 1970, monthNumber ?? 1, 0).getDate();
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/**
 * Combien de jours ce membre a-t-il été présent sur le mois donné ?
 *
 * Bornes incluses des deux côtés, comme `isMemberPresentOn` : arriver le 12
 * compte le 12, partir le 20 compte le 20. Une date d'entrée ou de sortie
 * inconnue (`null`) ne borne rien de ce côté-là — le membre est alors présent
 * du premier au dernier jour du mois, ce qui redonne exactement la répartition
 * classique pour tous les groupes qui n'ont jamais daté personne.
 */
export function daysPresentInMonth(member: MemberProjection, month: string): number {
  const total = daysInMonth(month);
  let count = 0;
  for (let day = 1; day <= total; day += 1) {
    if (isMemberPresentOn(member, `${month}-${pad(day)}`)) count += 1;
  }
  return count;
}

export interface ProratedShare {
  readonly memberId: MemberId;
  /** Ce que la répartition du modèle donnerait sur un mois complet. */
  readonly fullMonthShare: Money;
  readonly daysPresent: number;
  readonly daysInMonth: number;
  readonly share: Money;
}

/**
 * Applique le prorata à une ventilation déjà calculée pour un mois complet.
 *
 * `fullMonthShares` est ce que produit `computeSplit` sur le modèle récurrent,
 * sans tenir compte des présences. On s'en sert comme pondération de base, de
 * sorte qu'un profil « 40/40/20 » reste un 40/40/20 entre gens présents tout
 * le mois, et se déforme uniquement à cause des jours manquants.
 *
 * Le détail est rendu avec le résultat (jours comptés, part pleine) : la
 * feuille de route l'exige explicitement — « aperçu détaillé du prorata, jours
 * comptés visibles, aucune boîte noire ». Quelqu'un qui paie 312,90 € au lieu
 * de 500 € doit pouvoir vérifier le calcul sans nous croire sur parole.
 */
export function computeProratedShares(
  total: Money,
  fullMonthShares: ReadonlyMap<MemberId, Money>,
  members: readonly MemberProjection[],
  month: string,
): ProratedShare[] {
  const monthLength = daysInMonth(month);
  const byId = new Map(members.map((m) => [m.memberId, m]));

  const weights = new Map<MemberId, number>();
  const presence = new Map<MemberId, number>();

  for (const [memberId, fullShare] of fullMonthShares) {
    const member = byId.get(memberId);
    // Un membre absent de la liste fournie n'a aucune présence connue : on le
    // considère là tout le mois plutôt que de le faire disparaître d'une
    // dépense à laquelle le modèle l'associe explicitement.
    const days = member ? daysPresentInMonth(member, month) : monthLength;
    presence.set(memberId, days);
    weights.set(memberId, fullShare * days);
  }

  const totalWeight = [...weights.values()].reduce((acc, w) => acc + w, 0);
  if (totalWeight <= 0) {
    throw new RangeError(
      `Aucun membre présent en ${month} : cette dépense récurrente n'a personne à qui être répartie.`,
    );
  }

  const allocated = allocateProportionally(total, weights);

  return [...fullMonthShares.keys()].map((memberId) => ({
    memberId,
    fullMonthShare: fullMonthShares.get(memberId) as Money,
    daysPresent: presence.get(memberId) as number,
    daysInMonth: monthLength,
    share: allocated.get(memberId) ?? money(0),
  }));
}

/** La ventilation seule, pour les appelants qui n'ont pas besoin du détail. */
export function proratedSplit(
  total: Money,
  fullMonthShares: ReadonlyMap<MemberId, Money>,
  members: readonly MemberProjection[],
  month: string,
): Map<MemberId, Money> {
  const shares = computeProratedShares(total, fullMonthShares, members, month);
  return new Map(shares.map((s) => [s.memberId, s.share]));
}
