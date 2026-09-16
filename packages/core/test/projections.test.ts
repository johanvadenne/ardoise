import { describe, expect, it } from 'vitest';
import { computeProjections } from '../src/projections.js';
import { money } from '../src/money.js';
import type { DomainEvent } from '../src/events.js';

describe('computeProjections', () => {
  it('materializes a group from its created event, patched by updates', () => {
    const events: DomainEvent[] = [
      { type: 'group.created', seq: 1, payload: { v: 1, groupId: 'g1', name: 'Coloc', currency: 'EUR' } },
      { type: 'group.updated', seq: 2, payload: { v: 1, groupId: 'g1', name: 'La Coloc' } },
    ];
    const { groups } = computeProjections(events);
    expect(groups.get('g1')).toEqual({ groupId: 'g1', name: 'La Coloc', currency: 'EUR' });
  });

  it('group.updated is a partial update: setting one field leaves the other untouched', () => {
    const events: DomainEvent[] = [
      { type: 'group.created', seq: 1, payload: { v: 1, groupId: 'g1', name: 'Coloc', currency: 'EUR' } },
      { type: 'group.updated', seq: 2, payload: { v: 1, groupId: 'g1', defaultSplitProfileId: 'p1' } },
      { type: 'group.updated', seq: 3, payload: { v: 1, groupId: 'g1', name: 'La Coloc' } },
    ];
    const { groups } = computeProjections(events);
    expect(groups.get('g1')).toEqual({
      groupId: 'g1',
      name: 'La Coloc',
      currency: 'EUR',
      defaultSplitProfileId: 'p1',
    });
  });

  it('adds a member, then patches their name, without ever dropping them on removal', () => {
    const events: DomainEvent[] = [
      { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'm1', name: 'Alice' } },
      { type: 'member.updated', seq: 2, payload: { v: 1, memberId: 'm1', name: 'Alicia' } },
      { type: 'member.removed', seq: 3, payload: { v: 1, memberId: 'm1' } },
    ];
    const { members } = computeProjections(events);
    // Removal is a soft flag, never a deletion — history must stay intact.
    expect(members.get('m1')).toEqual({
      memberId: 'm1',
      name: 'Alicia',
      removed: true,
      notificationLevel: 'all',
      weights: [],
      periods: [{ from: null, to: null }],
      joinedOn: null,
      leftOn: null,
    });
  });

  it('links a device to a member', () => {
    const events: DomainEvent[] = [
      { type: 'device.linked', seq: 1, payload: { v: 1, deviceId: 'd1', memberId: 'm1' } },
    ];
    const { devices } = computeProjections(events);
    expect(devices.get('d1')).toEqual({ deviceId: 'd1', memberId: 'm1' });
  });

  it('materializes a live expense and excludes a deleted one', () => {
    const events: DomainEvent[] = [
      {
        type: 'expense.created',
        seq: 1,
        payload: {
          v: 1,
          expenseId: 'e1',
          label: 'Test expense',
          date: '2026-01-01',
          payerId: 'alice',
          amount: money(1000),
          shares: new Map([['alice', money(1000)]]),
        },
      },
      {
        type: 'expense.created',
        seq: 2,
        payload: {
          v: 1,
          expenseId: 'e2',
          label: 'Test expense',
          date: '2026-01-01',
          payerId: 'bob',
          amount: money(500),
          shares: new Map([['bob', money(500)]]),
        },
      },
      { type: 'expense.deleted', seq: 3, payload: { v: 1, expenseId: 'e2' } },
    ];
    const { expenses } = computeProjections(events);
    expect(expenses.has('e1')).toBe(true);
    expect(expenses.has('e2')).toBe(false);
  });

  it('a deletion is a permanent tombstone across all entity kinds', () => {
    const events: DomainEvent[] = [
      {
        type: 'settlement.created',
        seq: 1,
        payload: { v: 1, settlementId: 's1', fromMemberId: 'a', toMemberId: 'b', amount: money(100) },
      },
      { type: 'settlement.deleted', seq: 2, payload: { v: 1, settlementId: 's1' } },
      {
        type: 'settlement.created',
        seq: 3,
        payload: { v: 1, settlementId: 's1', fromMemberId: 'a', toMemberId: 'b', amount: money(999) },
      },
    ];
    const { settlements } = computeProjections(events);
    expect(settlements.has('s1')).toBe(false);
  });

  it('materializes a recurring expense, tracking suspension via updates', () => {
    const events: DomainEvent[] = [
      {
        type: 'recurring.created',
        seq: 1,
        payload: {
          v: 1,
          recurringId: 'r1',
          label: 'Loyer',
          payerId: 'alice',
          amount: money(80000),
          dayOfMonth: 1,
          split: { mode: 'equal', memberIds: ['alice', 'bob'] },
        },
      },
      {
        type: 'recurring.updated',
        seq: 2,
        payload: {
          v: 1,
          recurringId: 'r1',
          label: 'Loyer',
          payerId: 'alice',
          amount: money(80000),
          dayOfMonth: 1,
          split: { mode: 'equal', memberIds: ['alice', 'bob'] },
          suspended: true,
        },
      },
    ];
    const { recurringExpenses } = computeProjections(events);
    expect(recurringExpenses.get('r1')?.suspended).toBe(true);
  });

  it('excludes a deleted recurring expense', () => {
    const events: DomainEvent[] = [
      {
        type: 'recurring.created',
        seq: 1,
        payload: {
          v: 1,
          recurringId: 'r1',
          label: 'Box',
          payerId: 'alice',
          amount: money(3000),
          dayOfMonth: 5,
          split: { mode: 'equal', memberIds: ['alice', 'bob'] },
        },
      },
      { type: 'recurring.deleted', seq: 2, payload: { v: 1, recurringId: 'r1' } },
    ];
    const { recurringExpenses } = computeProjections(events);
    expect(recurringExpenses.has('r1')).toBe(false);
  });

  it('materializes a split profile', () => {
    const events: DomainEvent[] = [
      {
        type: 'split_profile.created',
        seq: 1,
        payload: {
          v: 1,
          profileId: 'p1',
          name: 'Courses 40/40/20',
          definition: {
            mode: 'percentage',
            percentages: new Map([
              ['alice', 40],
              ['bob', 40],
              ['carol', 20],
            ]),
          },
        },
      },
    ];
    const { splitProfiles } = computeProjections(events);
    expect(splitProfiles.get('p1')?.name).toBe('Courses 40/40/20');
  });

  it('materializes an attachment and excludes it once removed', () => {
    const events: DomainEvent[] = [
      { type: 'attachment.added', seq: 1, payload: { v: 1, attachmentId: 'a1', expenseId: 'e1', storageKey: 'k1' } },
      { type: 'attachment.removed', seq: 2, payload: { v: 1, attachmentId: 'a1' } },
    ];
    const { attachments } = computeProjections(events);
    expect(attachments.has('a1')).toBe(false);
  });

  it('tracks period closure state', () => {
    const events: DomainEvent[] = [
      { type: 'period.closed', seq: 1, payload: { v: 1, periodId: 'jan' } },
    ];
    const { periods } = computeProjections(events);
    expect(periods.get('jan')).toEqual({ periodId: 'jan', closed: true, closedAtSeq: 1 });
  });

  it('is insensitive to the input order, sorting by seq first', () => {
    const events: DomainEvent[] = [
      { type: 'member.removed', seq: 2, payload: { v: 1, memberId: 'm1' } },
      { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'm1', name: 'Alice' } },
    ];
    const { members } = computeProjections(events);
    expect(members.get('m1')).toEqual({
      memberId: 'm1',
      name: 'Alice',
      removed: true,
      notificationLevel: 'all',
      weights: [],
      periods: [{ from: null, to: null }],
      joinedOn: null,
      leftOn: null,
    });
  });
});
