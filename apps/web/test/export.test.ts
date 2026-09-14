import { describe, expect, it } from 'vitest';
import { computeProjections, projectionsToJSON } from '@zero/core';
import { projectionsToCsv } from '../src/lib/export.js';
import type { DomainEvent } from '@zero/core';

describe('projectionsToCsv', () => {
  it('renders a header row plus one row per expense and settlement', () => {
    const events: DomainEvent[] = [
      { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'alice', name: 'Alice' } },
      { type: 'member.added', seq: 2, payload: { v: 1, memberId: 'bob', name: 'Bob' } },
      {
        type: 'expense.created',
        seq: 3,
        payload: {
          v: 1,
          expenseId: 'e1',
          label: 'Courses',
          date: '2026-09-01',
          payerId: 'alice',
          amount: 1000 as never,
          shares: new Map([['alice', 500 as never], ['bob', 500 as never]]),
          category: 'Alimentation',
        },
      },
      {
        type: 'settlement.created',
        seq: 4,
        payload: { v: 1, settlementId: 's1', fromMemberId: 'bob', toMemberId: 'alice', amount: 500 as never },
      },
    ];
    const json = projectionsToJSON(computeProjections(events));
    const memberNameById = new Map(json.members.map((m) => [m.memberId, m.name]));

    const csv = projectionsToCsv(json, memberNameById);
    const lines = csv.trim().split('\n');

    expect(lines[0]).toBe('Type,Date,Libellé,Montant,De,Vers,Catégorie');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toBe('Dépense,2026-09-01,Courses,10.00,Alice,,Alimentation');
    expect(lines[2]).toBe('Remboursement,,,5.00,Bob,Alice,');
  });

  it('escapes a label containing a comma or quote', () => {
    const events: DomainEvent[] = [
      { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'alice', name: 'Alice' } },
      {
        type: 'expense.created',
        seq: 2,
        payload: {
          v: 1,
          expenseId: 'e1',
          label: 'Pain, lait et "extras"',
          date: '2026-09-01',
          payerId: 'alice',
          amount: 100 as never,
          shares: new Map([['alice', 100 as never]]),
        },
      },
    ];
    const json = projectionsToJSON(computeProjections(events));
    const memberNameById = new Map(json.members.map((m) => [m.memberId, m.name]));

    const csv = projectionsToCsv(json, memberNameById);
    expect(csv).toContain('"Pain, lait et ""extras"""');
  });
});
