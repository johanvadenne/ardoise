import { money, type Money } from './money.js';
import type {
  AttachmentProjection,
  DeviceProjection,
  GroupProjection,
  MemberProjection,
  PeriodProjection,
  Projections,
  SettlementProjection,
} from './projections.js';
import type { SplitInput } from './split.js';

/**
 * `Map` is the ergonomic shape for business logic, but it doesn't survive
 * `JSON.stringify` — every wire payload and every Dexie/JSONB row needs the
 * plain-object form instead. These helpers are the only place that
 * conversion happens, so it can't drift between the client and the server.
 */
export function mapToRecord<V>(map: ReadonlyMap<string, V>): Record<string, V> {
  return Object.fromEntries(map);
}

export function recordToMap<V>(record: Readonly<Record<string, V>>): Map<string, V> {
  return new Map(Object.entries(record));
}

export function sharesToJSON(shares: ReadonlyMap<string, Money>): Record<string, number> {
  return mapToRecord(shares);
}

export function sharesFromJSON(record: Readonly<Record<string, number>>): Map<string, Money> {
  const shares = new Map<string, Money>();
  for (const [memberId, cents] of Object.entries(record)) {
    shares.set(memberId, money(cents));
  }
  return shares;
}

export type SplitInputJSON =
  | { readonly mode: 'equal'; readonly memberIds: readonly string[] }
  | { readonly mode: 'weighted'; readonly weights: Record<string, number> }
  | { readonly mode: 'percentage'; readonly percentages: Record<string, number> }
  | { readonly mode: 'fixed'; readonly amounts: Record<string, number> };

export function splitInputToJSON(input: SplitInput): SplitInputJSON {
  switch (input.mode) {
    case 'equal':
      return { mode: 'equal', memberIds: input.memberIds };
    case 'weighted':
      return { mode: 'weighted', weights: mapToRecord(input.weights) };
    case 'percentage':
      return { mode: 'percentage', percentages: mapToRecord(input.percentages) };
    case 'fixed':
      return { mode: 'fixed', amounts: sharesToJSON(input.amounts) };
  }
}

export function splitInputFromJSON(json: SplitInputJSON): SplitInput {
  switch (json.mode) {
    case 'equal':
      return { mode: 'equal', memberIds: json.memberIds };
    case 'weighted':
      return { mode: 'weighted', weights: recordToMap(json.weights) };
    case 'percentage':
      return { mode: 'percentage', percentages: recordToMap(json.percentages) };
    case 'fixed':
      return { mode: 'fixed', amounts: sharesFromJSON(json.amounts) };
  }
}

export interface ExpenseProjectionJSON {
  readonly expenseId: string;
  readonly label: string;
  readonly date: string;
  readonly payerId: string;
  readonly amount: number;
  readonly shares: Record<string, number>;
  readonly category?: string | undefined;
  readonly recurringId?: string | undefined;
}

export interface RecurringExpenseProjectionJSON {
  readonly recurringId: string;
  readonly label: string;
  readonly payerId: string;
  readonly amount: number | null;
  readonly dayOfMonth: number;
  readonly split: SplitInputJSON;
  readonly suspended: boolean;
}

export interface SplitProfileProjectionJSON {
  readonly profileId: string;
  readonly name: string;
  readonly definition: SplitInputJSON;
}

/**
 * JSON-safe rendering of `computeProjections`'s output — for the API
 * snapshot response body and for the client's cold-start projections cache
 * (never a source of truth in either case: both are disposable, always
 * reproducible by replaying `events` again).
 */
export interface SerializedProjections {
  readonly groups: readonly GroupProjection[];
  readonly members: readonly MemberProjection[];
  readonly devices: readonly DeviceProjection[];
  readonly expenses: readonly ExpenseProjectionJSON[];
  readonly settlements: readonly SettlementProjection[];
  readonly recurringExpenses: readonly RecurringExpenseProjectionJSON[];
  readonly splitProfiles: readonly SplitProfileProjectionJSON[];
  readonly attachments: readonly AttachmentProjection[];
  readonly periods: readonly PeriodProjection[];
}

export function projectionsToJSON(projections: Projections): SerializedProjections {
  return {
    groups: [...projections.groups.values()],
    members: [...projections.members.values()],
    devices: [...projections.devices.values()],
    expenses: [...projections.expenses.values()].map((expense) => ({
      ...expense,
      shares: sharesToJSON(expense.shares),
    })),
    settlements: [...projections.settlements.values()],
    recurringExpenses: [...projections.recurringExpenses.values()].map((recurring) => ({
      ...recurring,
      split: splitInputToJSON(recurring.split),
    })),
    splitProfiles: [...projections.splitProfiles.values()].map((profile) => ({
      ...profile,
      definition: splitInputToJSON(profile.definition),
    })),
    attachments: [...projections.attachments.values()],
    periods: [...projections.periods.values()],
  };
}
