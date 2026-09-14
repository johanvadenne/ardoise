import type { SubscriptionStatus } from '@zero/core';

export type { PricingPlan } from '@zero/core';
import type { PricingPlan } from '@zero/core';

export interface CheckoutSessionParams {
  readonly groupId: string;
  readonly plan: PricingPlan;
  /** Reused as the Stripe customer id on the group's next checkout, once known. */
  readonly existingStripeCustomerId: string | null;
  readonly successUrl: string;
  readonly cancelUrl: string;
}

export type PaymentWebhookEvent =
  | {
      readonly type: 'checkout.completed';
      readonly groupId: string;
      readonly stripeCustomerId: string;
      readonly stripeSubscriptionId: string | null;
      readonly plan: PricingPlan;
      readonly currentPeriodEnd: string | null;
    }
  | {
      // `groupId` comes back from the Stripe subscription's own metadata
      // (set at checkout time), not from the store — so applying this event
      // never needs a "find subscription by Stripe id" index.
      readonly type: 'subscription.updated';
      readonly groupId: string;
      readonly stripeSubscriptionId: string;
      readonly status: SubscriptionStatus;
      readonly currentPeriodEnd: string | null;
    }
  | {
      readonly type: 'subscription.deleted';
      readonly groupId: string;
      readonly stripeSubscriptionId: string;
    };

/**
 * Ports-and-adapters boundary for Stripe, same reasoning as `EventStore`/
 * `InviteStore`/`Storage`: routes and their tests depend only on this
 * interface, never on the real Stripe SDK or network being reachable —
 * there is no live Stripe account to test against in this environment.
 */
export interface PaymentProvider {
  createCheckoutSession(params: CheckoutSessionParams): Promise<{ url: string }>;
  /** L215-1-1: the group's one-click path to actually stop being billed. */
  cancelSubscription(stripeSubscriptionId: string): Promise<void>;
  /**
   * Stripe already collects a billing email at checkout — reused for the
   * renewal-reminder email rather than asking the group to give us one of
   * our own to store (this app's onboarding is deliberately email-free).
   * `null` if Stripe has none on file.
   */
  getCustomerEmail(stripeCustomerId: string): Promise<string | null>;
  /**
   * Verifies the signature and parses a raw webhook body into our own
   * shape. Async: a real subscription checkout completing needs a
   * follow-up API call to fetch the authoritative `currentPeriodEnd`
   * (see `StripePaymentProvider`). Throws `WebhookSignatureError` on a bad
   * signature; returns `null` for an event type we don't act on.
   */
  parseWebhookEvent(rawBody: string, signature: string | undefined): Promise<PaymentWebhookEvent | null>;
}

export class WebhookSignatureError extends Error {
  constructor() {
    super('Invalid Stripe webhook signature.');
    this.name = 'WebhookSignatureError';
  }
}
