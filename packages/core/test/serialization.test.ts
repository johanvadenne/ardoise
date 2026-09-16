import { describe, expect, it } from 'vitest';
import {
  mapToRecord,
  projectionsToJSON,
  recordToMap,
  splitInputFromJSON,
  splitInputToJSON,
} from '../src/serialization.js';
import { money } from '../src/money.js';
import { computeProjections } from '../src/projections.js';
import type { SplitInput } from '../src/split.js';
import type { DomainEvent } from '../src/events.js';

describe('mapToRecord / recordToMap', () => {
  it('round-trips a Map through a plain object', () => {
    const map = new Map([
      ['b', 1],
      ['a', 2],
    ]);
    const record = mapToRecord(map);
    expect(record).toEqual({ b: 1, a: 2 });
    expect(recordToMap(record)).toEqual(map);
  });
});

describe('splitInputToJSON / splitInputFromJSON', () => {
  it('round-trips the equal mode, which carries no map', () => {
    const input: SplitInput = { mode: 'equal', memberIds: ['a', 'b'] };
    const json = splitInputToJSON(input);
    expect(json).toEqual({ mode: 'equal', memberIds: ['a', 'b'] });
    expect(splitInputFromJSON(json)).toEqual(input);
  });

  it('round-trips the weighted mode', () => {
    const input: SplitInput = {
      mode: 'weighted',
      weights: new Map([
        ['a', 2],
        ['b', 1.5],
      ]),
    };
    const json = splitInputToJSON(input);
    expect(json).toEqual({ mode: 'weighted', weights: { a: 2, b: 1.5 } });
    expect(splitInputFromJSON(json)).toEqual(input);
  });

  it('round-trips the percentage mode', () => {
    const input: SplitInput = {
      mode: 'percentage',
      percentages: new Map([
        ['a', 40],
        ['b', 60],
      ]),
    };
    expect(splitInputFromJSON(splitInputToJSON(input))).toEqual(input);
  });

  it('round-trips the fixed mode, converting Money through plain cents', () => {
    const input: SplitInput = {
      mode: 'fixed',
      amounts: new Map([
        ['a', money(600)],
        ['b', money(400)],
      ]),
    };
    const json = splitInputToJSON(input);
    expect(json).toEqual({ mode: 'fixed', amounts: { a: 600, b: 400 } });
    expect(splitInputFromJSON(json)).toEqual(input);
  });

  it('survives an actual JSON.stringify/parse round-trip', () => {
    const input: SplitInput = {
      mode: 'weighted',
      weights: new Map([['a', 1]]),
    };
    const roundTripped = JSON.parse(JSON.stringify(splitInputToJSON(input)));
    expect(splitInputFromJSON(roundTripped)).toEqual(input);
  });
});

describe('projectionsToJSON', () => {
  it('renders an expense with plain-object shares, surviving JSON.stringify', () => {
    const events: DomainEvent[] = [
      {
        type: 'expense.created',
        seq: 1,
        payload: {
          v: 1,
          expenseId: 'e1',
          label: 'Courses',
          date: '2026-01-01',
          payerId: 'alice',
          amount: money(1000),
          shares: new Map([
            ['alice', money(500)],
            ['bob', money(500)],
          ]),
        },
      },
    ];
    const json = projectionsToJSON(computeProjections(events));
    const roundTripped = JSON.parse(JSON.stringify(json));
    expect(roundTripped.expenses).toEqual([
      {
        expenseId: 'e1',
        label: 'Courses',
        date: '2026-01-01',
        // L'événement d'origine est en v1 : le rejeu le normalise en une avance
        // unique couvrant tout le montant, et c'est cette forme qui est
        // sérialisée. Le journal, lui, garde sa v1 intacte.
        payers: { alice: 1000 },
        amount: 1000,
        shares: { alice: 500, bob: 500 },
      },
    ]);
  });

  it('renders a split profile definition as plain objects', () => {
    const events: DomainEvent[] = [
      {
        type: 'split_profile.created',
        seq: 1,
        payload: {
          v: 1,
          profileId: 'p1',
          name: 'Courses',
          definition: { mode: 'percentage', percentages: new Map([['alice', 100]]) },
        },
      },
    ];
    const json = projectionsToJSON(computeProjections(events));
    expect(json.splitProfiles).toEqual([
      {
        profileId: 'p1',
        name: 'Courses',
        definition: { mode: 'percentage', percentages: { alice: 100 } },
      },
    ]);
  });

  it('produces an empty-array shape for every projection kind when there are no events', () => {
    const json = projectionsToJSON(computeProjections([]));
    expect(json).toEqual({
      groups: [],
      members: [],
      devices: [],
      expenses: [],
      settlements: [],
      recurringExpenses: [],
      splitProfiles: [],
      attachments: [],
      periods: [],
      deposits: [],
      contributions: [],
      fundCalls: [],
    });
  });
});
