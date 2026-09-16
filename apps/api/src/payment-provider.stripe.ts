import Stripe from 'stripe';
import type { SubscriptionStatus } from '@zero/core';
import {
  WebhookSignatureError,
  type CheckoutSessionParams,
  type PaymentProvider,
  type PaymentWebhookEvent,
  type PricingPlan,
} from './payment-provider.js';

export interface StripeConfig {
  readonly secretKey: string;
  readonly webhookSecret: string;
  readonly priceIds: Readonly<Record<PricingPlan, string>>;
}

/**
 * La fin de la période payée d'un abonnement.
 *
 * Stripe l'a déplacée de l'abonnement vers ses **lignes** : `current_period_end`
 * n'existe plus sur `Subscription`, il vit désormais sur chaque
 * `SubscriptionItem`, puisqu'un abonnement peut mêler des lignes aux cycles
 * différents. Les nôtres n'en ont qu'une — un forfait, un cycle —, donc la
 * première ligne fait foi.
 *
 * Renvoie `null` plutôt que de fabriquer une date si l'abonnement n'a aucune
 * ligne : `isEntitled` traite un `currentPeriodEnd` nul comme « pas de fin
 * connue », ce qui est exactement la vérité dans ce cas.
 */
function periodEndOf(subscription: Stripe.Subscription): string | null {
  const seconds = subscription.items.data[0]?.current_period_end;
  return seconds === undefined ? null : new Date(seconds * 1000).toISOString();
}

function toSubscriptionStatus(status: Stripe.Subscription.Status): SubscriptionStatus {
  switch (status) {
    case 'active':
      return 'active';
    case 'trialing':
      return 'trialing';
    case 'past_due':
      return 'past_due';
    case 'unpaid':
    case 'incomplete':
    case 'paused':
      return 'unpaid';
    case 'canceled':
    case 'incomplete_expired':
      return 'canceled';
    default:
      /**
       * Stripe a ouvert son union de statuts (`OtherString`) : de nouvelles
       * valeurs apparaîtront sans que ce code soit recompilé. Un statut inconnu
       * est donc traité comme `'unpaid'` — **fermé par défaut**.
       *
       * Le choix n'est pas neutre : `'unpaid'` ne donne pas accès aux fonctions
       * payantes, mais conserve la ligne d'abonnement, contrairement à
       * `'canceled'` qui se lirait comme une résiliation. En cas de doute, on
       * ne débloque rien et on ne détruit rien.
       */
      return 'unpaid';
  }
}

function requireGroupId(metadata: Stripe.Metadata | null | undefined): string | null {
  return metadata?.['groupId'] ?? null;
}

/**
 * Real Stripe integration. Wired but never exercised live in this
 * environment — no Stripe account exists yet (section: "prepare l'appel,
 * pas de compte réel"), same posture as `sentry.ts` with no DSN. `server.ts`
 * only constructs this when all three env vars are present; until then, the
 * checkout/webhook routes exist but return a clear `payments_not_configured`
 * error instead of crashing the app.
 */
export class StripePaymentProvider implements PaymentProvider {
  private readonly stripe: Stripe;

  constructor(private readonly config: StripeConfig) {
    this.stripe = new Stripe(config.secretKey);
  }

  async createCheckoutSession(params: CheckoutSessionParams): Promise<{ url: string }> {
    const priceId = this.config.priceIds[params.plan];
    const isLifetime = params.plan === 'lifetime';

    const session = await this.stripe.checkout.sessions.create({
      mode: isLifetime ? 'payment' : 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: params.successUrl,
      cancel_url: params.cancelUrl,
      client_reference_id: params.groupId,
      metadata: { groupId: params.groupId, plan: params.plan },
      ...(params.existingStripeCustomerId ? { customer: params.existingStripeCustomerId } : {}),
      ...(isLifetime ? {} : { subscription_data: { metadata: { groupId: params.groupId } } }),
    });

    if (!session.url) throw new Error('Stripe did not return a checkout URL.');
    return { url: session.url };
  }

  async cancelSubscription(stripeSubscriptionId: string): Promise<void> {
    await this.stripe.subscriptions.cancel(stripeSubscriptionId);
  }

  async getCustomerEmail(stripeCustomerId: string): Promise<string | null> {
    const customer = await this.stripe.customers.retrieve(stripeCustomerId);
    if (customer.deleted) return null;
    return customer.email;
  }

  async parseWebhookEvent(rawBody: string, signature: string | undefined): Promise<PaymentWebhookEvent | null> {
    if (!signature) throw new WebhookSignatureError();

    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(rawBody, signature, this.config.webhookSecret);
    } catch {
      throw new WebhookSignatureError();
    }

    switch (event.type) {
      case 'checkout.session.completed':
        return this.handleCheckoutCompleted(event.data.object);
      case 'customer.subscription.updated':
      case 'customer.subscription.created':
        return this.toSubscriptionUpdatedEvent(event.data.object);
      case 'customer.subscription.deleted': {
        const sub = event.data.object;
        const groupId = requireGroupId(sub.metadata);
        if (!groupId) return null;
        return { type: 'subscription.deleted', groupId, stripeSubscriptionId: sub.id };
      }
      default:
        return null;
    }
  }

  private async handleCheckoutCompleted(session: Stripe.Checkout.Session): Promise<PaymentWebhookEvent | null> {
    const groupId = session.client_reference_id ?? requireGroupId(session.metadata);
    const plan = session.metadata?.['plan'] as PricingPlan | undefined;
    if (!groupId || !plan || typeof session.customer !== 'string') return null;

    if (plan === 'lifetime') {
      return {
        type: 'checkout.completed',
        groupId,
        stripeCustomerId: session.customer,
        stripeSubscriptionId: null,
        plan,
        currentPeriodEnd: null,
      };
    }

    if (typeof session.subscription !== 'string') return null;
    // Fetched separately (rather than trusting anything on the checkout
    // session itself) so `currentPeriodEnd` is correct from the very first
    // event — no brief window where the group looks unentitled while
    // waiting for a follow-up `customer.subscription.updated` webhook.
    const subscription = await this.stripe.subscriptions.retrieve(session.subscription);
    return {
      type: 'checkout.completed',
      groupId,
      stripeCustomerId: session.customer,
      stripeSubscriptionId: subscription.id,
      plan,
      currentPeriodEnd: periodEndOf(subscription),
    };
  }

  private toSubscriptionUpdatedEvent(sub: Stripe.Subscription): PaymentWebhookEvent | null {
    const groupId = requireGroupId(sub.metadata);
    if (!groupId) return null;
    return {
      type: 'subscription.updated',
      groupId,
      stripeSubscriptionId: sub.id,
      status: toSubscriptionStatus(sub.status),
      currentPeriodEnd: periodEndOf(sub),
    };
  }
}
