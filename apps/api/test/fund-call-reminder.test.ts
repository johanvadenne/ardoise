import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryEmailProvider } from '../src/email-provider.memory.js';
import { InMemoryMemberEmailStore } from '../src/member-email-store.memory.js';
import { sendFundCallReminders } from '../src/fund-call-reminder.js';

const groupId = randomUUID();
const ALICE = randomUUID();
const BOB = randomUUID();

/** Un lundi. Le job n'agit que ce jour-là — voir `fund-call-reminder.ts`. */
const MONDAY = new Date('2026-06-08T09:00:00Z');
const TUESDAY = new Date('2026-06-09T09:00:00Z');

describe('relances d’appel de fonds (V2, lot B3)', () => {
  let eventStore: InMemoryEventStore;
  let memberEmailStore: InMemoryMemberEmailStore;
  let emailProvider: InMemoryEmailProvider;

  async function seed(events: Record<string, unknown>[]) {
    await eventStore.append(
      groupId,
      events.map((payloadAndType) => ({
        id: randomUUID(),
        clientTs: '2026-05-01T10:00:00.000Z',
        ...payloadAndType,
      })) as never,
      { deviceId: randomUUID() },
    );
  }

  function deps() {
    return { eventStore, memberEmailStore, emailProvider, publicAppUrl: 'https://zero.test' };
  }

  beforeEach(async () => {
    eventStore = new InMemoryEventStore();
    memberEmailStore = new InMemoryMemberEmailStore();
    emailProvider = new InMemoryEmailProvider();

    await seed([
      { type: 'group.created', payload: { v: 1, groupId, name: 'Voyage', currency: 'EUR' } },
      { type: 'member.added', payload: { v: 1, memberId: ALICE, name: 'Alice' } },
      { type: 'member.added', payload: { v: 1, memberId: BOB, name: 'Bob' } },
      {
        type: 'fund_call.created',
        payload: {
          v: 1,
          fundCallId: 'f1',
          label: 'Gîte du week-end',
          collectorId: ALICE,
          amount: 80000,
          shares: { [ALICE]: 40000, [BOB]: 40000 },
          dueDate: '2026-06-01',
        },
      },
    ]);

    await memberEmailStore.upsert({
      groupId,
      memberId: BOB,
      email: 'bob@exemple.fr',
      token: 'tok-bob',
      createdAt: new Date().toISOString(),
    });
  });

  it('chases whoever has not paid after the deadline', async () => {
    const sent = await sendFundCallReminders(deps(), MONDAY);

    expect(sent).toEqual([{ groupId, memberId: BOB, fundCallId: 'f1' }]);
    expect(emailProvider.fundCallReminders).toHaveLength(1);
    expect(emailProvider.fundCallReminders[0]?.to).toBe('bob@exemple.fr');
  });

  /**
   * Ce que le message dit, et surtout ce qu'il ne dit pas : il constate ce qui
   * reste à verser et à qui. Il ne nomme **personne d'autre** — un rappel qui
   * dit qui a déjà payé transforme un oubli en affaire personnelle.
   */
  it('says what is owed and to whom, and names nobody else', async () => {
    await sendFundCallReminders(deps(), MONDAY);
    const details = emailProvider.fundCallReminders[0]?.details;

    expect(details?.outstandingCents).toBe(40000);
    expect(details?.collectorName).toBe('Alice');
    expect(details?.callLabel).toBe('Gîte du week-end');
    expect(details?.unsubscribeUrl).toContain('tok-bob');
  });

  /**
   * Un seul jour de la semaine : relancer tous les jours jusqu'à ce que la
   * personne cède n'est pas un rappel. Le jour fixe rend l'envoi idempotent
   * sans persister de drapeau « déjà relancé ».
   */
  it('sends nothing on any other day of the week', async () => {
    expect(await sendFundCallReminders(deps(), TUESDAY)).toEqual([]);
    expect(emailProvider.fundCallReminders).toHaveLength(0);
  });

  it('sends nothing before the deadline', async () => {
    const beforeDue = new Date('2026-05-25T09:00:00Z'); // un lundi, avant l'échéance
    expect(await sendFundCallReminders(deps(), beforeDue)).toEqual([]);
  });

  it('stops once the share has been paid', async () => {
    await seed([
      {
        type: 'fund_call.contributed',
        payload: { v: 1, fundCallId: 'f1', memberId: BOB, amount: 40000, date: '2026-06-05' },
      },
    ]);
    expect(await sendFundCallReminders(deps(), MONDAY)).toEqual([]);
  });

  it('stops once the call is cancelled', async () => {
    await seed([{ type: 'fund_call.cancelled', payload: { v: 1, fundCallId: 'f1' } }]);
    expect(await sendFundCallReminders(deps(), MONDAY)).toEqual([]);
  });

  /** Le réglage du membre fait foi : « clôtures uniquement » exclut les relances. */
  it('respects a member who asked not to be nudged', async () => {
    await seed([
      {
        type: 'member.notification_prefs_updated',
        payload: { v: 1, memberId: BOB, level: 'closures' },
      },
    ]);
    expect(await sendFundCallReminders(deps(), MONDAY)).toEqual([]);
  });

  it('sends nothing at all when no email provider is configured', async () => {
    const sent = await sendFundCallReminders({ ...deps(), emailProvider: null }, MONDAY);
    expect(sent).toEqual([]);
  });

  /** L'encaisseur ne se relance pas lui-même pour l'argent qu'il détient. */
  it('never chases the collector', async () => {
    await memberEmailStore.upsert({
      groupId,
      memberId: ALICE,
      email: 'alice@exemple.fr',
      token: 'tok-alice',
      createdAt: new Date().toISOString(),
    });

    const sent = await sendFundCallReminders(deps(), MONDAY);
    expect(sent.map((s) => s.memberId)).toEqual([BOB]);
  });
});
