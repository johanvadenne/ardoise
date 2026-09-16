import {
  computeProjections,
  projectionsToJSON,
  toDomainEvent,
  type DomainEvent,
  type ForeignAmount,
  type SerializedProjections,
} from '@zero/core';
import { db } from './db.js';

/**
 * Every event known to this device for a group: synced ones (real `seq`,
 * the order of truth) followed by whatever's still sitting in the outbox
 * (not synced yet, so given a synthetic seq that sorts after all of them).
 * "Écriture locale immédiate" (Lot 3): a pending expense must show up in
 * the UI before the network has ever seen it.
 */
async function loadDomainEvents(
  groupId: string,
): Promise<{ events: DomainEvent[]; syncedSeq: number }> {
  const synced = await db.events.where('groupId').equals(groupId).sortBy('seq');
  const pending = await db.outbox.where('groupId').equals(groupId).sortBy('clientTs');

  const syncedSeq = synced.length > 0 ? (synced[synced.length - 1]?.seq ?? 0) : 0;

  const events = [
    ...synced.map(toDomainEvent),
    ...pending.map((event, index) =>
      toDomainEvent({ ...event, seq: syncedSeq + 1 + index, serverTs: event.clientTs }),
    ),
  ];

  return { events, syncedSeq };
}

/**
 * La version de la forme des projections sérialisées.
 *
 * À incrémenter dès que `SerializedProjections` change de structure. Version 2 :
 * les dépenses portent `payers` au lieu de `payerId` (V1.2, lot A). Version 3 :
 * le tableau `contributions` apparaît (V2, lot B4) — un cache de version 2 ne
 * l'a pas, et le lire ferait planter tout écran qui le parcourt. Version 4 :
 * `fundCalls` apparaît à son tour (V2, lot B3), pour la même raison.
 *
 * **Un retour arrière suppose de redescendre ce numéro.**
 */
export const PROJECTIONS_SCHEMA_VERSION = 4;

/**
 * Replays every locally-known event for a group through `@zero/core` and
 * refreshes the projections cache. "Toute lecture est locale" (section 9.2):
 * this never touches the network, and the cache it writes is disposable —
 * safe to skip, safe to recompute from scratch at any time.
 */
export async function replayGroup(groupId: string): Promise<SerializedProjections> {
  const { events, syncedSeq } = await loadDomainEvents(groupId);
  const json = projectionsToJSON(computeProjections(events));

  await db.projectionsCache.put({
    groupId,
    seq: syncedSeq,
    json: JSON.stringify(json),
    schemaVersion: PROJECTIONS_SCHEMA_VERSION,
  });

  return json;
}

/** The last cached render for a group, for an instant cold-start paint. */
export async function loadCachedProjections(
  groupId: string,
): Promise<SerializedProjections | null> {
  const cached = await db.projectionsCache.get(groupId);
  // Un cache d'une forme antérieure est traité comme absent : l'appelant
  // rejouera, ce qui est de toute façon la source de vérité.
  if (!cached || cached.schemaVersion !== PROJECTIONS_SCHEMA_VERSION) return null;
  return JSON.parse(cached.json) as SerializedProjections;
}

/**
 * Ce que tout écran devrait appeler : le cache s'il est utilisable, un rejeu
 * sinon.
 *
 * `loadCachedProjections` seule a causé un vrai bug : sept écrans lisaient le
 * cache sans jamais rejouer, donc affichaient **une page vide** dès que le
 * cache manquait — au premier lancement sur un appareil, et surtout après un
 * changement de `PROJECTIONS_SCHEMA_VERSION`, qui invalide volontairement les
 * caches d'une forme antérieure. La liste des dépenses se vidait alors sans la
 * moindre erreur, ce qui est la pire façon d'échouer.
 *
 * Le rejeu est local et bon marché (aucun réseau), donc ce repli ne coûte rien
 * dans le cas courant : il ne se déclenche que quand il n'y avait rien à
 * afficher de toute façon.
 */
export async function loadProjections(groupId: string): Promise<SerializedProjections> {
  return (await loadCachedProjections(groupId)) ?? (await replayGroup(groupId));
}

/** Balances aren't cached — like the server, they're always recomputed fresh. */
export async function loadDomainEventsForBalances(groupId: string): Promise<DomainEvent[]> {
  return (await loadDomainEvents(groupId)).events;
}

export interface ExpenseHistoryEntry {
  readonly type: 'expense.created' | 'expense.updated' | 'expense.deleted';
  readonly clientTs: string;
  readonly label?: string;
  readonly date?: string;
  readonly amount?: number;
  readonly payers?: Record<string, number>;
  readonly category?: string;
  /** Ce qui a été payé avant conversion, pour une dépense en devise étrangère. */
  readonly original?: ForeignAmount;
}

/**
 * Every `expense.created`/`expense.updated`/`expense.deleted` event that
 * ever touched this expense, oldest first — the modification history the
 * product doc requires (section 6.5), free by construction since the
 * journal never rewrites, only appends.
 */
export async function loadExpenseHistory(
  groupId: string,
  expenseId: string,
): Promise<ExpenseHistoryEntry[]> {
  const synced = await db.events.where('groupId').equals(groupId).sortBy('seq');
  const pending = await db.outbox.where('groupId').equals(groupId).sortBy('clientTs');

  const history: ExpenseHistoryEntry[] = [];
  for (const event of [...synced, ...pending]) {
    switch (event.type) {
      case 'expense.created':
      case 'expense.updated':
        if (event.payload.expenseId !== expenseId) continue;
        history.push({
          type: event.type,
          clientTs: event.clientTs,
          label: event.payload.label,
          date: event.payload.date,
          amount: event.payload.amount,
          // L'historique affiche qui a avancé : une v1 a un payeur unique,
          // les v2 et v3 en ont potentiellement plusieurs.
          payers:
            event.payload.v === 1
              ? { [event.payload.payerId]: event.payload.amount }
              : event.payload.payers,
          category: event.payload.category,
          // Ce qui a été payé avant conversion (V2, lot B2), pour que
          // l'historique montre le ticket tel qu'il était.
          ...(event.payload.v === 3 ? { original: event.payload.original } : {}),
        });
        break;
      case 'expense.deleted':
        if (event.payload.expenseId !== expenseId) continue;
        history.push({ type: event.type, clientTs: event.clientTs });
        break;
      default:
        break;
    }
  }
  return history;
}
