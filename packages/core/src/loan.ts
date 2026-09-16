import type { DomainEvent } from './events.js';
import { add, subtract, ZERO, type Money } from './money.js';
import type { MemberId } from './split.js';

/**
 * Prêts entre membres (V1.2, lot C).
 *
 * « Je te dépanne de 200 €, tu me rends quand tu peux. » Jusqu'ici les gens
 * créaient une fausse dépense imputée à 100 % sur une personne, ce qui polluait
 * tous les totaux du groupe : le « total dépensé ce mois » comptait un
 * dépannage personnel comme une course commune.
 *
 * ── Les deux règles à ne jamais perdre de vue ──
 *
 * 1. **Un prêt n'entre jamais dans les totaux de dépenses.** Ce n'est pas une
 *    dépense partagée, c'est de l'argent qui va d'une poche à une autre et qui
 *    revient. `computeBalances` l'ignore, comme il ignore les cautions.
 * 2. **Les soldes de prêts sont calculés à part des charges courantes.** C'est
 *    le point que la feuille de route dit le plus important : mélanger un
 *    dépannage personnel aux charges du mois rend la lecture du solde
 *    inexploitable. « Tu me dois 12 € » et « tu me dois 212 € dont 200 € de
 *    dépannage » ne veulent pas dire la même chose.
 */

export interface LoanProjection {
  readonly loanId: string;
  readonly lenderId: MemberId;
  readonly borrowerId: MemberId;
  readonly amount: Money;
  /** Jour du prêt, `YYYY-MM-DD`. */
  readonly date: string;
  readonly note: string | null;
  /** Échéance indicative, jamais bloquante. */
  readonly dueDate: string | null;
  /** Cumul des remboursements. Peut dépasser `amount` si quelqu'un rend trop. */
  readonly repaidAmount: Money;
  readonly cancelled: boolean;
}

/** Ce qu'il reste à rendre. Négatif si l'emprunteur a rendu plus que prévu. */
export function remainingOn(loan: LoanProjection): Money {
  return subtract(loan.amount, loan.repaidAmount);
}

/**
 * Un prêt est « actif » tant qu'il n'est ni annulé ni entièrement remboursé.
 * C'est cette notion que compte la limite du forfait gratuit.
 */
export function isLoanActive(loan: LoanProjection): boolean {
  return !loan.cancelled && remainingOn(loan) > 0;
}

/**
 * Reconstruit les prêts depuis le journal.
 *
 * Volontairement une fonction séparée de `computeProjections` : les prêts ne
 * sont pas des dépenses, et les tenir à l'écart dans le code aide à les tenir à
 * l'écart dans les calculs.
 */
export function computeLoans(events: readonly DomainEvent[]): Map<string, LoanProjection> {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  const loans = new Map<string, LoanProjection>();

  for (const event of ordered) {
    switch (event.type) {
      case 'loan.created': {
        const { loanId, lenderId, borrowerId, amount, date, note, dueDate } = event.payload;
        loans.set(loanId, {
          loanId,
          lenderId,
          borrowerId,
          amount,
          date,
          note: note ?? null,
          dueDate: dueDate ?? null,
          repaidAmount: ZERO,
          cancelled: false,
        });
        break;
      }
      case 'loan.updated': {
        const existing = loans.get(event.payload.loanId);
        if (!existing) break;
        loans.set(event.payload.loanId, {
          ...existing,
          amount: event.payload.amount,
          date: event.payload.date,
          note: event.payload.note ?? null,
          dueDate: event.payload.dueDate ?? null,
        });
        break;
      }
      case 'loan.repaid': {
        const existing = loans.get(event.payload.loanId);
        if (!existing) break;
        // Les remboursements s'accumulent. On ne plafonne pas à la valeur du
        // prêt : si quelqu'un a rendu 210 € pour 200 €, c'est un fait, et le
        // solde doit dire que le prêteur lui doit maintenant 10 €.
        loans.set(event.payload.loanId, {
          ...existing,
          repaidAmount: add(existing.repaidAmount, event.payload.amount),
        });
        break;
      }
      case 'loan.cancelled': {
        const existing = loans.get(event.payload.loanId);
        if (!existing) break;
        // Annulé, pas supprimé : l'historique reste lisible, comme pour un
        // membre retiré.
        loans.set(event.payload.loanId, { ...existing, cancelled: true });
        break;
      }
      default:
        break;
    }
  }

  return loans;
}

/**
 * Les soldes **de prêts**, strictement séparés des soldes de charges.
 *
 * Positif : on doit de l'argent à cette personne. Négatif : elle en doit. La
 * somme vaut toujours zéro, comme pour les charges — c'est le même invariant,
 * appliqué à un registre distinct.
 */
export function computeLoanBalances(loans: Iterable<LoanProjection>): Map<MemberId, Money> {
  const balances = new Map<MemberId, Money>();
  const credit = (id: MemberId, amount: Money): void => {
    balances.set(id, add(balances.get(id) ?? ZERO, amount));
  };
  const debit = (id: MemberId, amount: Money): void => {
    balances.set(id, subtract(balances.get(id) ?? ZERO, amount));
  };

  for (const loan of loans) {
    // Un prêt annulé n'a jamais eu lieu du point de vue des soldes : ni dette,
    // ni créance. C'est ce qui le distingue d'un prêt soldé.
    if (loan.cancelled) continue;

    const outstanding = remainingOn(loan);
    if (outstanding === 0) continue;

    credit(loan.lenderId, outstanding);
    debit(loan.borrowerId, outstanding);
  }

  return balances;
}

/**
 * Charges et prêts additionnés — le « solde net », que la feuille de route
 * veut **désactivé par défaut**.
 *
 * Une option, jamais un comportement imposé : quelqu'un qui veut voir « ce
 * qu'on se doit en tout » doit pouvoir, mais personne ne doit découvrir un
 * dépannage de 200 € fondu dans les courses du mois sans l'avoir demandé.
 */
export function mergeBalances(
  chargeBalances: ReadonlyMap<MemberId, Money>,
  loanBalances: ReadonlyMap<MemberId, Money>,
): Map<MemberId, Money> {
  const merged = new Map<MemberId, Money>(chargeBalances);
  for (const [memberId, amount] of loanBalances) {
    merged.set(memberId, add(merged.get(memberId) ?? ZERO, amount));
  }
  return merged;
}

/** Les prêts dont l'échéance est passée et qu'il reste à rembourser. */
export function overdueLoans(
  loans: Iterable<LoanProjection>,
  today: string,
): LoanProjection[] {
  return [...loans].filter(
    (loan) => isLoanActive(loan) && loan.dueDate !== null && loan.dueDate < today,
  );
}
