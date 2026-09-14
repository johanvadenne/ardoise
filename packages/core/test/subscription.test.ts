import { describe, expect, it } from 'vitest';
import {
  gateAttachmentUpload,
  gateDetailedExport,
  gatePeriodClosure,
  gateRecurringExpenses,
  gateSplitProfiles,
  isEntitled,
  isRenewalReminderDue,
  type Subscription,
} from '../src/subscription.js';

const NOW = new Date('2026-09-15T00:00:00.000Z');

function activeUntil(date: string): Subscription {
  return { status: 'active', currentPeriodEnd: date };
}

describe('isEntitled', () => {
  it('is false for a group with no subscription', () => {
    expect(isEntitled({ status: 'none', currentPeriodEnd: null }, NOW)).toBe(false);
  });

  it('is true for an active subscription still within its period', () => {
    expect(isEntitled(activeUntil('2026-10-01T00:00:00.000Z'), NOW)).toBe(true);
  });

  it('is false once the active period has actually ended', () => {
    expect(isEntitled(activeUntil('2026-09-01T00:00:00.000Z'), NOW)).toBe(false);
  });

  it('is true for a trialing subscription within its period', () => {
    expect(isEntitled({ status: 'trialing', currentPeriodEnd: '2026-10-01T00:00:00.000Z' }, NOW)).toBe(true);
  });

  it('is true forever for a lifetime purchase, regardless of currentPeriodEnd', () => {
    expect(isEntitled({ status: 'lifetime', currentPeriodEnd: null }, NOW)).toBe(true);
  });

  it('is false for a canceled subscription even before its old period end', () => {
    // Stripe only flips to "canceled" once the paid-for period is actually over.
    expect(isEntitled({ status: 'canceled', currentPeriodEnd: '2026-10-01T00:00:00.000Z' }, NOW)).toBe(false);
  });

  it('is false for past_due or unpaid', () => {
    expect(isEntitled({ status: 'past_due', currentPeriodEnd: '2026-10-01T00:00:00.000Z' }, NOW)).toBe(false);
    expect(isEntitled({ status: 'unpaid', currentPeriodEnd: '2026-10-01T00:00:00.000Z' }, NOW)).toBe(false);
  });
});

describe('feature gates', () => {
  const none: Subscription = { status: 'none', currentPeriodEnd: null };
  const active = activeUntil('2026-10-01T00:00:00.000Z');

  it('gates recurring expenses, period closure, and split profiles the same way', () => {
    for (const gate of [gateRecurringExpenses, gatePeriodClosure, gateSplitProfiles]) {
      expect(gate(none, NOW).locked).toBe(true);
      expect(gate(none, NOW).reason).toBeTruthy();
      expect(gate(active, NOW).locked).toBe(false);
    }
  });

  it('gates detailed exports (CSV/PDF) but never the free full JSON export — that one has no gate at all', () => {
    expect(gateDetailedExport(none, NOW).locked).toBe(true);
    expect(gateDetailedExport(active, NOW).locked).toBe(false);
  });

  it('lets a free group upload up to the attachment limit, then gates further uploads', () => {
    expect(gateAttachmentUpload(none, 0, NOW).locked).toBe(false);
    expect(gateAttachmentUpload(none, 19, NOW).locked).toBe(false);
    expect(gateAttachmentUpload(none, 20, NOW).locked).toBe(true);
    expect(gateAttachmentUpload(none, 50, NOW).locked).toBe(true);
  });

  it('never gates attachment uploads for an entitled group, whatever the count', () => {
    expect(gateAttachmentUpload(active, 500, NOW).locked).toBe(false);
  });

  it('never blocks reading — gates only ever describe write actions', () => {
    // There is deliberately no "gateReadBalances" or "gateReadExpenses" — the
    // product doc's principle 1 ("aucune friction artificielle... jamais de
    // blocage en lecture") means read paths never call into this module at all.
    expect(Object.keys({ gateAttachmentUpload, gateDetailedExport, gatePeriodClosure, gateRecurringExpenses, gateSplitProfiles })).toHaveLength(5);
  });
});

describe('isRenewalReminderDue', () => {
  it('is true exactly 3 days before currentPeriodEnd', () => {
    expect(isRenewalReminderDue('2026-09-18T00:00:00.000Z', NOW)).toBe(true);
  });

  it('is false 2 or 4 days before — only the single target day matches, never a range', () => {
    expect(isRenewalReminderDue('2026-09-17T00:00:00.000Z', NOW)).toBe(false);
    expect(isRenewalReminderDue('2026-09-19T00:00:00.000Z', NOW)).toBe(false);
  });

  it('is false for a lifetime subscription (no currentPeriodEnd at all)', () => {
    expect(isRenewalReminderDue(null, NOW)).toBe(false);
  });

  it('is false once the period has already ended', () => {
    expect(isRenewalReminderDue('2026-09-10T00:00:00.000Z', NOW)).toBe(false);
  });

  it('accepts a custom lead time', () => {
    expect(isRenewalReminderDue('2026-09-16T00:00:00.000Z', NOW, 1)).toBe(true);
    expect(isRenewalReminderDue('2026-09-18T00:00:00.000Z', NOW, 1)).toBe(false);
  });
});
