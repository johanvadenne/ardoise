import { describe, expect, it } from 'vitest';
import { computeSplit, money, remapSplitMembers } from '../src/index.js';
import type { SplitInput } from '../src/index.js';

/** Narrows to the percentage mode instead of casting blindly. */
function percentagesOf(split: SplitInput | null): Map<string, number> {
  if (split?.mode !== 'percentage') throw new Error('attendu : une répartition en pourcentages');
  return new Map(split.percentages);
}

/** Alice et Bob reviennent à la rentrée, Chloé non. */
const idMap = new Map([
  ['alice', 'alice2'],
  ['bob', 'bob2'],
]);

describe('remapSplitMembers', () => {
  it('rewrites an equal split onto the new ids, dropping who is gone', () => {
    const remapped = remapSplitMembers(
      { mode: 'equal', memberIds: ['alice', 'bob', 'chloe'] },
      idMap,
    );
    expect(remapped).toEqual({ mode: 'equal', memberIds: ['alice2', 'bob2'] });
  });

  it('keeps weights as they are — they are relative', () => {
    const remapped = remapSplitMembers(
      {
        mode: 'weighted',
        weights: new Map([
          ['alice', 2],
          ['bob', 1],
          ['chloe', 3],
        ]),
      },
      idMap,
    );
    expect(remapped).toEqual({
      mode: 'weighted',
      weights: new Map([
        ['alice2', 2],
        ['bob2', 1],
      ]),
    });
  });

  /**
   * Le piège du mode pourcentage : retirer Chloé d'un 50/30/20 laisse 80, et
   * `computeSplit` refuse tout ce qui ne fait pas exactement 100. On remet donc
   * à l'échelle — et le résultat doit rester utilisable tel quel.
   */
  it('rescales percentages back to exactly 100', () => {
    const remapped = remapSplitMembers(
      {
        mode: 'percentage',
        percentages: new Map([
          ['alice', 50],
          ['bob', 30],
          ['chloe', 20],
        ]),
      },
      idMap,
    );

    const percentages = percentagesOf(remapped);
    expect([...percentages.values()].reduce((a, b) => a + b, 0)).toBe(100);
    expect(percentages.get('alice2')).toBeCloseTo(62.5, 2);
    expect(percentages.get('bob2')).toBeCloseTo(37.5, 2);

    // Et la preuve que c'est réellement exploitable derrière.
    expect(() => computeSplit(money(100_00), remapped!)).not.toThrow();
  });

  it('rescales awkward thirds without drifting off 100', () => {
    const remapped = remapSplitMembers(
      {
        mode: 'percentage',
        percentages: new Map([
          ['alice', 33.33],
          ['bob', 33.33],
          ['chloe', 33.34],
        ]),
      },
      idMap,
    );
    const percentages = percentagesOf(remapped);
    expect([...percentages.values()].reduce((a, b) => a + b, 0)).toBe(100);
    expect(() => computeSplit(money(1000_01), remapped!)).not.toThrow();
  });

  it('carries fixed amounts across for the members who remain', () => {
    const remapped = remapSplitMembers(
      {
        mode: 'fixed',
        amounts: new Map([
          ['alice', money(600)],
          ['chloe', money(400)],
        ]),
      },
      idMap,
    );
    expect(remapped).toEqual({ mode: 'fixed', amounts: new Map([['alice2', 600]]) });
  });

  it('returns null when nobody from the split comes back', () => {
    expect(remapSplitMembers({ mode: 'equal', memberIds: ['chloe'] }, idMap)).toBeNull();
    expect(
      remapSplitMembers({ mode: 'weighted', weights: new Map([['chloe', 1]]) }, idMap),
    ).toBeNull();
    expect(
      remapSplitMembers({ mode: 'percentage', percentages: new Map([['chloe', 100]]) }, idMap),
    ).toBeNull();
    expect(
      remapSplitMembers({ mode: 'fixed', amounts: new Map([['chloe', money(10)]]) }, idMap),
    ).toBeNull();
  });

  it('leaves a split untouched when everyone comes back', () => {
    const full = new Map([
      ['alice', 'alice2'],
      ['bob', 'bob2'],
      ['chloe', 'chloe2'],
    ]);
    expect(remapSplitMembers({ mode: 'equal', memberIds: ['alice', 'bob', 'chloe'] }, full)).toEqual({
      mode: 'equal',
      memberIds: ['alice2', 'bob2', 'chloe2'],
    });
  });
});
