import { describe, expect, it } from 'vitest';
import { money } from '@zero/core';
import { formStateToSplitInput, splitInputToFormState } from '../src/lib/split-form.js';

describe('splitInputToFormState / formStateToSplitInput', () => {
  it('round-trips the equal mode', () => {
    const memberIds = ['a', 'b', 'c'];
    const state = splitInputToFormState({ mode: 'equal', memberIds: ['a', 'c'] }, memberIds);
    expect(state.mode).toBe('equal');
    expect(state.participating).toEqual({ a: true, b: false, c: true });

    const rebuilt = formStateToSplitInput(state, memberIds);
    expect(rebuilt).toEqual({ mode: 'equal', memberIds: ['a', 'c'] });
  });

  it('round-trips the weighted mode', () => {
    const memberIds = ['a', 'b'];
    const split = { mode: 'weighted' as const, weights: new Map([['a', 2], ['b', 1.5]]) };
    const state = splitInputToFormState(split, memberIds);
    expect(state.weights).toEqual({ a: '2', b: '1.5' });

    const rebuilt = formStateToSplitInput(state, memberIds);
    expect(rebuilt).toEqual(split);
  });

  it('round-trips the percentage mode', () => {
    const memberIds = ['a', 'b'];
    const split = { mode: 'percentage' as const, percentages: new Map([['a', 40], ['b', 60]]) };
    const state = splitInputToFormState(split, memberIds);
    const rebuilt = formStateToSplitInput(state, memberIds);
    expect(rebuilt).toEqual(split);
  });

  it('round-trips the fixed mode, converting Money back to a decimal string and back', () => {
    const memberIds = ['a', 'b'];
    const split = { mode: 'fixed' as const, amounts: new Map([['a', money(650)], ['b', money(350)]]) };
    const state = splitInputToFormState(split, memberIds);
    expect(state.fixedAmounts).toEqual({ a: '6.50', b: '3.50' });

    const rebuilt = formStateToSplitInput(state, memberIds);
    expect(rebuilt).toEqual(split);
  });

  it('excludes a member with a zero or blank weight from the rebuilt split', () => {
    const memberIds = ['a', 'b'];
    const state = splitInputToFormState(
      { mode: 'weighted', weights: new Map([['a', 1]]) },
      memberIds,
    );
    const rebuilt = formStateToSplitInput(state, memberIds);
    expect(rebuilt).toEqual({ mode: 'weighted', weights: new Map([['a', 1]]) });
  });

  it('returns null when nobody participates', () => {
    const memberIds = ['a', 'b'];
    const state = splitInputToFormState({ mode: 'equal', memberIds: [] }, memberIds);
    expect(formStateToSplitInput(state, memberIds)).toBeNull();
  });

  it('defaults every member to a weight of 1 when there is no initial split', () => {
    const memberIds = ['a', 'b'];
    const state = splitInputToFormState(null, memberIds);
    expect(state.mode).toBe('equal');
    expect(state.participating).toEqual({ a: true, b: true });
    expect(state.weights).toEqual({ a: '1', b: '1' });
  });
});

describe('mode prorata (V2, lot B1)', () => {
  /**
   * Le contraire de tous les autres modes : le prorata ne mémorise pas ses
   * poids, il les redemande. C'est ce qui permet à un profil « Courses au
   * prorata » de suivre les poids du jour de la dépense au lieu de figer ceux
   * du jour où le profil a été créé.
   */
  it('resolves its weights from the caller instead of the form', () => {
    const memberIds = ['a', 'b'];
    const state = splitInputToFormState({ mode: 'equal', memberIds }, memberIds);
    const prorata = { ...state, mode: 'prorata' as const };

    const rebuilt = formStateToSplitInput(prorata, memberIds, () => new Map([['a', 1], ['b', 3]]));
    expect(rebuilt).toEqual({ mode: 'prorata', weights: new Map([['a', 1], ['b', 3]]) });
  });

  it('keeps only the members ticked, not everyone with a weight', () => {
    const memberIds = ['a', 'b', 'c'];
    const state = splitInputToFormState({ mode: 'equal', memberIds: ['a', 'c'] }, memberIds);
    const prorata = { ...state, mode: 'prorata' as const };

    const rebuilt = formStateToSplitInput(prorata, memberIds, () =>
      new Map([['a', 2], ['b', 5], ['c', 1]]),
    );
    expect(rebuilt).toEqual({ mode: 'prorata', weights: new Map([['a', 2], ['c', 1]]) });
  });

  /**
   * Re-lire un prorata enregistré ne doit ressusciter que la liste des
   * participants. Les poids stockés sont ceux d'alors : les reprendre tels
   * quels réécrirait une répartition avec des chiffres périmés.
   */
  it('reads back only who participates, then re-resolves the weights', () => {
    const memberIds = ['a', 'b'];
    const state = splitInputToFormState(
      { mode: 'prorata', weights: new Map([['a', 1], ['b', 2]]) },
      memberIds,
    );
    expect(state.mode).toBe('prorata');
    expect(state.participating).toEqual({ a: true, b: true });

    const rebuilt = formStateToSplitInput(state, memberIds, () => new Map([['a', 4], ['b', 1]]));
    expect(rebuilt).toEqual({ mode: 'prorata', weights: new Map([['a', 4], ['b', 1]]) });
  });

  /** Sans résolveur, chacun pèse une part : on dégénère en parts égales. */
  it('falls back to one part each rather than inventing a split', () => {
    const memberIds = ['a', 'b'];
    const state = splitInputToFormState({ mode: 'equal', memberIds }, memberIds);
    const rebuilt = formStateToSplitInput({ ...state, mode: 'prorata' }, memberIds);
    expect(rebuilt).toEqual({ mode: 'prorata', weights: new Map([['a', 1], ['b', 1]]) });
  });

  it('returns null when nobody is ticked', () => {
    const memberIds = ['a', 'b'];
    const state = splitInputToFormState({ mode: 'equal', memberIds: [] }, memberIds);
    expect(formStateToSplitInput({ ...state, mode: 'prorata' }, memberIds)).toBeNull();
  });
});
