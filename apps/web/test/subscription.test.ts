import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import { getCachedSubscription } from '../src/lib/subscription.js';

describe('getCachedSubscription', () => {
  beforeEach(async () => {
    await db.subscriptionCache.clear();
  });

  it('defaults to none/not entitled when nothing has ever been cached', async () => {
    expect(await getCachedSubscription('g1')).toEqual({ status: 'none', currentPeriodEnd: null });
  });

  it('returns the cached status once one has been synced', async () => {
    await db.subscriptionCache.put({ groupId: 'g1', status: 'active', currentPeriodEnd: '2099-01-01T00:00:00.000Z' });
    expect(await getCachedSubscription('g1')).toEqual({ status: 'active', currentPeriodEnd: '2099-01-01T00:00:00.000Z' });
  });

  it('falls back to none for an unrecognized status rather than trusting it', async () => {
    await db.subscriptionCache.put({ groupId: 'g1', status: 'some-future-status', currentPeriodEnd: null });
    expect(await getCachedSubscription('g1')).toEqual({ status: 'none', currentPeriodEnd: null });
  });

  it('keeps groups independent', async () => {
    await db.subscriptionCache.put({ groupId: 'g1', status: 'lifetime', currentPeriodEnd: null });
    expect(await getCachedSubscription('g2')).toEqual({ status: 'none', currentPeriodEnd: null });
  });
});
