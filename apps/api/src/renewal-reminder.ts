import { computeProjections, isRenewalReminderDue, PRICING_CENTS } from '@zero/core';
import type { EmailProvider } from './email-provider.js';
import type { EventStore } from './event-store.js';
import type { PaymentProvider } from './payment-provider.js';
import type { SubscriptionStore } from './subscription-store.js';
import { toDomainEvent } from './wire.js';

/**
 * The daily job behind "email de rappel avant renouvellement automatique"
 * (Lot 4 checklist): for every group whose subscription renews in exactly
 * `isRenewalReminderDue`'s lead time, look up its Stripe billing email and
 * send a reminder. Meant to run once a day from a plain OS crontab entry,
 * same posture as `recurring-cron.ts`/`generateDueRecurringExpenses`.
 *
 * Never touches `'lifetime'` subscriptions (no `currentPeriodEnd`, nothing
 * to renew) or a group with no email on file at Stripe — this app never
 * asks for or stores an email of its own.
 */
export async function sendDueRenewalReminders(
  eventStore: EventStore,
  subscriptionStore: SubscriptionStore,
  paymentProvider: PaymentProvider,
  emailProvider: EmailProvider,
  now: Date = new Date(),
): Promise<{ groupId: string; email: string }[]> {
  const sent: { groupId: string; email: string }[] = [];

  for (const record of await subscriptionStore.listAll()) {
    if (record.status !== 'active' && record.status !== 'trialing') continue;
    if (record.plan === null || record.plan === 'lifetime') continue;
    if (!isRenewalReminderDue(record.currentPeriodEnd, now)) continue;

    const email = await paymentProvider.getCustomerEmail(record.stripeCustomerId);
    if (!email) continue;

    const stored = await eventStore.listAll(record.groupId);
    const projections = computeProjections(stored.map(toDomainEvent));
    const groupName = projections.groups.get(record.groupId)?.name ?? 'votre groupe';

    await emailProvider.sendRenewalReminder(email, {
      groupName,
      plan: record.plan,
      amountCents: PRICING_CENTS[record.plan],
      // Non-null: `isRenewalReminderDue` already returned true above, which
      // is only ever possible when `currentPeriodEnd` is set.
      currentPeriodEnd: record.currentPeriodEnd as string,
    });
    sent.push({ groupId: record.groupId, email });
  }

  return sent;
}
