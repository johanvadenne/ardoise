import { byAscendingSeq, type DomainEvent } from './events.js';
import { add, type Money, subtract, ZERO } from './money.js';
import type { MemberId } from './split.js';

/**
 * Appels de fonds (V2, lot B3).
 *
 * Le gîte du week-end coûte 1 200 € et se réserve en avril, pour un séjour en
 * juillet. Quelqu'un doit avancer, ou chacun verse sa part d'avance. Jusqu'ici
 * la seule façon de représenter ça était d'attendre que l'argent soit
 * réellement sorti — donc de laisser l'organisateur porter 1 200 € tout seul
 * pendant trois mois, sans que rien ne le dise.
 *
 * **La décision qui structure le lot : un appel de fonds n'invente aucune
 * dépense.** Il annonce ce que chacun doit verser et à qui ; les versements,
 * eux, sont de l'argent réellement transféré et comptent comme tel. La dépense
 * réelle, quand elle a lieu, est une dépense ordinaire — ni un type à part, ni
 * quelque chose que l'application décide toute seule.
 */

export type FundCallStatus =
  /** Ouvert : tout le monde n'a pas versé sa part. */
  | 'open'
  /** Chacun a versé sa part. Il reste à payer la chose, et à la déclarer. */
  | 'funded'
  /** La dépense réelle a été créée et rattachée à cet appel. */
  | 'converted'
  /** Abandonné. Les versements déjà faits restent comptés — l'argent existe. */
  | 'cancelled';

/** Ce qu'un membre a versé sur un appel, et ce qui lui reste à verser. */
export interface FundCallMemberState {
  readonly memberId: MemberId;
  readonly due: Money;
  readonly paid: Money;
  /** Peut être négatif : verser plus que sa part est un fait, pas une erreur. */
  readonly outstanding: Money;
}

export interface FundCallProjection {
  readonly fundCallId: string;
  readonly label: string;
  /** Qui encaisse les versements — celui qui avancera, ou qui tient la caisse. */
  readonly collectorId: MemberId;
  /** Le total attendu, en centimes de la devise du groupe. */
  readonly amount: Money;
  /** Ce que chacun doit verser. La somme vaut `amount`. */
  readonly shares: ReadonlyMap<MemberId, Money>;
  /** Date limite de versement, `YYYY-MM-DD`. */
  readonly dueDate: string;
  /** Date prévue de la dépense elle-même, quand elle est connue. */
  readonly expectedOn?: string | undefined;
  readonly note?: string | undefined;
  /** Les versements reçus, par membre. */
  readonly paid: ReadonlyMap<MemberId, Money>;
  /** La dépense réelle une fois créée, s'il y en a une. */
  readonly expenseId?: string | undefined;
  readonly status: FundCallStatus;
}

/** L'état de chaque membre sur cet appel, dans l'ordre des parts. */
export function fundCallStates(call: FundCallProjection): FundCallMemberState[] {
  return [...call.shares].map(([memberId, due]) => {
    const paid = call.paid.get(memberId) ?? ZERO;
    return { memberId, due, paid, outstanding: subtract(due, paid) };
  });
}

/** Ce qu'il reste à verser au total, jamais négatif — un trop-perçu n'est pas un manque. */
export function remainingToCollect(call: FundCallProjection): Money {
  const missing = fundCallStates(call)
    .map((state) => state.outstanding)
    .filter((value) => value > 0)
    .reduce((total, value) => add(total, value), ZERO);
  return missing;
}

/** Ceux qui n'ont pas encore versé la totalité de leur part. */
export function membersOwing(call: FundCallProjection): FundCallMemberState[] {
  return fundCallStates(call).filter((state) => state.outstanding > 0);
}

/**
 * Les appels dont la date limite est passée et qui attendent encore de l'argent.
 *
 * Bornes incluses : le jour de l'échéance, on n'est pas encore en retard. Une
 * relance envoyée le matin même serait injuste, et surtout fausse.
 */
export function overdueFundCalls(
  calls: Iterable<FundCallProjection>,
  today: string,
): FundCallProjection[] {
  return [...calls].filter(
    (call) => call.status === 'open' && call.dueDate < today && membersOwing(call).length > 0,
  );
}

/**
 * Reconstruit les appels de fonds du journal.
 *
 * Registre distinct des dépenses, comme les prêts, les cautions et les
 * contributions : un appel de fonds n'est pas une dépense, il annonce une
 * dépense à venir. Les confondre ferait apparaître dans les comptes du mois une
 * somme que personne n'a encore dépensée.
 */
export function computeFundCalls(events: readonly DomainEvent[]): Map<string, FundCallProjection> {
  const calls = new Map<string, FundCallProjection>();
  const cancelled = new Set<string>();
  const converted = new Map<string, string>();
  const paid = new Map<string, Map<MemberId, Money>>();

  const settle = (fundCallId: string): void => {
    const call = calls.get(fundCallId);
    if (!call) return;
    const received = paid.get(fundCallId) ?? new Map<MemberId, Money>();
    const next: FundCallProjection = {
      ...call,
      paid: received,
      ...(converted.has(fundCallId) ? { expenseId: converted.get(fundCallId) } : {}),
      status: 'open',
    };
    calls.set(fundCallId, { ...next, status: statusOf(next, cancelled.has(fundCallId)) });
  };

  for (const event of byAscendingSeq(events)) {
    switch (event.type) {
      case 'fund_call.created':
      case 'fund_call.updated': {
        const { fundCallId } = event.payload;
        // Un appel annulé reste annulé : une mise à jour rejouée dans le
        // désordre ne doit jamais le rouvrir.
        if (cancelled.has(fundCallId)) break;
        calls.set(fundCallId, {
          fundCallId,
          label: event.payload.label,
          collectorId: event.payload.collectorId,
          amount: event.payload.amount,
          shares: event.payload.shares,
          dueDate: event.payload.dueDate,
          ...(event.payload.expectedOn !== undefined
            ? { expectedOn: event.payload.expectedOn }
            : {}),
          ...(event.payload.note !== undefined ? { note: event.payload.note } : {}),
          paid: new Map(),
          status: 'open',
        });
        settle(fundCallId);
        break;
      }

      case 'fund_call.contributed': {
        const { fundCallId, memberId, amount } = event.payload;
        const received = paid.get(fundCallId) ?? new Map<MemberId, Money>();
        // Les versements s'additionnent : on peut payer en deux fois, et c'est
        // même le cas courant quand la part est élevée.
        received.set(memberId, add(received.get(memberId) ?? ZERO, amount));
        paid.set(fundCallId, received);
        settle(fundCallId);
        break;
      }

      case 'fund_call.converted':
        converted.set(event.payload.fundCallId, event.payload.expenseId);
        settle(event.payload.fundCallId);
        break;

      case 'fund_call.cancelled':
        cancelled.add(event.payload.fundCallId);
        settle(event.payload.fundCallId);
        break;

      default:
        break;
    }
  }

  return calls;
}

/**
 * L'ordre des états n'est pas anodin.
 *
 * « Annulé » l'emporte sur tout : un appel abandonné ne redevient pas « financé »
 * parce que quelqu'un avait déjà versé. « Converti » vient ensuite : une fois la
 * dépense réelle créée, l'appel a fait son travail, même si quelqu'un n'avait
 * pas versé sa part — ce qui reste dû se lit alors dans les soldes, pas ici.
 */
function statusOf(
  call: Omit<FundCallProjection, 'status'>,
  isCancelled: boolean,
): FundCallStatus {
  if (isCancelled) return 'cancelled';
  if (call.expenseId !== undefined) return 'converted';
  const fullyPaid = [...call.shares].every(
    ([memberId, due]) => (call.paid.get(memberId) ?? ZERO) >= due,
  );
  return fullyPaid ? 'funded' : 'open';
}

/**
 * Le versement d'un membre sur un appel de fonds **est** un transfert d'argent
 * réel, et compte donc exactement comme un remboursement : celui qui verse est
 * crédité, celui qui encaisse est débité.
 *
 * C'est ce qui rend le lot sûr sans inventer de sémantique : quand la dépense
 * réelle arrivera, avancée par l'encaisseur et répartie entre tous, les deux
 * mouvements s'annuleront d'eux-mêmes au centime près.
 *
 * Et si la dépense n'a jamais lieu, l'argent versé reste visible dans les
 * soldes — l'encaisseur doit toujours ce qu'il détient. Un appel annulé ne fait
 * donc disparaître aucun euro.
 */
export interface FundCallTransfer {
  readonly fromMemberId: MemberId;
  readonly toMemberId: MemberId;
  readonly amount: Money;
}

export function fundCallTransfers(events: readonly DomainEvent[]): FundCallTransfer[] {
  const calls = computeFundCalls(events);
  const transfers: FundCallTransfer[] = [];

  for (const call of calls.values()) {
    for (const [memberId, amount] of call.paid) {
      if (amount === ZERO || memberId === call.collectorId) continue;
      transfers.push({ fromMemberId: memberId, toMemberId: call.collectorId, amount });
    }
  }

  return transfers;
}
