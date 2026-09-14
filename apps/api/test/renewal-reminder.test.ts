import { beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { InMemoryEmailProvider } from '../src/email-provider.memory.js';
import { InMemoryEventStore } from '../src/event-store.memory.js';
import { InMemoryPaymentProvider } from '../src/payment-provider.memory.js';
import { sendDueRenewalReminders } from '../src/renewal-reminder.js';
import { InMemorySubscriptionStore } from '../src/subscription-store.memory.js';

const NOW = new Date('2026-09-15T00:00:00.000Z');

describe('sendDueRenewalReminders', () => {
  let eventStore: InMemoryEventStore;
  let subscriptionStore: InMemorySubscriptionStore;
  let paymentProvider: InMemoryPaymentProvider;
  let emailProvider: InMemoryEmailProvider;
  let groupId: string;

  beforeEach(async () => {
    eventStore = new InMemoryEventStore();
    subscriptionStore = new InMemorySubscriptionStore();
    paymentProvider = new InMemoryPaymentProvider();
    emailProvider = new InMemoryEmailProvider();
    groupId = randomUUID();

    await eventStore.append(
      groupId,
      [
        {
          id: randomUUID(),
          type: 'group.created',
          clientTs: '2026-01-01T00:00:00.000Z',
          payload: { v: 1, groupId, name: 'Coloc', currency: 'EUR' },
        },
      ],
      { deviceId: 'device-a' },
    );
  });

  it('sends a reminder for a monthly subscription renewing in exactly the lead time', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      status: 'active',
      currentPeriodEnd: '2026-09-18T00:00:00.000Z',
      plan: 'monthly',
    });
    paymentProvider.setCustomerEmail('cus_1', 'alice@example.com');

    const sent = await sendDueRenewalReminders(eventStore, subscriptionStore, paymentProvider, emailProvider, NOW);

    expect(sent).toEqual([{ groupId, email: 'alice@example.com' }]);
    expect(emailProvider.sent).toEqual([
      {
        to: 'alice@example.com',
        details: { groupName: 'Coloc', plan: 'monthly', amountCents: 250, currentPeriodEnd: '2026-09-18T00:00:00.000Z' },
      },
    ]);
  });

  it('does not send outside the exact reminder day', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      status: 'active',
      currentPeriodEnd: '2026-09-25T00:00:00.000Z',
      plan: 'monthly',
    });
    paymentProvider.setCustomerEmail('cus_1', 'alice@example.com');

    expect(await sendDueRenewalReminders(eventStore, subscriptionStore, paymentProvider, emailProvider, NOW)).toEqual([]);
  });

  it('never sends for a lifetime subscription', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: null,
      status: 'lifetime',
      currentPeriodEnd: null,
      plan: 'lifetime',
    });
    paymentProvider.setCustomerEmail('cus_1', 'alice@example.com');

    expect(await sendDueRenewalReminders(eventStore, subscriptionStore, paymentProvider, emailProvider, NOW)).toEqual([]);
    expect(emailProvider.sent).toEqual([]);
  });

  it('never sends for a free group (no subscription record)', async () => {
    expect(await sendDueRenewalReminders(eventStore, subscriptionStore, paymentProvider, emailProvider, NOW)).toEqual([]);
  });

  it('skips a group with no email on file at Stripe', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      status: 'active',
      currentPeriodEnd: '2026-09-18T00:00:00.000Z',
      plan: 'monthly',
    });
    // No setCustomerEmail call — Stripe has nothing on file.

    expect(await sendDueRenewalReminders(eventStore, subscriptionStore, paymentProvider, emailProvider, NOW)).toEqual([]);
  });

  it('does not send for a canceled or past_due subscription', async () => {
    await subscriptionStore.upsert({
      groupId,
      stripeCustomerId: 'cus_1',
      stripeSubscriptionId: 'sub_1',
      status: 'canceled',
      currentPeriodEnd: '2026-09-18T00:00:00.000Z',
      plan: 'monthly',
    });
    paymentProvider.setCustomerEmail('cus_1', 'alice@example.com');

    expect(await sendDueRenewalReminders(eventStore, subscriptionStore, paymentProvider, emailProvider, NOW)).toEqual([]);
  });
});
