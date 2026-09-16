import { describe, expect, it } from 'vitest';
import { computeBalances, computeProjections, computeSplit, money } from '../src/index.js';
import type { DomainEvent } from '../src/index.js';

/**
 * « Vérification que le rejeu complet du journal reste sous 2 secondes sur le
 * plus gros groupe existant » (V1.1, lot D).
 *
 * Aucun groupe réel n'existe encore : ce test en fabrique un plus gros que
 * tout ce qu'une colocation produira, et vérifie que le rejeu tient largement
 * le budget. Ce n'est pas la mesure demandée par la feuille de route — celle-ci
 * exige des données de production — mais c'est le filet qui attrape une
 * régression algorithmique avant qu'elle n'atteigne la production, par exemple
 * un `O(n²)` glissé dans une projection.
 *
 * Ordre de grandeur visé : une colocation de 5 personnes qui saisit 10 dépenses
 * par jour pendant 5 ans produit environ 18 000 événements. On en rejoue 20 000.
 */
const MEMBERS = ['alice', 'bob', 'chloe', 'david', 'eve'];
const EVENT_COUNT = 20_000;
const BUDGET_MS = 2_000;

function buildJournal(): DomainEvent[] {
  const events: DomainEvent[] = MEMBERS.map((memberId, index) => ({
    type: 'member.added',
    seq: index + 1,
    payload: { v: 1, memberId, name: memberId },
  }));

  let seq = events.length;
  for (let i = 0; events.length < EVENT_COUNT; i += 1) {
    seq += 1;
    const payerId = MEMBERS[i % MEMBERS.length] as string;
    // Une date étalée sur cinq ans, pour que les projections mensuelles et les
    // filtres par période aient réellement de la matière à trier.
    const day = (i % 28) + 1;
    const month = (i % 12) + 1;
    const year = 2021 + Math.floor(i / 4000);

    // La ventilation passe par le vrai calcul de répartition : un jeu d'essai
    // qui arrondit à la louche ferait échouer l'invariant « somme des soldes =
    // zéro » pour une raison qui ne regarde que le test.
    const amount = money(1000 + (i % 500));
    events.push({
      type: 'expense.created',
      seq,
      payload: {
        v: 1,
        expenseId: `e${i}`,
        label: `Dépense ${i}`,
        date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        payerId,
        amount,
        shares: computeSplit(amount, { mode: 'equal', memberIds: MEMBERS }),
      },
    });
  }

  return events;
}

describe('rejeu du journal — budget de temps', () => {
  const events = buildJournal();

  it(`replays ${EVENT_COUNT} events into projections well under ${BUDGET_MS} ms`, () => {
    const started = performance.now();
    const projections = computeProjections(events);
    const elapsed = performance.now() - started;

    expect(projections.members.size).toBe(MEMBERS.length);
    expect(projections.expenses.size).toBeGreaterThan(EVENT_COUNT - MEMBERS.length - 1);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });

  it(`recomputes every balance well under ${BUDGET_MS} ms`, () => {
    const started = performance.now();
    const balances = computeBalances(events);
    const elapsed = performance.now() - started;

    expect(balances.size).toBe(MEMBERS.length);
    expect(elapsed).toBeLessThan(BUDGET_MS);
  });

  /**
   * L'invariant du produit, vérifié à l'échelle : la somme des soldes vaut
   * zéro. À 20 000 dépenses, un centime perdu par arrondi se verrait.
   */
  it('keeps the sum of balances at exactly zero across the whole journal', () => {
    const total = [...computeBalances(events).values()].reduce((acc, value) => acc + value, 0);
    expect(total).toBe(0);
  });
});
