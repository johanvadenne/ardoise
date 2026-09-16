import Dexie from 'dexie';
import {
  memberCan,
  permissionDenialReason,
  permissionForEventType,
  type SerializedProjections,
  type WireEvent,
} from '@zero/core';
import { db, type EventRow } from './db.js';
import { purgeOldEvents } from './purge.js';
import { loadCachedProjections, replayGroup } from './replay.js';
import { getSession } from './session.js';

export interface AppendResult {
  readonly id: string;
  readonly seq: number;
}

export interface Snapshot {
  readonly seq: number;
  readonly projections: SerializedProjections;
}

export interface SubscriptionStatusResponse {
  readonly status: string;
  readonly currentPeriodEnd: string | null;
}

/** The network boundary — swapped for a fake in tests, for real `fetch` in the app. */
export interface SyncApi {
  pushEvents(groupId: string, events: readonly WireEvent[]): Promise<AppendResult[]>;
  pullEvents(groupId: string, since: number): Promise<EventRow[]>;
  fetchSnapshot(groupId: string): Promise<Snapshot>;
  fetchSubscription(groupId: string): Promise<SubscriptionStatusResponse>;
}

async function currentCursor(groupId: string): Promise<number> {
  const last = await db.events
    .where('[groupId+seq]')
    .between([groupId, Dexie.minKey], [groupId, Dexie.maxKey])
    .last();
  return last?.seq ?? 0;
}

/**
 * A brand-new device has no local events yet, so the normal pull (from
 * seq 0) would replay the group's entire history one event at a time
 * before anything renders. Section 11: "Amorçage d'un nouvel appareil :
 * état projeté + seq courant" — fetch the server's already-computed
 * projections once, just for an instant first paint, then fall through to
 * the ordinary pull to backfill the real events (still needed locally:
 * balances and history always replay from them, never from this cache).
 */
async function bootstrapFromSnapshotIfNeeded(groupId: string, api: SyncApi): Promise<void> {
  const hasLocalEvents = (await db.events.where('groupId').equals(groupId).count()) > 0;
  if (hasLocalEvents) return;

  const snapshot = await api.fetchSnapshot(groupId);
  await db.projectionsCache.put({
    groupId,
    seq: snapshot.seq,
    json: JSON.stringify(snapshot.projections),
  });
}

/**
 * One sync cycle, exactly as specified in section 11 of the product doc:
 * push the outbox, pull everything past the local cursor, replay locally.
 * Safe to call repeatedly and safe to interrupt — the outbox only drops an
 * event once the server has actually confirmed it, and pulling is purely
 * additive (`bulkPut` on server-assigned ids).
 */
export async function syncGroup(groupId: string, api: SyncApi): Promise<void> {
  await bootstrapFromSnapshotIfNeeded(groupId, api);

  const pending = await db.outbox.where('groupId').equals(groupId).sortBy('clientTs');

  if (pending.length > 0) {
    const results = await api.pushEvents(groupId, pending);
    await db.outbox.bulkDelete(results.map((result) => result.id));
  }

  const since = await currentCursor(groupId);
  const pulled = await api.pullEvents(groupId, since);
  if (pulled.length > 0) {
    await db.events.bulkPut(pulled);
  }

  // Cheap and idempotent — see `purge.ts` for why this can never change a
  // computed balance or projection.
  await purgeOldEvents(groupId);

  // Refreshes the only offline-available copy of the group's subscription
  // status — see `SubscriptionCacheRow` in `db.ts` for why this can't just
  // be replayed from local events like everything else here.
  const subscription = await api.fetchSubscription(groupId);
  await db.subscriptionCache.put({ groupId, ...subscription });

  await replayGroup(groupId);
}

/**
 * Queues a locally-created event for the next sync cycle. Read model updates immediately.
 *
 * Le contrôle des rôles (V2, lot B5) a lieu **ici**, et nulle part ailleurs
 * côté client : tout ce qui écrit passe par cette fonction. Le disséminer dans
 * la vingtaine de modules de commandes aurait garanti d'en oublier un, et un
 * oubli ne se voit pas — il produit une écriture locale qui part dans la file,
 * s'affiche comme réussie, puis se fait refuser par le serveur en arrière-plan.
 *
 * C'est du confort d'interface, pas de la sécurité : la décision qui fait
 * autorité est celle de l'API, qui relit la même table depuis `@zero/core`.
 */
export async function enqueueEvent(groupId: string, event: WireEvent): Promise<void> {
  await assertMayWrite(groupId, event.type);
  await db.outbox.put({ ...toPlainEvent(event), groupId });
}

/**
 * Remet l'événement à plat avant de l'écrire dans IndexedDB.
 *
 * Svelte 5 enveloppe tout `$state` dans un `Proxy`. Un écran qui relit une
 * valeur de ses projections et la renvoie dans une commande transmet donc un
 * proxy — et IndexedDB, qui clone structurellement ce qu'on lui donne, refuse
 * net avec `DataCloneError`. Le symptôme est déroutant : masquer une catégorie
 * marchait, la réafficher échouait, parce que la première écriture était un
 * tableau littéral et la seconde un proxy relu depuis l'état.
 *
 * Le faire **ici** plutôt que dans chaque commande supprime la classe entière :
 * tout ce qui écrit passe par cette fonction. Et c'est sans risque, parce qu'un
 * `WireEvent` est par définition du JSON — c'est sa raison d'être.
 */
function toPlainEvent(event: WireEvent): WireEvent {
  return JSON.parse(JSON.stringify(event)) as WireEvent;
}

export class PermissionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PermissionError';
  }
}

async function assertMayWrite(groupId: string, type: string): Promise<void> {
  const permission = permissionForEventType(type);
  if (permission === null) return;

  const session = getSession(groupId);
  // Pas de session : on laisse passer. Le cas n'arrive que pendant la création
  // d'un groupe, avant que l'appareil ne soit rattaché — et le serveur, lui,
  // contrôlera de toute façon.
  if (!session) return;

  const projections = await loadCachedProjections(groupId);
  if (!projections) return;

  const me = projections.members.find((m) => m.memberId === session.memberId);
  // Membre introuvable dans un cache peut-être en retard : on ne bloque pas sur
  // une lecture locale incomplète, le serveur tranchera.
  if (!me) return;

  if (!memberCan(me, permission)) {
    throw new PermissionError(permissionDenialReason(permission));
  }
}

/** Carries the server's error code (e.g. `period_locked`, `quota_exceeded`) for callers that need to react to it, not just display it. */
export class SyncError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'SyncError';
  }
}

export function createHttpSyncApi(baseUrl: string, getDeviceToken: () => string): SyncApi {
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: {
        ...init?.headers,
        Authorization: `Bearer ${getDeviceToken()}`,
        'Content-Type': 'application/json',
      },
    });
    if (!response.ok) {
      const body: { error?: string; message?: string } = await response.json().catch(() => ({}));
      throw new SyncError(
        response.status,
        body.error,
        body.message ?? `Sync request to ${path} failed with status ${response.status}`,
      );
    }
    return (await response.json()) as T;
  }

  return {
    async pushEvents(groupId, events) {
      const body = await request<{ results: AppendResult[] }>(`/v1/groups/${groupId}/events`, {
        method: 'POST',
        body: JSON.stringify({ events }),
      });
      return body.results;
    },

    async pullEvents(groupId, since) {
      const body = await request<{ events: EventRow[] }>(
        `/v1/groups/${groupId}/events?since=${since}`,
      );
      return body.events;
    },

    async fetchSnapshot(groupId) {
      return request<Snapshot>(`/v1/groups/${groupId}/snapshot`);
    },

    async fetchSubscription(groupId) {
      return request<SubscriptionStatusResponse>(`/v1/groups/${groupId}/subscription`);
    },
  };
}
