import { describe, expect, it } from 'vitest';
import type { SerializedProjections } from '@zero/core';
import { isDateLocked } from '../src/lib/period-lock.js';

function projections(periods: SerializedProjections['periods']): SerializedProjections {
  return {
    groups: [],
    members: [],
    devices: [],
    expenses: [],
    settlements: [],
    recurringExpenses: [],
    splitProfiles: [],
    attachments: [],
    periods,
    deposits: [],
    contributions: [],
    fundCalls: [],
  };
}

describe('isDateLocked', () => {
  it('is false when no period exists for that month', () => {
    expect(isDateLocked(projections([]), '2026-09-05')).toBe(false);
  });

  it('is false when the period exists but is not closed', () => {
    const p = projections([{ periodId: '2026-09', closed: false, closedAtSeq: null }]);
    expect(isDateLocked(p, '2026-09-05')).toBe(false);
  });

  it('is true when the period is closed', () => {
    const p = projections([{ periodId: '2026-09', closed: true, closedAtSeq: 5 }]);
    expect(isDateLocked(p, '2026-09-05')).toBe(true);
  });

  it('only locks dates within the closed month, not other months', () => {
    const p = projections([{ periodId: '2026-09', closed: true, closedAtSeq: 5 }]);
    expect(isDateLocked(p, '2026-10-01')).toBe(false);
  });
});
