import { byAscendingSeq, type DomainEvent } from './events.js';
import type { Money } from './money.js';
import type { MemberId, SplitInput } from './split.js';

export interface GroupProjection {
  readonly groupId: string;
  readonly name: string;
  readonly currency: string;
  readonly defaultSplitProfileId?: string | undefined;
}

export interface MemberProjection {
  readonly memberId: MemberId;
  readonly name: string;
  /** Soft flag: a removed member is never dropped, their history stays intact. */
  readonly removed: boolean;
}

export interface DeviceProjection {
  readonly deviceId: string;
  readonly memberId: MemberId;
}

export interface ExpenseProjection {
  readonly expenseId: string;
  readonly label: string;
  readonly date: string;
  readonly payerId: MemberId;
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly category?: string | undefined;
  readonly recurringId?: string | undefined;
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

  const isTombstoned = <T>(map: Map<string, T | null>, id: string): boolean =>
    map.get(id) === null;

  for (const event of ordered) {
    switch (event.type) {
      case 'group.created': {
        const { groupId, name, currency } = event.payload;
        groups.set(groupId, { groupId, name, currency });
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
        });
        break;
      }

      case 'member.added': {
        const { memberId, name } = event.payload;
        members.set(memberId, { memberId, name, removed: false });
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
        members.set(event.payload.memberId, { ...existing, removed: true });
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
        const { v: _v, ...projection } = event.payload;
        expenses.set(projection.expenseId, projection);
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
  };
}
