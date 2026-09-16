import type { ForeignAmount } from './exchange.js';
import { computeContributions, type ContributionProjection } from './contribution.js';
import { computeFundCalls, type FundCallProjection } from './fund-call.js';
import {
  byAscendingSeq,
  type CustomCategory,
  type DomainEvent,
  type NotificationLevel,
} from './events.js';
import { normalizeExpense } from './expense.js';
import type { Money } from './money.js';
import type { MemberRole } from './roles.js';
import type { MemberId, SplitInput } from './split.js';

export interface GroupProjection {
  readonly groupId: string;
  readonly name: string;
  readonly currency: string;
  readonly defaultSplitProfileId?: string | undefined;
  /** Voir `GroupUpdatedPayload.mergeLoansIntoBalance`. Absent = `false`. */
  readonly mergeLoansIntoBalance?: boolean | undefined;
  /**
   * Le barème kilométrique du groupe, en centimes par kilomètre (V2, lot B4).
   * Absent = `DEFAULT_MILEAGE_RATE_CENTS`. Chaque contribution fige de toute
   * façon le barème qui lui a été appliqué.
   */
  readonly mileageRateCents?: number | undefined;
  /** Étiquette de type (coloc, vacances…). Purement descriptive. */
  readonly kind?: string | undefined;
  /**
   * Les catégories propres au groupe (V2.1). Absent = le catalogue de base tel
   * quel. Désactiver une catégorie ne l'efface d'aucune dépense passée.
   */
  readonly customCategories?: readonly CustomCategory[] | undefined;
  readonly disabledCategories?: readonly string[] | undefined;
}

/**
 * Un séjour dans le groupe. `from` nul vaut « depuis toujours », `to` nul
 * « toujours là » — on ne fabrique jamais une date qu'on n'a pas.
 */
export interface MemberPresencePeriod {
  readonly from: string | null;
  readonly to: string | null;
}

/** Un poids relatif et la date à partir de laquelle il s'applique. */
export interface MemberWeight {
  readonly weight: number;
  readonly effectiveDate: string;
}

export interface MemberProjection {
  readonly memberId: MemberId;
  readonly name: string;
  /** Soft flag: a removed member is never dropped, their history stays intact. */
  readonly removed: boolean;
  /**
   * Les séjours successifs du membre (V1.1, lot B).
   *
   * Une liste et non un simple couple entrée/sortie : quelqu'un qui part en
   * juin et revient en septembre a **deux** séjours, et les dépenses de juillet
   * ne le concernent pas. Avec un seul couple, la réintégration écraserait
   * l'absence et lui ferait repayer un mois où il n'était pas là.
   */
  readonly periods: readonly MemberPresencePeriod[];
  /**
   * Ce que ce membre accepte de recevoir par email (V1.1, lot C). Par défaut
   * « tout » : quelqu'un qui n'a jamais rien réglé est quelqu'un qui n'a pas
   * encore d'adresse enregistrée, donc qui ne reçoit rien de toute façon.
   */
  readonly notificationLevel: NotificationLevel;
  /**
   * L'historique des poids relatifs (V2, lot B1), du plus ancien au plus
   * récent. Un historique et non une valeur unique : une dépense de mars doit
   * se répartir avec le poids de mars, même si celui d'avril a changé depuis.
   *
   * Ne contient **jamais** de salaire — voir `MemberWeightSetPayload`.
   */
  readonly weights: readonly MemberWeight[];
  /**
   * Le rôle du membre (V2, lot B5). **Absent = administrateur**, et il faut que
   * ça le reste : avant ce lot, tout le monde pouvait tout faire, et aucun
   * groupe existant n'a d'événement de rôle. Voir `DEFAULT_ROLE`.
   */
  readonly role?: MemberRole | undefined;
  /** Début du premier séjour — raccourci de lecture, dérivé de `periods`. */
  readonly joinedOn: string | null;
  /** Fin du dernier séjour, `null` si le membre est toujours là. */
  readonly leftOn: string | null;
}

export interface DeviceProjection {
  readonly deviceId: string;
  readonly memberId: MemberId;
}

export interface ExpenseProjection {
  readonly expenseId: string;
  readonly label: string;
  readonly date: string;
  /**
   * Les avances (V1.2, lot A) : qui a sorti combien. Remplace l'ancien
   * `payerId` unique, qui ne savait pas représenter un resto payé à deux.
   *
   * Toujours renseigné, quelle que soit la version de l'événement d'origine :
   * une dépense v1 arrive ici avec une avance unique couvrant tout le montant.
   * Pour le cas courant, `solePayer()` redonne le payeur s'il n'y en a qu'un.
   */
  readonly payers: ReadonlyMap<MemberId, Money>;
  /** Toujours dans la devise du groupe, y compris pour une dépense payée ailleurs. */
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly category?: string | undefined;
  readonly recurringId?: string | undefined;
  /**
   * Ce qui a été payé avant conversion, quand la dépense était en devise
   * étrangère (V2, lot B2). Sert à l'affichage et à la vue par devise ; les
   * soldes, eux, ne regardent que `amount`.
   */
  readonly original?: ForeignAmount | undefined;
}

export interface SettlementProjection {
  readonly settlementId: string;
  readonly fromMemberId: MemberId;
  readonly toMemberId: MemberId;
  readonly amount: Money;
}

export interface RecurringExpenseProjection {
  readonly recurringId: string;
  readonly label: string;
  readonly payerId: MemberId;
  readonly amount: Money | null;
  readonly dayOfMonth: number;
  readonly split: SplitInput;
  readonly suspended: boolean;
}

export interface SplitProfileProjection {
  readonly profileId: string;
  readonly name: string;
  readonly definition: SplitInput;
}

export interface AttachmentProjection {
  readonly attachmentId: string;
  readonly expenseId: string;
  readonly storageKey: string;
}

export interface PeriodProjection {
  readonly periodId: string;
  readonly closed: boolean;
  readonly closedAtSeq: number | null;
}

/**
 * Un dépôt de garantie versé par un membre. Vit à part des dépenses, et
 * n'influence aucun solde courant (V1.1, lot B).
 */
export interface DepositProjection {
  readonly depositId: string;
  readonly memberId: MemberId;
  readonly amount: Money;
  readonly date: string;
  /** Montant restitué, `null` tant que rien ne l'a été. */
  readonly refundedAmount: Money | null;
  readonly refundedOn: string | null;
  readonly refundReason: string | null;
}

export interface Projections {
  readonly groups: ReadonlyMap<string, GroupProjection>;
  readonly members: ReadonlyMap<MemberId, MemberProjection>;
  readonly devices: ReadonlyMap<string, DeviceProjection>;
  readonly expenses: ReadonlyMap<string, ExpenseProjection>;
  readonly settlements: ReadonlyMap<string, SettlementProjection>;
  readonly recurringExpenses: ReadonlyMap<string, RecurringExpenseProjection>;
  readonly splitProfiles: ReadonlyMap<string, SplitProfileProjection>;
  readonly attachments: ReadonlyMap<string, AttachmentProjection>;
  readonly periods: ReadonlyMap<string, PeriodProjection>;
  readonly deposits: ReadonlyMap<string, DepositProjection>;
  /**
   * Les contributions non monétaires (V2, lot B4), à tous les stades : en
   * attente, acceptées, refusées. Tenues à part des dépenses — une dépense n'a
   * pas d'état « en attente ».
   */
  readonly contributions: ReadonlyMap<string, ContributionProjection>;
  /**
   * Les appels de fonds (V2, lot B3). Registre distinct des dépenses : un appel
   * annonce une dépense à venir, il n'en est pas une.
   */
  readonly fundCalls: ReadonlyMap<string, FundCallProjection>;
}

/**
 * Les séjours font foi ; `joinedOn` et `leftOn` en sont recalculés à chaque
 * fois, pour qu'aucun code appelant n'ait à les tenir à jour lui-même.
 */
function withPresence(
  base: {
    memberId: MemberId;
    name: string;
    removed: boolean;
    notificationLevel?: NotificationLevel;
    weights?: readonly MemberWeight[];
    role?: MemberRole | undefined;
  },
  periods: readonly MemberPresencePeriod[],
): MemberProjection {
  return {
    memberId: base.memberId,
    name: base.name,
    removed: base.removed,
    notificationLevel: base.notificationLevel ?? 'all',
    weights: base.weights ?? [],
    // Jamais de valeur par défaut inscrite ici : le champ reste absent tant que
    // personne n'a réglé de rôle, et c'est `roleOf()` qui décide ce que vaut
    // l'absence. Écrire « admin » en dur rendrait indiscernable « jamais réglé »
    // de « explicitement administrateur ».
    ...(base.role !== undefined ? { role: base.role } : {}),
    periods,
    joinedOn: periods[0]?.from ?? null,
    leftOn: periods[periods.length - 1]?.to ?? null,
  };
}

/**
 * Rebuilds every projection table from the event journal. Projections are
 * disposable: if they're lost or corrupted in Postgres, replaying every
 * event through this function regenerates them exactly.
 *
 * A `*.deleted`/`*.removed` event (other than `member.removed`, which is a
 * soft flag by design) is a permanent tombstone: it is never resurrected by
 * a stray create/update event replayed after it, whatever order they arrive
 * in off the wire — only `seq` order matters.
 */
export function computeProjections(events: readonly DomainEvent[]): Projections {
  const ordered = byAscendingSeq(events);

  const groups = new Map<string, GroupProjection>();
  const members = new Map<MemberId, MemberProjection>();
  const devices = new Map<string, DeviceProjection>();
  const expenses = new Map<string, ExpenseProjection | null>();
  const settlements = new Map<string, SettlementProjection | null>();
  const recurringExpenses = new Map<string, RecurringExpenseProjection | null>();
  const splitProfiles = new Map<string, SplitProfileProjection | null>();
  const attachments = new Map<string, AttachmentProjection | null>();
  const periods = new Map<string, PeriodProjection>();
  const deposits = new Map<string, DepositProjection>();

  const isTombstoned = <T>(map: Map<string, T | null>, id: string): boolean =>
    map.get(id) === null;

  for (const event of ordered) {
    switch (event.type) {
      case 'group.created': {
        const { groupId, name, currency, kind } = event.payload;
        groups.set(groupId, { groupId, name, currency, ...(kind !== undefined ? { kind } : {}) });
        break;
      }
      case 'group.categories_updated': {
        const existing = groups.get(event.payload.groupId);
        if (!existing) break;
        groups.set(event.payload.groupId, {
          ...existing,
          customCategories: event.payload.custom,
          disabledCategories: event.payload.disabled,
        });
        break;
      }
      case 'group.updated': {
        const existing = groups.get(event.payload.groupId);
        if (!existing) break;
        groups.set(event.payload.groupId, {
          ...existing,
          ...(event.payload.name !== undefined ? { name: event.payload.name } : {}),
          ...(event.payload.defaultSplitProfileId !== undefined
            ? { defaultSplitProfileId: event.payload.defaultSplitProfileId }
            : {}),
          ...(event.payload.mergeLoansIntoBalance !== undefined
            ? { mergeLoansIntoBalance: event.payload.mergeLoansIntoBalance }
            : {}),
          ...(event.payload.mileageRateCents !== undefined
            ? { mileageRateCents: event.payload.mileageRateCents }
            : {}),
          ...(event.payload.kind !== undefined ? { kind: event.payload.kind } : {}),
        });
        break;
      }

      case 'member.added': {
        const { memberId, name, effectiveDate } = event.payload;
        members.set(memberId, withPresence({ memberId, name, removed: false }, [
          { from: effectiveDate ?? null, to: null },
        ]));
        break;
      }
      case 'member.joined': {
        // Correction de la date d'entrée du séjour en cours, pas un nouveau
        // séjour : c'est `member.rejoined` qui en ouvre un.
        const existing = members.get(event.payload.memberId);
        if (!existing) break;
        const periods = existing.periods.length > 0 ? [...existing.periods] : [{ from: null, to: null }];
        periods[periods.length - 1] = {
          ...(periods[periods.length - 1] as MemberPresencePeriod),
          from: event.payload.effectiveDate,
        };
        members.set(event.payload.memberId, withPresence(existing, periods));
        break;
      }
      case 'member.left': {
        const existing = members.get(event.payload.memberId);
        if (!existing) break;
        const periods = existing.periods.length > 0 ? [...existing.periods] : [{ from: null, to: null }];
        periods[periods.length - 1] = {
          ...(periods[periods.length - 1] as MemberPresencePeriod),
          to: event.payload.effectiveDate,
        };
        members.set(
          event.payload.memberId,
          withPresence({ ...existing, removed: true }, periods),
        );
        break;
      }
      case 'member.rejoined': {
        const existing = members.get(event.payload.memberId);
        if (!existing) break;
        members.set(
          event.payload.memberId,
          withPresence({ ...existing, removed: false }, [
            ...existing.periods,
            { from: event.payload.effectiveDate, to: null },
          ]),
        );
        break;
      }
      case 'member.updated': {
        const existing = members.get(event.payload.memberId);
        if (!existing) break;
        members.set(event.payload.memberId, { ...existing, name: event.payload.name });
        break;
      }
      case 'member.removed': {
        const existing = members.get(event.payload.memberId);
        if (!existing) break;
        const periods = existing.periods.length > 0 ? [...existing.periods] : [{ from: null, to: null }];
        periods[periods.length - 1] = {
          ...(periods[periods.length - 1] as MemberPresencePeriod),
          to: event.payload.effectiveDate ?? null,
        };
        members.set(
          event.payload.memberId,
          withPresence({ ...existing, removed: true }, periods),
        );
        break;
      }

      case 'device.linked': {
        const { deviceId, memberId } = event.payload;
        devices.set(deviceId, { deviceId, memberId });
        break;
      }

      case 'expense.created':
      case 'expense.updated': {
        if (isTombstoned(expenses, event.payload.expenseId)) break;
        // Un seul appel décide de la version ; la projection n'en sait rien.
        expenses.set(event.payload.expenseId, normalizeExpense(event.payload));
        break;
      }
      case 'expense.deleted':
        expenses.set(event.payload.expenseId, null);
        break;

      case 'settlement.created': {
        if (isTombstoned(settlements, event.payload.settlementId)) break;
        const { settlementId, fromMemberId, toMemberId, amount } = event.payload;
        settlements.set(settlementId, { settlementId, fromMemberId, toMemberId, amount });
        break;
      }
      case 'settlement.deleted':
        settlements.set(event.payload.settlementId, null);
        break;

      case 'recurring.created': {
        if (isTombstoned(recurringExpenses, event.payload.recurringId)) break;
        const { recurringId, label, payerId, amount, dayOfMonth, split } = event.payload;
        recurringExpenses.set(recurringId, {
          recurringId,
          label,
          payerId,
          amount,
          dayOfMonth,
          split,
          suspended: false,
        });
        break;
      }
      case 'recurring.updated': {
        if (isTombstoned(recurringExpenses, event.payload.recurringId)) break;
        const { recurringId, label, payerId, amount, dayOfMonth, split, suspended } =
          event.payload;
        recurringExpenses.set(recurringId, {
          recurringId,
          label,
          payerId,
          amount,
          dayOfMonth,
          split,
          suspended,
        });
        break;
      }
      case 'recurring.deleted':
        recurringExpenses.set(event.payload.recurringId, null);
        break;

      case 'split_profile.created':
      case 'split_profile.updated': {
        if (isTombstoned(splitProfiles, event.payload.profileId)) break;
        const { profileId, name, definition } = event.payload;
        splitProfiles.set(profileId, { profileId, name, definition });
        break;
      }
      case 'split_profile.deleted':
        splitProfiles.set(event.payload.profileId, null);
        break;

      case 'attachment.added': {
        if (isTombstoned(attachments, event.payload.attachmentId)) break;
        const { attachmentId, expenseId, storageKey } = event.payload;
        attachments.set(attachmentId, { attachmentId, expenseId, storageKey });
        break;
      }
      case 'attachment.removed':
        attachments.set(event.payload.attachmentId, null);
        break;

      case 'period.closed':
        periods.set(event.payload.periodId, {
          periodId: event.payload.periodId,
          closed: true,
          closedAtSeq: event.seq,
        });
        break;
      case 'period.reopened':
        periods.set(event.payload.periodId, {
          periodId: event.payload.periodId,
          closed: false,
          closedAtSeq: null,
        });
        break;

      case 'member.weight_set': {
        const existing = members.get(event.payload.memberId);
        if (!existing) break;
        // Les poids s'empilent par date d'effet croissante : on remplace celui
        // qui porte déjà la même date plutôt que d'en accumuler deux.
        const kept = existing.weights.filter((w) => w.effectiveDate !== event.payload.effectiveDate);
        const weights = [...kept, { weight: event.payload.weight, effectiveDate: event.payload.effectiveDate }].sort(
          (a, b) => (a.effectiveDate < b.effectiveDate ? -1 : 1),
        );
        members.set(event.payload.memberId, withPresence({ ...existing, weights }, existing.periods));
        break;
      }
      case 'member.role_set': {
        const existing = members.get(event.payload.memberId);
        if (!existing) break;
        // La garantie « au moins un administrateur » n'est **pas** appliquée
        // ici : une projection ne refuse rien, elle constate. Le refus a lieu
        // à la saisie et à la frontière de l'API (`assertAdminRemains`), sans
        // quoi un journal déjà écrit deviendrait irrejouable — et un journal
        // qu'on ne peut plus rejouer est un journal perdu.
        members.set(
          event.payload.memberId,
          withPresence({ ...existing, role: event.payload.role }, existing.periods),
        );
        break;
      }
      case 'device.revoked': {
        // L'appareil sort de la liste : il n'a plus le droit d'écrire. Ce qu'il
        // a écrit avant reste en place — on lui retire l'avenir, pas le passé.
        devices.delete(event.payload.deviceId);
        break;
      }
      case 'member.notification_prefs_updated': {
        const existing = members.get(event.payload.memberId);
        if (!existing) break;
        members.set(
          event.payload.memberId,
          withPresence({ ...existing, notificationLevel: event.payload.level }, existing.periods),
        );
        break;
      }

      case 'deposit.paid': {
        const { depositId, memberId, amount, date } = event.payload;
        deposits.set(depositId, {
          depositId,
          memberId,
          amount,
          date,
          refundedAmount: null,
          refundedOn: null,
          refundReason: null,
        });
        break;
      }
      case 'deposit.refunded': {
        const existing = deposits.get(event.payload.depositId);
        if (!existing) break;
        deposits.set(event.payload.depositId, {
          ...existing,
          refundedAmount: event.payload.amount,
          refundedOn: event.payload.date,
          refundReason: event.payload.reason ?? null,
        });
        break;
      }
    }
  }

  const dropTombstones = <T>(map: Map<string, T | null>): Map<string, T> => {
    const live = new Map<string, T>();
    for (const [id, value] of map) {
      if (value !== null) live.set(id, value);
    }
    return live;
  };

  return {
    groups,
    members,
    devices,
    expenses: dropTombstones(expenses),
    settlements: dropTombstones(settlements),
    recurringExpenses: dropTombstones(recurringExpenses),
    splitProfiles: dropTombstones(splitProfiles),
    attachments: dropTombstones(attachments),
    periods,
    deposits,
    // Calculées à part plutôt que dans la boucle : l'état d'une contribution
    // dépend de l'ensemble de ses réponses, pas de l'événement en cours.
    contributions: computeContributions(ordered),
    fundCalls: computeFundCalls(ordered),
  };
}
