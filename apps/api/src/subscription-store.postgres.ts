import { eq } from 'drizzle-orm';
import type { SubscriptionStatus } from '@zero/core';
import type { Database } from './db/client.js';
import { subscriptions } from './db/schema.js';
import type { PricingPlan } from './payment-provider.js';
import type { SubscriptionRecord, SubscriptionStore } from './subscription-store.js';

type SubscriptionRow = typeof subscriptions.$inferSelect;

function toRecord(row: SubscriptionRow): SubscriptionRecord {
  return {
    groupId: row.groupId,
    stripeCustomerId: row.stripeCustomerId,
    stripeSubscriptionId: row.stripeSubscriptionId,
    status: row.status as SubscriptionStatus,
    currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
    plan: (row.plan as PricingPlan | null) ?? null,
  };
}

/**
 * Postgres-backed SubscriptionStore. NOTE: like the other Postgres adapters
 * in this codebase, written against the schema but not exercised against a
 * real Postgres instance in this environment (no Docker/psql available
 * here).
 */
export class PostgresSubscriptionStore implements SubscriptionStore {
  constructor(private readonly db: Database) {}

  async find(groupId: string): Promise<SubscriptionRecord | null> {
    const [row] = await this.db
      .select()
      .from(subscriptions)
      .where(eq(subscriptions.groupId, groupId))
      .limit(1);
    return row ? toRecord(row) : null;
  }

  async upsert(record: SubscriptionRecord): Promise<void> {
    const values = {
      groupId: record.groupId,
      stripeCustomerId: record.stripeCustomerId,
      stripeSubscriptionId: record.stripeSubscriptionId,
      status: record.status,
      currentPeriodEnd: record.currentPeriodEnd ? new Date(record.currentPeriodEnd) : null,
      plan: record.plan,
    };
    await this.db
      .insert(subscriptions)
      .values(values)
      .onConflictDoUpdate({ target: subscriptions.groupId, set: values });
  }

  async delete(groupId: string): Promise<void> {
    await this.db.delete(subscriptions).where(eq(subscriptions.groupId, groupId));
  }

  async listAll(): Promise<SubscriptionRecord[]> {
    const rows = await this.db.select().from(subscriptions);
    return rows.map(toRecord);
  }
}
