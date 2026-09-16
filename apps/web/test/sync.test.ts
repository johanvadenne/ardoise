import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SerializedProjections, WireEvent } from '@zero/core';
import { db, type EventRow } from '../src/lib/db.js';
import { enqueueEvent, syncGroup, type Snapshot, type SyncApi } from '../src/lib/sync.js';

const emptyProjections: SerializedProjections = {
  groups: [],
  members: [],
  devices: [],
  expenses: [],
  settlements: [],
  recurringExpenses: [],
  splitProfiles: [],
  attachments: [],
  periods: [],
  deposits: [],
  contributions: [],
  fundCalls: [],
};

function fakeApi(overrides: Partial<SyncApi> = {}): SyncApi {
  return {
    pushEvents: vi.fn(async () => []),
    pullEvents: vi.fn(async () => []),
    fetchSnapshot: vi.fn(async (): Promise<Snapshot> => ({ seq: 0, projections: emptyProjections })),
    fetchSubscription: vi.fn(async () => ({ status: 'none', currentPeriodEnd: null })),
    ...overrides,
  };
}

function wireMemberAdded(id: string, memberId: string, name: string): WireEvent {
  return {
    id,
    type: 'member.added',
    clientTs: new Date().toISOString(),
    payload: { v: 1, memberId, name },
  };
}

function storedMemberAdded(
  id: string,
  memberId: string,
  name: string,
  groupId: string,
  seq: number,
): EventRow {
  return { ...wireMemberAdded(id, memberId, name), groupId, seq, serverTs: new Date().toISOString() };
}

describe('syncGroup', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('pushes queued events, then clears them from the outbox on confirmation', async () => {
    const groupId = 'g1';
    const event = wireMemberAdded('e1', 'm1', 'Alice');
    await enqueueEvent(groupId, event);

    const api = fakeApi({ pushEvents: vi.fn(async () => [{ id: 'e1', seq: 1 }]) });
    await syncGroup(groupId, api);

    expect(api.pushEvents).toHaveBeenCalledWith(groupId, [{ ...event, groupId }]);
    expect(await db.outbox.count()).toBe(0);
  });

  it('leaves the outbox untouched if the push fails', async () => {
    const groupId = 'g1';
    await enqueueEvent(groupId, wireMemberAdded('e1', 'm1', 'Alice'));

    const api = fakeApi({
      pushEvents: vi.fn(async () => {
        throw new Error('offline');
      }),
    });

    await expect(syncGroup(groupId, api)).rejects.toThrow('offline');
    expect(await db.outbox.count()).toBe(1);
  });

  it('pulls everything past the local cursor', async () => {
    const groupId = 'g1';
    await db.events.add(storedMemberAdded('e0', 'm0', 'Zed', groupId, 1));

    const pulled = storedMemberAdded('e1', 'm1', 'Alice', groupId, 2);
    const api = fakeApi({
      pullEvents: vi.fn(async (_groupId: string, since: number) => {
        expect(since).toBe(1);
        return [pulled];
      }),
    });

    await syncGroup(groupId, api);

    expect(await db.events.get('e1')).toEqual(pulled);
  });

  it('replays locally after a sync cycle, refreshing the projections cache', async () => {
    const groupId = 'g1';
    const pulled = storedMemberAdded('e1', 'm1', 'Alice', groupId, 1);
    const api = fakeApi({ pullEvents: vi.fn(async () => [pulled]) });

    await syncGroup(groupId, api);

    const cached = await db.projectionsCache.get(groupId);
    expect(cached?.seq).toBe(1);
  });

  it('does not call the API to push when the outbox is empty', async () => {
    const api = fakeApi();
    await syncGroup('g1', api);
    expect(api.pushEvents).not.toHaveBeenCalled();
  });

  it('bootstraps from the snapshot on a brand-new device, for an instant first paint', async () => {
    const groupId = 'g1';
    const projections: SerializedProjections = {
      ...emptyProjections,
      members: [
        {
          memberId: 'm1',
          name: 'Alice',
          removed: false,
          notificationLevel: 'all',
          weights: [],
          periods: [],
          joinedOn: null,
          leftOn: null,
        },
      ],
    };
    const api = fakeApi({ fetchSnapshot: vi.fn(async () => ({ seq: 5, projections })) });

    await syncGroup(groupId, api);

    expect(api.fetchSnapshot).toHaveBeenCalledWith(groupId);
  });

  it('does not bootstrap from the snapshot once local events already exist', async () => {
    const groupId = 'g1';
    await db.events.add(storedMemberAdded('e0', 'm0', 'Zed', groupId, 1));

    const api = fakeApi();
    await syncGroup(groupId, api);

    expect(api.fetchSnapshot).not.toHaveBeenCalled();
  });

  it('still backfills real events after bootstrapping from the snapshot', async () => {
    const groupId = 'g1';
    const pulled = storedMemberAdded('e1', 'm1', 'Alice', groupId, 1);
    const api = fakeApi({ pullEvents: vi.fn(async () => [pulled]) });

    await syncGroup(groupId, api);

    expect(await db.events.get('e1')).toEqual(pulled);
  });

  it('refreshes the local subscription cache on every sync cycle', async () => {
    const groupId = 'g1';
    const api = fakeApi({
      fetchSubscription: vi.fn(async () => ({ status: 'active', currentPeriodEnd: '2099-01-01T00:00:00.000Z' })),
    });

    await syncGroup(groupId, api);

    expect(api.fetchSubscription).toHaveBeenCalledWith(groupId);
    const cached = await db.subscriptionCache.get(groupId);
    expect(cached).toEqual({ groupId, status: 'active', currentPeriodEnd: '2099-01-01T00:00:00.000Z' });
  });
});
