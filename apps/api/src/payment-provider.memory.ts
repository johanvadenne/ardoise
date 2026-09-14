import { randomUUID } from 'node:crypto';
import type { CheckoutSessionParams, PaymentProvider, PaymentWebhookEvent } from './payment-provider.js';

/**
 * A fake Stripe for tests and the in-memory dev server: no network call, no
 * real account. `createCheckoutSession` fabricates a session id and a
 * fake-looking URL; tests drive the rest of the flow by constructing a
 * `PaymentWebhookEvent` directly and POSTing it to `/v1/stripe/webhook`
 * alongside `queueWebhookEvent`, which makes `parseWebhookEvent` return it
 * without needing a real signature.
 */
export class InMemoryPaymentProvider implements PaymentProvider {
  private readonly queuedEvents = new Map<string, PaymentWebhookEvent>();
  private readonly customerEmails = new Map<string, string>();
  public readonly canceledSubscriptionIds: string[] = [];

  async createCheckoutSession(params: CheckoutSessionParams): Promise<{ url: string }> {
    const sessionId = randomUUID();
    return { url: `https://checkout.stripe.test/${sessionId}?group=${params.groupId}&plan=${params.plan}` };
  }

  async cancelSubscription(stripeSubscriptionId: string): Promise<void> {
    this.canceledSubscriptionIds.push(stripeSubscriptionId);
  }

  /** Test helper: makes `getCustomerEmail(stripeCustomerId)` return this address. */
  setCustomerEmail(stripeCustomerId: string, email: string): void {
    this.customerEmails.set(stripeCustomerId, email);
  }

  async getCustomerEmail(stripeCustomerId: string): Promise<string | null> {
    return this.customerEmails.get(stripeCustomerId) ?? null;
  }

  /** Test helper: makes the next `parseWebhookEvent(_, signature)` call return this event. */
  queueWebhookEvent(signature: string, event: PaymentWebhookEvent): void {
    this.queuedEvents.set(signature, event);
  }

  async parseWebhookEvent(_rawBody: string, signature: string | undefined): Promise<PaymentWebhookEvent | null> {
    if (!signature) return null;
    const event = this.queuedEvents.get(signature);
    if (!event) return null;
    this.queuedEvents.delete(signature);
    return event;
  }
}
