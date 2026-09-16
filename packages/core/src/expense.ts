import type { ForeignAmount } from './exchange.js';
import type { AnyExpenseCreatedPayload, AnyExpenseUpdatedPayload } from './events.js';
import { sum, type Money } from './money.js';
import type { MemberId } from './split.js';

/**
 * La normalisation multi-versions du rejeu (V1.2, lot E).
 *
 * **Une seule fonction connaît l'existence des versions.** Tout le reste du
 * moteur — soldes, projections, exports — travaille sur la forme interne
 * ci-dessous et n'a jamais à savoir si l'événement venait d'une v1 ou d'une v2.
 * C'est ce qui permet d'ajouter une v3 un jour sans relire vingt fichiers.
 *
 * Le journal, lui, n'est **jamais réécrit** : une v1 reste une v1 en base, pour
 * toujours. On la lit différemment, on ne la transforme pas.
 */

/** Une dépense telle que le moteur la manipule, quelle que soit sa version. */
export interface NormalizedExpense {
  readonly expenseId: string;
  readonly label: string;
  readonly date: string;
  /**
   * Les avances : qui a sorti combien. Une dépense v1 en a exactement une,
   * couvrant la totalité du montant.
   */
  readonly payers: ReadonlyMap<MemberId, Money>;
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly category?: string | undefined;
  readonly recurringId?: string | undefined;
  /**
   * Ce qui a réellement été payé, quand ce n'était pas dans la devise du groupe
   * (V2, lot B2). Absent pour l'immense majorité des dépenses.
   *
   * Strictement descriptif : `amount` et `shares` sont **déjà** dans la devise
   * du groupe, et aucun calcul de solde ne relit ce champ.
   */
  readonly original?: ForeignAmount | undefined;
}

/**
 * Ramène n'importe quelle version de payload à la forme interne.
 *
 * La règle qui rend la migration gratuite (lot A, règle 4) : « une dépense V1
 * est équivalente à une dépense avec une seule avance couvrant 100 % du
 * montant ». C'est littéralement ce que fait la branche `v: 1`.
 *
 * La v3 n'ajoute qu'une provenance : ses montants sont déjà convertis, donc
 * elle se normalise comme une v2 avec un champ de plus. C'est tout l'intérêt
 * d'avoir converti à la saisie plutôt qu'à la lecture.
 */
export function normalizeExpense(
  payload: AnyExpenseCreatedPayload | AnyExpenseUpdatedPayload,
): NormalizedExpense {
  const common = {
    expenseId: payload.expenseId,
    label: payload.label,
    date: payload.date,
    amount: payload.amount,
    shares: payload.shares,
    ...(payload.category !== undefined ? { category: payload.category } : {}),
    ...(payload.recurringId !== undefined ? { recurringId: payload.recurringId } : {}),
  };

  if (payload.v === 3) {
    return { ...common, payers: payload.payers, original: payload.original };
  }

  if (payload.v === 2) {
    return { ...common, payers: payload.payers };
  }

  return { ...common, payers: new Map([[payload.payerId, payload.amount]]) };
}

/**
 * Le payeur unique, quand il n'y en a qu'un — le cas de l'immense majorité des
 * dépenses, et le seul que sait représenter un événement v1.
 *
 * Renvoie `null` dès qu'il y a plusieurs avances : mieux vaut que l'appelant
 * doive traiter le cas explicitement que de lui rendre « le premier », qui
 * serait faux la moitié du temps.
 */
export function solePayer(payers: ReadonlyMap<MemberId, Money>): MemberId | null {
  if (payers.size !== 1) return null;
  return [...payers.keys()][0] as MemberId;
}

/** Ce que ce membre a avancé sur cette dépense, zéro s'il n'a rien avancé. */
export function advancedBy(payers: ReadonlyMap<MemberId, Money>, memberId: MemberId): Money {
  return payers.get(memberId) ?? (0 as Money);
}

export class ExpenseIntegrityError extends Error {}

/**
 * Les avances totalisent-elles exactement le montant ?
 *
 * Contrôle bloquant à la saisie (lot A, règle 2), et revérifié ici parce que
 * c'est cet invariant qui garantit que la somme des soldes reste nulle. Un
 * écart d'un centime entre les avances et le montant créerait de l'argent à
 * partir de rien — exactement le genre de corruption silencieuse contre
 * laquelle toute cette version se protège.
 */
export function assertPayersCoverAmount(
  payers: ReadonlyMap<MemberId, Money>,
  amount: Money,
): void {
  if (payers.size === 0) {
    throw new ExpenseIntegrityError('Une dépense doit avoir au moins un payeur.');
  }
  const advanced = sum([...payers.values()]);
  if (advanced !== amount) {
    throw new ExpenseIntegrityError(
      `Les avances totalisent ${advanced} centimes pour un montant de ${amount}.`,
    );
  }
}
