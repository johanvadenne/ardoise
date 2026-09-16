import { acceptedContributions, computeContributions } from './contribution.js';
import type { DomainEvent } from './events.js';
import { fundCallTransfers } from './fund-call.js';
import { normalizeExpense } from './expense.js';
import { add, type Money, subtract, ZERO } from './money.js';
import type { MemberId } from './split.js';

interface ExpenseState {
  /** Les avances, déjà normalisées : une v1 en a une seule, couvrant tout. */
  readonly payers: ReadonlyMap<MemberId, Money>;
  readonly shares: ReadonlyMap<MemberId, Money>;
}

interface SettlementState {
  readonly fromMemberId: MemberId;
  readonly toMemberId: MemberId;
  readonly amount: Money;
}

/**
 * Balances are never stored, only ever recalculated from the event journal.
 * Replaying out of order is safe: events are sorted by server `seq` first,
 * and each entity's state is the payload of its most recent event.
 */
export function computeBalances(events: readonly DomainEvent[]): Map<MemberId, Money> {
  const ordered = [...events].sort((a, b) => a.seq - b.seq);

  const expenses = new Map<string, ExpenseState | null>();
  const settlements = new Map<string, SettlementState | null>();

  for (const event of ordered) {
    switch (event.type) {
      case 'expense.created':
      case 'expense.updated':
        // A deletion is a permanent tombstone: a stray update replayed after
        // it (out of order, or a bug upstream) must never resurrect it.
        if (expenses.get(event.payload.expenseId) === null) break;
        {
          // Le seul endroit du calcul des soldes qui connaisse les versions :
          // `normalizeExpense` ramène v1 et v2 à la même forme.
          const normalized = normalizeExpense(event.payload);
          expenses.set(event.payload.expenseId, {
            payers: normalized.payers,
            shares: normalized.shares,
          });
        }
        break;
      case 'expense.deleted':
        expenses.set(event.payload.expenseId, null);
        break;
      case 'settlement.created':
        if (settlements.get(event.payload.settlementId) === null) break;
        settlements.set(event.payload.settlementId, {
          fromMemberId: event.payload.fromMemberId,
          toMemberId: event.payload.toMemberId,
          amount: event.payload.amount,
        });
        break;
      case 'settlement.deleted':
        settlements.set(event.payload.settlementId, null);
        break;
      // Tout ce qui ne déplace pas d'argent entre les membres, listé
      // explicitement plutôt qu'ignoré par omission — pour que l'intention se
      // lise, et qu'un futur type d'événement ne se glisse pas ici par erreur.
      //
      // `deposit.*` en fait partie : une caution n'est pas une dépense
      // partagée, elle n'entre **jamais** dans les soldes courants (V1.1,
      // lot B). C'est une règle du produit, pas un oubli.
      //
      // `loan.*` non plus (V1.2, lot C, règle 3) : un dépannage personnel n'est
      // pas une charge partagée. Les prêts ont leur propre calcul dans
      // `loan.ts`, tenu à l'écart pour que « tu me dois 12 € » ne devienne
      // jamais « tu me dois 212 € » sans qu'on l'ait demandé.
      //
      // `contribution.*` (V2, lot B4) est le seul cas qui ne soit pas vraiment
      // ignoré : ces événements sont traités **après** cette boucle, parce
      // qu'une contribution ne compte que si tous ses bénéficiaires l'ont
      // acceptée — un état qui ne se lit pas événement par événement, mais sur
      // l'ensemble. Ils figurent ici pour que la liste reste exhaustive.
      case 'member.added':
      case 'member.removed':
      case 'member.joined':
      case 'member.left':
      case 'member.rejoined':
      case 'period.closed':
      case 'period.reopened':
      case 'member.notification_prefs_updated':
      case 'member.weight_set':
      case 'member.role_set':
      case 'device.revoked':
      case 'contribution.proposed':
      case 'contribution.accepted':
      case 'contribution.rejected':
      case 'contribution.withdrawn':
      case 'fund_call.created':
      case 'fund_call.updated':
      case 'fund_call.contributed':
      case 'fund_call.converted':
      case 'fund_call.cancelled':
      case 'deposit.paid':
      case 'deposit.refunded':
      case 'loan.created':
      case 'loan.updated':
      case 'loan.repaid':
      case 'loan.cancelled':
        break;
    }
  }

  const balances = new Map<MemberId, Money>();
  const credit = (id: MemberId, amount: Money): void => {
    balances.set(id, add(balances.get(id) ?? ZERO, amount));
  };
  const debit = (id: MemberId, amount: Money): void => {
    balances.set(id, subtract(balances.get(id) ?? ZERO, amount));
  };

  for (const expense of expenses.values()) {
    if (!expense) continue;
    // Chacun est crédité de ce qu'il a réellement avancé. Avec une seule
    // avance c'est l'ancien comportement, au centime près.
    for (const [memberId, advanced] of expense.payers) {
      credit(memberId, advanced);
    }
    for (const [memberId, share] of expense.shares) {
      debit(memberId, share);
    }
  }

  for (const settlement of settlements.values()) {
    if (!settlement) continue;
    credit(settlement.fromMemberId, settlement.amount);
    debit(settlement.toMemberId, settlement.amount);
  }

  /**
   * Les contributions non monétaires acceptées (V2, lot B4), traitées
   * exactement comme une dépense avancée par le contributeur : c'est tout
   * l'intérêt de les valoriser — sans ça, celui qui a fait 400 km n'apparaît
   * nulle part dans le compte, et seul l'argent sorti compte.
   *
   * **Les propositions en attente et les refusées ne comptent pas**, et c'est
   * la règle centrale du lot : personne ne doit se retrouver débiteur d'une
   * valeur qu'il n'a pas acceptée.
   */
  for (const contribution of acceptedContributions(computeContributions(ordered).values())) {
    credit(contribution.memberId, contribution.amount);
    for (const [memberId, share] of contribution.shares) {
      debit(memberId, share);
    }
  }

  /**
   * Les versements sur un appel de fonds (V2, lot B3) : de l'argent réellement
   * transféré, donc traité **exactement** comme un remboursement.
   *
   * Aucune sémantique nouvelle, et c'est ce qui rend le lot sûr : quand la
   * dépense réelle arrive, avancée par l'encaisseur et répartie entre tous, les
   * deux mouvements s'annulent d'eux-mêmes au centime près. Et si elle n'arrive
   * jamais, l'argent versé reste visible — l'encaisseur doit toujours ce qu'il
   * détient, y compris après l'annulation de l'appel.
   *
   * L'appel de fonds lui-même, lui, ne déplace rien : annoncer une dépense
   * future n'est pas la faire.
   */
  for (const transfer of fundCallTransfers(ordered)) {
    credit(transfer.fromMemberId, transfer.amount);
    debit(transfer.toMemberId, transfer.amount);
  }

  return balances;
}
