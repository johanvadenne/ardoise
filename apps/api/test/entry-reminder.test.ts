import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { InMemoryEmailProvider } from '../src/email-provider.memory.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryMemberEmailStore } from '../src/member-email-store.memory.js';
import { sendEntryReminders } from '../src/entry-reminder.js';

/** 2026-09-14 est un lundi ; 2026-09-15 un mardi. */
const MONDAY = new Date('2026-09-14T09:00:00Z');
const TUESDAY = new Date('2026-09-15T09:00:00Z');

describe('relance de saisie', () => {
  let store: InMemoryEventStore;
  let emails: InMemoryMemberEmailStore;
  let mailer: InMemoryEmailProvider;
  let groupId: string;
  let alice: string;
  let bob: string;

  beforeEach(async () => {
    store = new InMemoryEventStore();
    emails = new InMemoryMemberEmailStore();
    mailer = new InMemoryEmailProvider();
    groupId = randomUUID();
    alice = randomUUID();
    bob = randomUUID();

    await store.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'group.created',
          clientTs: MONDAY.toISOString(),
          payload: { v: 1, groupId, name: 'La Coloc', currency: 'EUR' },
        },
        {
          id: randomUUID(),
          type: 'member.added',
          clientTs: MONDAY.toISOString(),
          payload: { v: 1, memberId: alice, name: 'Alice' },
        },
        {
          id: randomUUID(),
          type: 'member.added',
          clientTs: MONDAY.toISOString(),
          payload: { v: 1, memberId: bob, name: 'Bob' },
        },
        // Seule Alice a saisi récemment.
        {
          id: randomUUID(),
          type: 'expense.created',
          clientTs: MONDAY.toISOString(),
          payload: {
            v: 1,
            expenseId: randomUUID(),
            label: 'Courses',
            date: '2026-09-12',
            payerId: alice,
            amount: 40_00,
            shares: { [alice]: 20_00, [bob]: 20_00 },
          },
        },
      ],
      { deviceId: randomUUID() },
    );

    await emails.upsert({
      groupId,
      memberId: bob,
      email: 'bob@example.com',
      token: 'jeton-bob',
      createdAt: MONDAY.toISOString(),
    });
  });

  const deps = () => ({
    eventStore: store,
    memberEmailStore: emails,
    emailProvider: mailer,
    publicAppUrl: 'https://zero.example',
  });

  it('nudges the member who has entered nothing', async () => {
    const sent = await sendEntryReminders(deps(), MONDAY);

    expect(sent).toEqual([{ groupId, memberId: bob }]);
    expect(mailer.reminders[0]?.to).toBe('bob@example.com');
    expect(mailer.reminders[0]?.details).toMatchObject({
      groupName: 'La Coloc',
      memberName: 'Bob',
      days: 14,
    });
  });

  /**
   * Le garde-fou « rappel unique » : le job tourne tous les jours, mais n'agit
   * qu'un jour par semaine. Sans ça, Bob recevrait le même message chaque
   * matin jusqu'à céder — du harcèlement, pas un rappel.
   */
  it('does nothing on any other day of the week', async () => {
    expect(await sendEntryReminders(deps(), TUESDAY)).toEqual([]);
    expect(mailer.reminders).toHaveLength(0);
  });

  it('never nudges someone who has entered something recently', async () => {
    await emails.upsert({
      groupId,
      memberId: alice,
      email: 'alice@example.com',
      token: 'jeton-alice',
      createdAt: MONDAY.toISOString(),
    });

    const sent = await sendEntryReminders(deps(), MONDAY);
    expect(sent.map((s) => s.memberId)).toEqual([bob]);
  });

  it('respects a member who asked for closures only', async () => {
    await store.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'member.notification_prefs_updated',
          clientTs: MONDAY.toISOString(),
          payload: { v: 1, memberId: bob, level: 'closures' },
        },
      ],
      { deviceId: randomUUID() },
    );

    expect(await sendEntryReminders(deps(), MONDAY)).toEqual([]);
  });

  it('sends nothing at all when no email provider is configured', async () => {
    const sent = await sendEntryReminders({ ...deps(), emailProvider: null }, MONDAY);
    expect(sent).toEqual([]);
  });

  it('carries a one-click unsubscribe link', async () => {
    await sendEntryReminders(deps(), MONDAY);
    expect(mailer.reminders[0]?.details.unsubscribeUrl).toBe(
      'https://zero.example/recap/jeton-bob?desinscription=1',
    );
  });
});
