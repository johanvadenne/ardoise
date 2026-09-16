import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SerializedProjections, WireEvent } from '@zero/core';
import { db } from '../src/lib/db.js';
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

function memberAdded(id: string, memberId: string, name: string, clientTs: string): WireEvent {
  return { id, type: 'member.added', clientTs, payload: { v: 1, memberId, name } };
}

describe('hard scenario: airplane mode for several days, then reconnect', () => {
  const groupId = 'g1';

  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('queues everything written while offline and flushes it all on the next successful sync', async () => {
    // Three days of local writes, each while `syncGroup` keeps failing.
    const offlineApi = fakeApi({
      pushEvents: vi.fn(async () => {
        throw new Error('offline');
      }),
    });

    await enqueueEvent(groupId, memberAdded('e1', 'm1', 'Alice', '2026-09-01T09:00:00.000Z'));
    await expect(syncGroup(groupId, offlineApi)).rejects.toThrow();

    await enqueueEvent(groupId, memberAdded('e2', 'm2', 'Bob', '2026-09-02T09:00:00.000Z'));
    await expect(syncGroup(groupId, offlineApi)).rejects.toThrow();

    await enqueueEvent(groupId, memberAdded('e3', 'm3', 'Carol', '2026-09-03T09:00:00.000Z'));
    await expect(syncGroup(groupId, offlineApi)).rejects.toThrow();

    // Still all three, untouched — a failed push never drops anything.
    expect(await db.outbox.count()).toBe(3);

    // The plane lands. A real server would now return these same events on
    // the very next pull, seq now assigned — simulate that follow-through
    // rather than just the push acknowledgment.
    const onlineApi = fakeApi({
      pushEvents: vi.fn(async (_groupId: string, events: readonly WireEvent[]) =>
        events.map((event, index) => ({ id: event.id, seq: index + 1 })),
      ),
      pullEvents: vi.fn(async () => [
        { ...memberAdded('e1', 'm1', 'Alice', '2026-09-01T09:00:00.000Z'), groupId, seq: 1, serverTs: '2026-09-01T09:00:01.000Z' },
        { ...memberAdded('e2', 'm2', 'Bob', '2026-09-02T09:00:00.000Z'), groupId, seq: 2, serverTs: '2026-09-02T09:00:01.000Z' },
        { ...memberAdded('e3', 'm3', 'Carol', '2026-09-03T09:00:00.000Z'), groupId, seq: 3, serverTs: '2026-09-03T09:00:01.000Z' },
      ]),
    });
    await syncGroup(groupId, onlineApi);

    expect(await db.outbox.count()).toBe(0);
    expect(onlineApi.pushEvents).toHaveBeenCalledWith(
      groupId,
      expect.arrayContaining([
        expect.objectContaining({ id: 'e1' }),
        expect.objectContaining({ id: 'e2' }),
        expect.objectContaining({ id: 'e3' }),
      ]),
    );

    const json = await import('../src/lib/replay.js').then((m) => m.loadCachedProjections(groupId));
    expect(json?.members.map((m) => m.name).sort()).toEqual(['Alice', 'Bob', 'Carol']);
  });

  it('pushes the queue in clientTs order, not insertion order', async () => {
    // Written out of chronological order — e.g. two tabs queued while both offline.
    await enqueueEvent(groupId, memberAdded('e2', 'm2', 'Bob', '2026-09-02T09:00:00.000Z'));
    await enqueueEvent(groupId, memberAdded('e1', 'm1', 'Alice', '2026-09-01T09:00:00.000Z'));

    const api = fakeApi({
      pushEvents: vi.fn(async (_groupId: string, events: readonly WireEvent[]) =>
        events.map((event, index) => ({ id: event.id, seq: index + 1 })),
      ),
    });
    await syncGroup(groupId, api);

    const pushed = (api.pushEvents as ReturnType<typeof vi.fn>).mock.calls[0]?.[1] as WireEvent[];
    expect(pushed.map((e) => e.id)).toEqual(['e1', 'e2']);
  });
});

describe('hard scenario: the tab closes mid-sync', () => {
  const groupId = 'g1';

  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
  });

  it('resumes correctly if the app closes after push succeeds but before pull completes', async () => {
    await enqueueEvent(groupId, memberAdded('e1', 'm1', 'Alice', '2026-09-01T09:00:00.000Z'));

    // Push confirms server-side (seq assigned), then the "tab closes" —
    // simulated as pullEvents never resolving before the process dies.
    const interruptedApi = fakeApi({
      pushEvents: vi.fn(async () => [{ id: 'e1', seq: 1 }]),
      pullEvents: vi.fn(async () => {
        throw new Error('tab closed');
      }),
    });
    await expect(syncGroup(groupId, interruptedApi)).rejects.toThrow();

    // The push's effect is durable even though the cycle didn't finish:
    // the outbox item is gone (server already has it) and nothing is corrupted.
    expect(await db.outbox.count()).toBe(0);

    // App reopens: a fresh sync pulls the very event it just pushed, since
    // the server is the source of truth and the local cursor is still at 0.
    const resumedApi = fakeApi({
      pullEvents: vi.fn(async (_groupId: string, since: number) => {
        expect(since).toBe(0);
        return [
          {
            ...memberAdded('e1', 'm1', 'Alice', '2026-09-01T09:00:00.000Z'),
            groupId,
            seq: 1,
            serverTs: '2026-09-01T09:00:01.000Z',
          },
        ];
      }),
    });
    await syncGroup(groupId, resumedApi);

    expect(await db.events.get('e1')).toBeDefined();
    const json = await import('../src/lib/replay.js').then((m) => m.loadCachedProjections(groupId));
    expect(json?.members).toMatchObject([{ memberId: 'm1', name: 'Alice', removed: false }]);
  });
});
