import type { SubscriptionStatus } from '@zero/core';
import type { PricingPlan } from './payment-provider.js';

export interface SubscriptionRecord {
  readonly groupId: string;
  readonly stripeCustomerId: string;
  readonly stripeSubscriptionId: string | null;
  readonly status: SubscriptionStatus;
  readonly currentPeriodEnd: string | null;
  /** Set once at checkout; later subscription webhooks don't carry it, so it's carried over as-is. */
  readonly plan: PricingPlan | null;
}

/**
 * Subscriptions live outside the event journal (section 10.3), same
 * reasoning as `InviteStore`: they're server-owned state driven by Stripe
 * webhooks, not something a device should ever author as a domain event.
 * One row per group — `find` returning `null` is the group's `'none'`
 * status (see `@zero/core`'s `subscription.ts`), so there's no explicit
 * "create" for the free state.
 */
export interface SubscriptionStore {
  find(groupId: string): Promise<SubscriptionRecord | null>;
  upsert(record: SubscriptionRecord): Promise<void>;
  /** Part of a full group deletion. Does not touch Stripe — the caller cancels there first. */
  delete(groupId: string): Promise<void>;
  /** Every subscription record — only for the renewal-reminder cron job, never for a request handler. */
  listAll(): Promise<SubscriptionRecord[]>;
}
