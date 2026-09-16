import { money } from '../src/money.js';
import type { DomainEvent } from '../src/events.js';

/**
 * LE JOURNAL DE RÉFÉRENCE — À NE JAMAIS MODIFIER.
 *
 * Feuille de route V1.2, lot E : « un journal de référence et les soldes
 * attendus, qui ne doit jamais bouger ».
 *
 * Ce fichier fige un groupe entier tel qu'il existe **avant** la V1.2, avec
 * uniquement des événements en version 1. Le test qui l'accompagne rejoue ce
 * journal et compare les soldes et les projections à des valeurs écrites en
 * dur, calculées une fois et vérifiées à la main.
 *
 * ── Pourquoi c'est le filet le plus important du projet ──
 *
 * La V1.2 est la première version qui touche au cœur du modèle. Un bug de rejeu
 * n'y provoque pas un plantage : il produit des soldes **silencieusement faux**
 * chez des gens qui s'en servent pour se rembourser. Un test qui construit ses
 * attentes en appelant le code testé ne détecterait rien — il bougerait avec le
 * bug. Celui-ci ne peut pas : ses attentes sont des constantes.
 *
 * ── Règle d'usage ──
 *
 * Si ce test échoue après un changement, la bonne réaction par défaut est
 * **de corriger le changement**, pas le test. Modifier un nombre ici revient à
 * déclarer qu'un solde déjà affiché à un utilisateur était faux — ça arrive,
 * mais ça se décide, ça ne se fait pas en passant.
 *
 * On peut en revanche **ajouter** des événements à la fin, avec de nouveaux
 * `seq`, pour couvrir de nouveaux cas, tant que les attentes existantes restent
 * inchangées.
 */

export const ALICE = 'a0000000-0000-4000-8000-000000000001';
export const BOB = 'b0000000-0000-4000-8000-000000000002';
export const CHLOE = 'c0000000-0000-4000-8000-000000000003';
export const GROUP = '90000000-0000-4000-8000-000000000000';

export const GOLDEN_JOURNAL: readonly DomainEvent[] = [
  {
    type: 'group.created',
    seq: 1,
    payload: { v: 1, groupId: GROUP, name: 'La Coloc', currency: 'EUR' },
  },
  { type: 'member.added', seq: 2, payload: { v: 1, memberId: ALICE, name: 'Alice' } },
  { type: 'member.added', seq: 3, payload: { v: 1, memberId: BOB, name: 'Bob' } },
  { type: 'member.added', seq: 4, payload: { v: 1, memberId: CHLOE, name: 'Chloé' } },

  // Courses à trois, parts égales : 100 € / 3 laisse un centime de reste, qui
  // va au premier identifiant par ordre croissant. C'est exactement le genre de
  // détail qu'une refonte du rejeu peut casser sans bruit.
  {
    type: 'expense.created',
    seq: 5,
    payload: {
      v: 1,
      expenseId: 'e1000000-0000-4000-8000-000000000001',
      label: 'Courses',
      date: '2026-09-03',
      payerId: ALICE,
      amount: money(100_00),
      shares: new Map([
        [ALICE, money(33_34)],
        [BOB, money(33_33)],
        [CHLOE, money(33_33)],
      ]),
      category: 'courses',
    },
  },

  // Une dépense qui ne concerne que deux des trois membres.
  {
    type: 'expense.created',
    seq: 6,
    payload: {
      v: 1,
      expenseId: 'e1000000-0000-4000-8000-000000000002',
      label: 'Cinéma',
      date: '2026-09-11',
      payerId: BOB,
      amount: money(24_00),
      shares: new Map([
        [BOB, money(12_00)],
        [CHLOE, money(12_00)],
      ]),
    },
  },

  // Modifiée après coup : c'est la dernière version qui compte, pas la première.
  {
    type: 'expense.created',
    seq: 7,
    payload: {
      v: 1,
      expenseId: 'e1000000-0000-4000-8000-000000000003',
      label: 'Électricité',
      date: '2026-09-15',
      payerId: CHLOE,
      amount: money(60_00),
      shares: new Map([
        [ALICE, money(20_00)],
        [BOB, money(20_00)],
        [CHLOE, money(20_00)],
      ]),
    },
  },
  {
    type: 'expense.updated',
    seq: 8,
    payload: {
      v: 1,
      expenseId: 'e1000000-0000-4000-8000-000000000003',
      label: 'Électricité (régularisée)',
      date: '2026-09-15',
      payerId: CHLOE,
      amount: money(90_00),
      shares: new Map([
        [ALICE, money(30_00)],
        [BOB, money(30_00)],
        [CHLOE, money(30_00)],
      ]),
    },
  },

  // Supprimée : elle ne doit peser sur aucun solde, et aucune mise à jour
  // arrivant après ne doit la ressusciter.
  {
    type: 'expense.created',
    seq: 9,
    payload: {
      v: 1,
      expenseId: 'e1000000-0000-4000-8000-000000000004',
      label: 'Erreur de saisie',
      date: '2026-09-18',
      payerId: ALICE,
      amount: money(500_00),
      shares: new Map([[BOB, money(500_00)]]),
    },
  },
  {
    type: 'expense.deleted',
    seq: 10,
    payload: { v: 1, expenseId: 'e1000000-0000-4000-8000-000000000004' },
  },

  // Un remboursement partiel entre deux membres.
  {
    type: 'settlement.created',
    seq: 11,
    payload: {
      v: 1,
      settlementId: 's1000000-0000-4000-8000-000000000001',
      fromMemberId: BOB,
      toMemberId: ALICE,
      amount: money(20_00),
    },
  },

  // Un membre retiré garde son solde et son historique.
  { type: 'member.removed', seq: 12, payload: { v: 1, memberId: CHLOE } },

  { type: 'period.closed', seq: 13, payload: { v: 1, periodId: '2026-09' } },
];

/**
 * LES SOLDES ATTENDUS — ÉCRITS À LA MAIN, PAS CALCULÉS.
 *
 * Vérification, en centimes :
 *
 *   Alice : +10000 (avancé courses) −3334 (part courses) −3000 (part élec)
 *           −2000 (remboursement reçu de Bob)                       = +1666
 *   Bob   : +2400 (avancé cinéma) −3333 (courses) −1200 (cinéma)
 *           −3000 (élec) +2000 (remboursement versé)                = −3133
 *   Chloé : +9000 (avancé élec) −3333 (courses) −1200 (cinéma)
 *           −3000 (élec)                                            = +1467
 *
 *   Somme : 1666 − 3133 + 1467 = 0  ✓
 */
export const GOLDEN_BALANCES: ReadonlyMap<string, number> = new Map([
  [ALICE, 1666],
  [BOB, -3133],
  [CHLOE, 1467],
]);

/** Le total des dépenses vivantes : 100 € + 24 € + 90 €. La supprimée ne compte pas. */
export const GOLDEN_EXPENSE_TOTAL = 214_00;
export const GOLDEN_LIVE_EXPENSE_COUNT = 3;
