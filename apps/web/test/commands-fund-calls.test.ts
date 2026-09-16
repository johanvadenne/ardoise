import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { computeBalances } from '@zero/core';
import { db } from '../src/lib/db.js';
import {
  cancelFundCall,
  createFundCall,
  markFundCallConverted,
  recordContribution,
} from '../src/lib/commands/fund-calls.js';
import { createExpense } from '../src/lib/commands/expenses.js';
import { loadCachedProjections, loadDomainEventsForBalances } from '../src/lib/replay.js';

const groupId = 'g1';
const ALICE = 'alice';
const BOB = 'bob';

async function openCall() {
  return createFundCall({
    groupId,
    label: 'Gîte du week-end',
    collectorId: ALICE,
    amountCents: 80000,
    split: { mode: 'equal', memberIds: [ALICE, BOB] },
    dueDate: '2026-06-01',
    expectedOn: '2026-07-15',
  });
}

const balances = async () => computeBalances(await loadDomainEventsForBalances(groupId));
const sum = (b: Map<string, number>) => [...b.values()].reduce((a, v) => a + v, 0);

describe('appels de fonds (V2, lot B3)', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('splits the total into per-member shares with a deadline', async () => {
    await openCall();
    const call = (await loadCachedProjections(groupId))?.fundCalls[0];

    expect(call?.amount).toBe(80000);
    expect(call?.shares).toEqual({ alice: 40000, bob: 40000 });
    expect(call?.dueDate).toBe('2026-06-01');
    expect(call?.expectedOn).toBe('2026-07-15');
    expect(call?.status).toBe('open');
  });

  /** Annoncer une dépense future n'est pas la faire : rien ne doit bouger. */
  it('moves no balance when the call is merely opened', async () => {
    await openCall();
    const b = await balances();
    expect([...b.values()].every((v) => v === 0) || b.size === 0).toBe(true);
  });

  it('counts a payment as real money moving to the collector', async () => {
    const id = await openCall();
    await recordContribution(groupId, id, BOB, 40000, '2026-05-20');

    const b = await balances();
    expect(b.get(BOB)).toBe(40000);
    expect(b.get(ALICE)).toBe(-40000);
    expect(sum(b)).toBe(0);
  });

  it('marks the call funded once everyone has paid', async () => {
    const id = await openCall();
    await recordContribution(groupId, id, ALICE, 40000, '2026-05-20');
    await recordContribution(groupId, id, BOB, 40000, '2026-05-21');

    expect((await loadCachedProjections(groupId))?.fundCalls[0]?.status).toBe('funded');
  });

  /**
   * Le cycle complet : chacun verse, puis Alice paie le gîte et le déclare
   * comme une dépense ordinaire. Tout le monde revient à zéro sans avoir eu
   * à calculer quoi que ce soit.
   */
  it('nets everyone back to zero once the real expense is declared', async () => {
    const id = await openCall();
    await recordContribution(groupId, id, BOB, 40000, '2026-05-20');

    const expenseId = await createExpense({
      groupId,
      label: 'Gîte du week-end',
      date: '2026-07-15',
      amountCents: 80000,
      payers: new Map([[ALICE, 80000]]),
      split: { mode: 'equal', memberIds: [ALICE, BOB] },
    });
    await markFundCallConverted(groupId, id, expenseId);

    const b = await balances();
    expect(b.get(ALICE)).toBe(0);
    expect(b.get(BOB)).toBe(0);
    expect((await loadCachedProjections(groupId))?.fundCalls[0]?.status).toBe('converted');
  });

  /**
   * Le cas qui compte : le gîte n'a jamais été réservé. L'argent versé ne
   * disparaît pas de l'ardoise — Alice le détient toujours.
   */
  it('keeps the collected money in the balances after a cancellation', async () => {
    const id = await openCall();
    await recordContribution(groupId, id, BOB, 40000, '2026-05-20');
    await cancelFundCall(groupId, id, 'Le gîte était pris');

    expect((await loadCachedProjections(groupId))?.fundCalls[0]?.status).toBe('cancelled');
    const b = await balances();
    expect(b.get(BOB)).toBe(40000);
    expect(b.get(ALICE)).toBe(-40000);
  });

  it('refuses a call or a payment worth nothing', async () => {
    await expect(
      createFundCall({
        groupId,
        label: 'Rien',
        collectorId: ALICE,
        amountCents: 0,
        split: { mode: 'equal', memberIds: [ALICE, BOB] },
        dueDate: '2026-06-01',
      }),
    ).rejects.toThrow(RangeError);

    const id = await openCall();
    await expect(recordContribution(groupId, id, BOB, 0, '2026-05-20')).rejects.toThrow(RangeError);
    await expect(recordContribution(groupId, id, BOB, 12.5, '2026-05-20')).rejects.toThrow(
      RangeError,
    );
  });
});
