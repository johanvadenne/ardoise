import { DEFAULT_WEIGHT, money, type SplitInput } from '@zero/core';

export type SplitMode = SplitInput['mode'];

/** The per-member text-input state a split-mode form works with. */
export interface SplitFormState {
  readonly mode: SplitMode;
  readonly participating: Record<string, boolean>;
  readonly weights: Record<string, string>;
  readonly percentages: Record<string, string>;
  readonly fixedAmounts: Record<string, string>;
}

/** Fresh form state for a brand-new expense: everyone in, equal shares. */
function emptyFormState(memberIds: readonly string[], mode: SplitMode = 'equal'): SplitFormState {
  const participating: Record<string, boolean> = {};
  const weights: Record<string, string> = {};
  const percentages: Record<string, string> = {};
  const fixedAmounts: Record<string, string> = {};

  for (const id of memberIds) {
    participating[id] = true;
    weights[id] = '1';
    percentages[id] = '';
    fixedAmounts[id] = '';
  }

  return { mode, participating, weights, percentages, fixedAmounts };
}

/** Pre-fills form state from an existing split — the edit-screen case. */
export function splitInputToFormState(
  split: SplitInput | null,
  memberIds: readonly string[],
): SplitFormState {
  if (!split) return emptyFormState(memberIds);

  // Starts blank, not defaulted to weight 1: a member absent from the
  // persisted split must stay excluded when the split is rebuilt, not
  // silently reappear because their field happened to default to "1".
  const state: SplitFormState = {
    mode: split.mode,
    participating: Object.fromEntries(memberIds.map((id) => [id, false])),
    weights: Object.fromEntries(memberIds.map((id) => [id, ''])),
    percentages: Object.fromEntries(memberIds.map((id) => [id, ''])),
    fixedAmounts: Object.fromEntries(memberIds.map((id) => [id, ''])),
  };

  switch (split.mode) {
    case 'equal':
      for (const id of split.memberIds) state.participating[id] = true;
      break;
    case 'weighted':
      for (const [id, weight] of split.weights) state.weights[id] = String(weight);
      break;
    case 'percentage':
      for (const [id, percentage] of split.percentages) state.percentages[id] = String(percentage);
      break;
    case 'fixed':
      for (const [id, amount] of split.amounts) state.fixedAmounts[id] = (amount / 100).toFixed(2);
      break;
    // Un prorata ne se ressaisit pas : ses poids viennent des membres, pas du
    // formulaire. On ne relit donc que les clés — qui participe — et les
    // valeurs seront re-résolues à la date de la dépense au moment de
    // reconstruire le `SplitInput`.
    case 'prorata':
      for (const id of split.weights.keys()) state.participating[id] = true;
      break;
  }

  return state;
}

/**
 * Builds the `SplitInput` `computeSplit` expects, or `null` if nobody's in it yet.
 *
 * `resolveWeights` ne sert qu'au mode prorata : c'est l'appelant qui sait à
 * quelle date la dépense est datée, donc quels poids étaient en vigueur ce
 * jour-là. Absent, chacun pèse une part — le prorata dégénère alors en parts
 * égales, ce qui est le bon repli : on n'invente jamais une répartition.
 */
export function formStateToSplitInput(
  state: SplitFormState,
  memberIds: readonly string[],
  resolveWeights?: (ids: readonly string[]) => ReadonlyMap<string, number>,
): SplitInput | null {
  if (state.mode === 'equal') {
    const ids = memberIds.filter((id) => state.participating[id]);
    return ids.length > 0 ? { mode: 'equal', memberIds: ids } : null;
  }

  if (state.mode === 'prorata') {
    const ids = memberIds.filter((id) => state.participating[id]);
    if (ids.length === 0) return null;
    const resolved = resolveWeights?.(ids);
    const weights = new Map(ids.map((id) => [id, resolved?.get(id) ?? DEFAULT_WEIGHT]));
    return { mode: 'prorata', weights };
  }

  if (state.mode === 'weighted') {
    const entries = memberIds
      .map((id): [string, number] => [id, parseFloat(state.weights[id] || '0')])
      .filter(([, weight]) => weight > 0);
    return entries.length > 0 ? { mode: 'weighted', weights: new Map(entries) } : null;
  }

  if (state.mode === 'percentage') {
    const entries = memberIds
      .map((id): [string, number] => [id, parseFloat(state.percentages[id] || '0')])
      .filter(([, percentage]) => percentage > 0);
    return entries.length > 0 ? { mode: 'percentage', percentages: new Map(entries) } : null;
  }

  const entries = memberIds
    .map((id): [string, number] => [id, Math.round((parseFloat(state.fixedAmounts[id] || '0') || 0) * 100)])
    .filter(([, cents]) => cents > 0);
  return entries.length > 0
    ? { mode: 'fixed', amounts: new Map(entries.map(([id, cents]) => [id, money(cents)])) }
    : null;
}
