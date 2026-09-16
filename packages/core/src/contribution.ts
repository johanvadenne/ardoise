import { byAscendingSeq, type DomainEvent } from './events.js';
import { money, type Money } from './money.js';
import type { MemberId } from './split.js';

/**
 * Contributions non monétaires (V2, lot B4).
 *
 * Quelqu'un fait 400 km pour aller chercher le matériel, quelqu'un d'autre
 * héberge tout le monde deux nuits. Rien n'a été payé, et pourtant quelque
 * chose a été donné. Sans moyen de le compter, ces apports disparaissent des
 * soldes et seules les dépenses en euros comptent — ce qui est faux.
 *
 * **La règle non négociable du lot : rien ne compte sans acceptation explicite
 * de ceux qui en portent la charge.** Une valorisation décidée seul — « mon
 * week-end d'hébergement vaut 300 € » — crée plus de conflits qu'elle n'en
 * résout. Tant que tous les bénéficiaires n'ont pas dit oui, la contribution
 * existe, se lit, et ne déplace **aucun** solde.
 *
 * Il n'y a donc ni acceptation tacite, ni délai au bout duquel ça passe tout
 * seul : ce serait exactement la valorisation unilatérale que la règle
 * interdit, avec une étape de plus.
 */

/** Ce qu'on apporte, quand ce n'est pas de l'argent. */
export type ContributionKind =
  /** Des kilomètres, valorisés par un barème. */
  | 'mileage'
  /** Un hébergement, du temps, du matériel prêté : une valeur annoncée telle quelle. */
  | 'valued';

export type ContributionStatus =
  /** Proposée : tous les bénéficiaires n'ont pas encore répondu. Ne compte pas. */
  | 'pending'
  /** Acceptée par tous ceux qui en portent une part. Compte comme une avance. */
  | 'accepted'
  /** Refusée par au moins un bénéficiaire. Ne compte pas, et reste lisible. */
  | 'rejected';

/**
 * Le détail d'un calcul kilométrique, conservé avec la contribution.
 *
 * Le barème est **figé au moment de la proposition**, exactement comme le taux
 * de change d'une dépense en devise étrangère (lot B2) : changer le barème du
 * groupe l'an prochain ne doit pas réécrire ce qui a déjà été accepté.
 */
export interface MileageDetail {
  readonly distanceKm: number;
  /** Centimes par kilomètre, tels qu'appliqués ce jour-là. */
  readonly ratePerKmCents: number;
}

export interface ContributionProjection {
  readonly contributionId: string;
  /** Celui qui a contribué — il sera crédité si le groupe accepte. */
  readonly memberId: MemberId;
  readonly kind: ContributionKind;
  readonly label: string;
  readonly date: string;
  /** La valeur retenue, en centimes de la devise du groupe. */
  readonly amount: Money;
  /** Qui en profite, et pour combien. */
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly mileage?: MileageDetail | undefined;
  readonly note?: string | undefined;
  /** Qui a explicitement accepté. */
  readonly acceptedBy: readonly MemberId[];
  /** Qui a explicitement refusé, et pourquoi si la raison a été donnée. */
  readonly rejectedBy: readonly { readonly memberId: MemberId; readonly reason?: string }[];
  readonly status: ContributionStatus;
}

/**
 * Le barème kilométrique par défaut, en centimes par kilomètre.
 *
 * Ordre de grandeur du barème fiscal français pour une voiture de puissance
 * moyenne. **Ce n'est ni un conseil fiscal, ni une valeur officielle** : c'est
 * une valeur de départ raisonnable pour un partage entre amis, que le groupe
 * peut changer, et qui est de toute façon figée dans chaque contribution au
 * moment où elle est proposée.
 */
export const DEFAULT_MILEAGE_RATE_CENTS = 64;

/** La valeur de N kilomètres au barème donné, arrondie au centime. */
export function mileageValue(distanceKm: number, ratePerKmCents: number): Money {
  if (!(distanceKm > 0) || !Number.isFinite(distanceKm)) {
    throw new RangeError(`Distance invalide : ${distanceKm}.`);
  }
  if (!(ratePerKmCents > 0) || !Number.isFinite(ratePerKmCents)) {
    throw new RangeError(`Barème invalide : ${ratePerKmCents}.`);
  }
  return money(Math.round(distanceKm * ratePerKmCents));
}

/**
 * Ceux dont l'accord est nécessaire : les bénéficiaires, sauf le contributeur.
 *
 * S'accepter soi-même ne veut rien dire, et l'exiger bloquerait une
 * contribution dont le contributeur est aussi bénéficiaire — le cas courant,
 * puisqu'il fait le trajet avec les autres.
 */
export function approversOf(contribution: {
  readonly memberId: MemberId;
  /** Seules les clés sont lues : la forme des parts n'a pas d'importance ici. */
  readonly shares: ReadonlyMap<MemberId, unknown>;
}): MemberId[] {
  return [...contribution.shares.keys()].filter((id) => id !== contribution.memberId);
}

/**
 * L'état d'une contribution : refusée dès un seul refus, acceptée seulement à
 * l'unanimité des bénéficiaires.
 *
 * Un seul refus suffit à bloquer, et c'est voulu : celui qui devrait payer une
 * part qu'il juge excessive doit pouvoir dire non tout seul. La discussion se
 * poursuit hors de l'application, et le contributeur peut reproposer une autre
 * valeur — une nouvelle contribution, pas une modification de celle-ci.
 */
export function contributionStatus(contribution: {
  readonly memberId: MemberId;
  readonly shares: ReadonlyMap<MemberId, unknown>;
  readonly acceptedBy: readonly MemberId[];
  readonly rejectedBy: readonly { readonly memberId: MemberId }[];
}): ContributionStatus {
  if (contribution.rejectedBy.length > 0) return 'rejected';

  const approvers = approversOf(contribution);
  // Personne d'autre ne porte de part : il n'y a rien à quoi s'opposer, et la
  // contribution ne peut de toute façon déplacer aucun solde (le contributeur
  // est crédité de ce qu'il porte lui-même).
  if (approvers.length === 0) return 'accepted';

  const accepted = new Set(contribution.acceptedBy);
  return approvers.every((id) => accepted.has(id)) ? 'accepted' : 'pending';
}

/**
 * Reconstruit toutes les contributions du journal.
 *
 * Tenues à part des dépenses, comme les prêts et les cautions : une
 * contribution n'est pas une dépense, elle n'a pas de justificatif, elle se lit
 * différemment, et surtout elle peut être en attente — état qu'une dépense
 * n'a pas.
 */
export function computeContributions(
  events: readonly DomainEvent[],
): Map<string, ContributionProjection> {
  const contributions = new Map<string, ContributionProjection>();
  const tombstones = new Set<string>();

  for (const event of byAscendingSeq(events)) {
    switch (event.type) {
      case 'contribution.proposed': {
        const { contributionId } = event.payload;
        if (tombstones.has(contributionId)) break;
        const base = {
          contributionId,
          memberId: event.payload.memberId,
          kind: event.payload.kind,
          label: event.payload.label,
          date: event.payload.date,
          amount: event.payload.amount,
          shares: event.payload.shares,
          ...(event.payload.mileage !== undefined ? { mileage: event.payload.mileage } : {}),
          ...(event.payload.note !== undefined ? { note: event.payload.note } : {}),
          // Une nouvelle proposition repart de zéro : les réponses portaient sur
          // une valeur qui n'est plus celle-ci.
          acceptedBy: [],
          rejectedBy: [],
        };
        contributions.set(contributionId, { ...base, status: contributionStatus(base) });
        break;
      }

      case 'contribution.accepted': {
        const existing = contributions.get(event.payload.contributionId);
        if (!existing) break;
        // Accepter après avoir refusé retire le refus : on change d'avis, on ne
        // s'additionne pas à soi-même.
        const acceptedBy = [...new Set([...existing.acceptedBy, event.payload.memberId])];
        const rejectedBy = existing.rejectedBy.filter((r) => r.memberId !== event.payload.memberId);
        const next = { ...existing, acceptedBy, rejectedBy };
        contributions.set(event.payload.contributionId, {
          ...next,
          status: contributionStatus(next),
        });
        break;
      }

      case 'contribution.rejected': {
        const existing = contributions.get(event.payload.contributionId);
        if (!existing) break;
        const acceptedBy = existing.acceptedBy.filter((id) => id !== event.payload.memberId);
        const rejectedBy = [
          ...existing.rejectedBy.filter((r) => r.memberId !== event.payload.memberId),
          {
            memberId: event.payload.memberId,
            ...(event.payload.reason !== undefined ? { reason: event.payload.reason } : {}),
          },
        ];
        const next = { ...existing, acceptedBy, rejectedBy };
        contributions.set(event.payload.contributionId, {
          ...next,
          status: contributionStatus(next),
        });
        break;
      }

      case 'contribution.withdrawn':
        // Pierre tombale définitive, comme pour une dépense supprimée : une
        // proposition rejouée dans le désordre ne doit jamais la ressusciter.
        tombstones.add(event.payload.contributionId);
        contributions.delete(event.payload.contributionId);
        break;

      default:
        break;
    }
  }

  return contributions;
}

/** Celles qui comptent réellement dans les soldes : les acceptées, et elles seules. */
export function acceptedContributions(
  contributions: Iterable<ContributionProjection>,
): ContributionProjection[] {
  return [...contributions].filter((c) => c.status === 'accepted');
}
