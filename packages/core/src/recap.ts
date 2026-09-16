import type { NotificationLevel } from './events.js';
import { advancedBy } from './expense.js';
import { ZERO, type Money } from './money.js';
import type { MemberProjection, Projections } from './projections.js';
import type { MemberId } from './split.js';

/**
 * Récapitulatif mensuel (V1.1, lot C).
 *
 * Le lot C attaque l'indicateur le plus à risque du produit : un groupe ne sert
 * à rien si un seul colocataire l'ouvre. L'idée est qu'un membre puisse tout
 * suivre **sans rien installer** — un email par mois à la clôture, et un lien
 * de consultation en lecture seule.
 *
 * Tout ce fichier est pur : il décide quoi dire, jamais comment l'envoyer.
 * L'envoi vit derrière `EmailProvider`, côté API.
 */

export interface RecapLine {
  readonly label: string;
  readonly date: string;
  readonly amount: Money;
  /** Ce que cette dépense a coûté à ce membre précisément. */
  readonly share: Money;
  readonly paidByMe: boolean;
}

export interface MonthlyRecap {
  readonly memberId: MemberId;
  readonly memberName: string;
  readonly month: string;
  /** Solde du membre à la clôture : positif, on lui doit ; négatif, il doit. */
  readonly balance: Money;
  /** Ce qu'il a avancé dans le mois. */
  readonly paid: Money;
  /** Ce qui lui a été imputé dans le mois. */
  readonly owed: Money;
  /** Total dépensé par tout le groupe sur le mois. */
  readonly groupTotal: Money;
  readonly lines: readonly RecapLine[];
}

/**
 * Ce qu'un membre doit lire dans son email de fin de mois : son solde, ses
 * dépenses, le total du groupe. Rien de plus — un récapitulatif qu'on ne lit
 * pas en trente secondes n'est pas lu.
 */
export function computeMonthlyRecap(
  projections: Projections,
  balances: ReadonlyMap<MemberId, Money>,
  memberId: MemberId,
  month: string,
): MonthlyRecap | null {
  const member = projections.members.get(memberId);
  if (!member) return null;

  const lines: RecapLine[] = [];
  let paid = 0;
  let owed = 0;
  let groupTotal = 0;

  const monthly = [...projections.expenses.values()]
    .filter((expense) => expense.date.startsWith(month))
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  for (const expense of monthly) {
    groupTotal += expense.amount;
    const share = expense.shares.get(memberId);
    // Ce que *ce* membre a avancé sur cette dépense : le montant entier s'il
    // était seul payeur, sa part d'avance si plusieurs ont mis au pot.
    const advanced = advancedBy(expense.payers, memberId);
    const paidByMe = advanced > 0;
    paid += advanced;
    if (share !== undefined) owed += share;

    // Une dépense qui ne le concerne ni comme payeur ni comme participant n'a
    // rien à faire dans *son* récapitulatif : le total du groupe suffit.
    if (share !== undefined || paidByMe) {
      lines.push({
        label: expense.label,
        date: expense.date,
        amount: expense.amount,
        share: (share ?? ZERO) as Money,
        paidByMe,
      });
    }
  }

  return {
    memberId,
    memberName: member.name,
    month,
    balance: (balances.get(memberId) ?? ZERO) as Money,
    paid: paid as Money,
    owed: owed as Money,
    groupTotal: groupTotal as Money,
    lines,
  };
}

/**
 * Ce membre doit-il recevoir cet envoi, vu son niveau de préférence ?
 *
 * `closures` laisse passer le récapitulatif mensuel et rien d'autre : c'est le
 * niveau de quelqu'un qui veut savoir où il en est sans être sollicité le reste
 * du temps. `none` ne laisse rien passer — et doit rester tenu, sans exception
 * « juste cette fois ».
 */
export function wantsNotification(
  member: Pick<MemberProjection, 'notificationLevel'>,
  kind: 'recap' | 'nudge',
): boolean {
  const level: NotificationLevel = member.notificationLevel;
  if (level === 'none') return false;
  if (level === 'closures') return kind === 'recap';
  return true;
}

/**
 * Les membres qui n'ont rien saisi depuis `days` jours (V1.1, lot C —
 * « relance de saisie »).
 *
 * Compté sur la date de la **dépense**, pas sur celle de sa saisie : quelqu'un
 * qui entre le lundi ses courses du week-end n'est pas inactif. Et un groupe
 * sans aucune dépense ne déclenche rien — relancer quelqu'un dans un groupe
 * vide serait reprocher à un seul ce que personne n'a fait.
 */
export function membersInactiveSince(
  projections: Projections,
  today: string,
  days = 14,
): MemberProjection[] {
  const expenses = [...projections.expenses.values()];
  if (expenses.length === 0) return [];

  const cutoff = shiftDays(today, -days);
  // Quiconque a avancé quoi que ce soit récemment est actif — y compris celui
  // qui n'a complété qu'une partie d'une dépense payée à plusieurs.
  const recentPayers = new Set(
    expenses
      .filter((expense) => expense.date > cutoff)
      .flatMap((expense) => [...expense.payers.keys()]),
  );

  return [...projections.members.values()].filter(
    (member) =>
      !member.removed && !recentPayers.has(member.memberId) && wantsNotification(member, 'nudge'),
  );
}

/** Décale une date `YYYY-MM-DD` de N jours, sans jamais passer par un fuseau. */
function shiftDays(date: string, delta: number): string {
  const [year, month, day] = date.split('-').map(Number);
  const shifted = new Date(Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + delta));
  return shifted.toISOString().slice(0, 10);
}
