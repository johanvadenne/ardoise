import { describe, expect, it } from 'vitest';
import { computeProjections, type DomainEvent } from '@zero/core';
import { planPushMessages } from '../src/push-notifications.js';
import type { IncomingEvent } from '../src/wire.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '22222222-2222-4222-8222-222222222222';
const CHLOE = '33333333-3333-4333-8333-333333333333';
const GROUP = '44444444-4444-4444-8444-444444444444';

function projectionsWith(extra: DomainEvent[] = []) {
  const base: DomainEvent[] = [
    {
      id: 'e1',
      seq: 1,
      type: 'group.created',
      clientTs: '2026-01-01T00:00:00.000Z',
      deviceId: 'd',
      payload: { v: 1, groupId: GROUP, name: 'La Coloc', currency: 'EUR' },
    } as DomainEvent,
    {
      id: 'e2',
      seq: 2,
      type: 'member.added',
      clientTs: '2026-01-01T00:00:00.000Z',
      deviceId: 'd',
      payload: { v: 1, memberId: ALICE, name: 'Alice' },
    } as DomainEvent,
    {
      id: 'e3',
      seq: 3,
      type: 'member.added',
      clientTs: '2026-01-01T00:00:00.000Z',
      deviceId: 'd',
      payload: { v: 1, memberId: BOB, name: 'Bob' },
    } as DomainEvent,
    {
      id: 'e4',
      seq: 4,
      type: 'member.added',
      clientTs: '2026-01-01T00:00:00.000Z',
      deviceId: 'd',
      payload: { v: 1, memberId: CHLOE, name: 'Chloé' },
    } as DomainEvent,
  ];
  return computeProjections([...base, ...extra]);
}

const expenseEvent: IncomingEvent = {
  id: 'x1',
  type: 'expense.created',
  clientTs: '2026-01-02T10:00:00.000Z',
  payload: {
    v: 1,
    expenseId: 'exp-1',
    label: 'Courses',
    amount: 4550,
    date: '2026-01-02',
    payerId: ALICE,
    shares: { [ALICE]: 1517, [BOB]: 1517, [CHLOE]: 1516 },
  },
} as IncomingEvent;

describe('qui reçoit une notification, et laquelle', () => {
  it('prévient les autres membres quand une dépense est ajoutée', () => {
    const messages = planPushMessages([expenseEvent], projectionsWith(), ALICE);
    expect(messages.map((m) => m.memberId).sort()).toEqual([BOB, CHLOE].sort());
    expect(messages[0]?.title).toBe('Alice a ajouté une dépense');
    expect(messages[0]?.body).toContain('Courses');
    expect(messages[0]?.body).toContain('45,50');
  });

  it('ne prévient jamais celui qui vient de saisir', () => {
    const messages = planPushMessages([expenseEvent], projectionsWith(), ALICE);
    expect(messages.some((m) => m.memberId === ALICE)).toBe(false);
  });

  it('respecte « rien » : ce membre ne reçoit aucune notification', () => {
    const silenced = projectionsWith([
      {
        id: 'e5',
        seq: 5,
        type: 'member.notification_prefs_updated',
        clientTs: '2026-01-01T00:00:00.000Z',
        deviceId: 'd',
        payload: { v: 1, memberId: BOB, level: 'none' },
      } as DomainEvent,
    ]);
    const messages = planPushMessages([expenseEvent], silenced, ALICE);
    expect(messages.map((m) => m.memberId)).toEqual([CHLOE]);
  });

  it('« clôtures uniquement » exclut aussi l’activité courante', () => {
    const closuresOnly = projectionsWith([
      {
        id: 'e5',
        seq: 5,
        type: 'member.notification_prefs_updated',
        clientTs: '2026-01-01T00:00:00.000Z',
        deviceId: 'd',
        payload: { v: 1, memberId: BOB, level: 'closures' },
      } as DomainEvent,
    ]);
    const messages = planPushMessages([expenseEvent], closuresOnly, ALICE);
    expect(messages.map((m) => m.memberId)).toEqual([CHLOE]);
  });

  it('ne prévient pas un membre retiré du groupe', () => {
    const withoutChloe = projectionsWith([
      {
        id: 'e5',
        seq: 5,
        type: 'member.removed',
        clientTs: '2026-01-01T00:00:00.000Z',
        deviceId: 'd',
        payload: { v: 1, memberId: CHLOE },
      } as DomainEvent,
    ]);
    const messages = planPushMessages([expenseEvent], withoutChloe, ALICE);
    expect(messages.map((m) => m.memberId)).toEqual([BOB]);
  });

  it('prévient la personne remboursée, et elle seule', () => {
    const settlement: IncomingEvent = {
      id: 's1',
      type: 'settlement.created',
      clientTs: '2026-01-03T10:00:00.000Z',
      payload: {
        v: 1,
        settlementId: 'set-1',
        fromMemberId: BOB,
        toMemberId: ALICE,
        amount: 1517,
        date: '2026-01-03',
      },
    } as IncomingEvent;

    const messages = planPushMessages([settlement], projectionsWith(), BOB);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.memberId).toBe(ALICE);
    expect(messages[0]?.title).toBe('Vous avez été remboursé');
    expect(messages[0]?.body).toContain('Bob');
    expect(messages[0]?.body).toContain('15,17');
  });

  it('ne notifie rien pour un type d’événement sans intérêt pour le téléphone', () => {
    const renamed: IncomingEvent = {
      id: 'r1',
      type: 'member.updated',
      clientTs: '2026-01-03T10:00:00.000Z',
      payload: { v: 1, memberId: BOB, name: 'Bobby' },
    } as IncomingEvent;
    expect(planPushMessages([renamed], projectionsWith(), ALICE)).toEqual([]);
  });
});
