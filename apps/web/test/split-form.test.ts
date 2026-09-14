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
