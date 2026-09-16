import Dexie, { type Table } from 'dexie';
import type { StoredWireEvent, WireEvent } from '@zero/core';

/**
 * A synced event, already accepted by the server. `seq` is the order of
 * truth (section 9.1 of the product doc) — everything in this table is
 * replayed through `@zero/core` to derive projections and balances, never
 * trusted as-is. Same shape the API hands back from a pull, hence the
 * direct reuse of `StoredWireEvent` rather than redeclaring it.
 *
 * A union type can't be named via `interface ... extends`, only via a type
 * alias intersection — that's why this (and `OutboxRow` below) are `type`.
 */
export type EventRow = StoredWireEvent;

/**
 * An event created on this device but not yet confirmed by the server.
 * "Écriture locale immédiate, envoi différé" (Lot 3): the UI reads from
 * this queue as if it had already synced, before it necessarily has.
 */
export type OutboxRow = WireEvent & {
  readonly groupId: string;
};

/**
 * Disposable cache of `computeProjections` over the local `events` table,
 * so the app can render instantly on cold start instead of replaying
 * everything before the first paint. Never a source of truth — if it's
 * wrong or missing, recomputing it from `events` is always correct.
 */
export interface ProjectionsCacheRow {
  readonly groupId: string;
  readonly seq: number;
  readonly json: string;
  /**
   * La forme des projections sérialisées qui a produit ce cache.
   *
   * Le cache est jetable — il se reconstruit par rejeu — mais il n'est pas
   * *inoffensif* : servi après un changement de forme, il ferait afficher des
   * champs absents sans lever la moindre erreur. Un cache d'une version
   * antérieure est donc ignoré, jamais interprété. Absent = antérieur à ce
   * champ, donc périmé.
   */
  readonly schemaVersion?: number;
}

/**
 * Lot 4: unlike projections, subscription status has no event in the
 * journal to replay offline (it's server-owned, section 10.3) — so this
 * cache is the only offline-available copy. Refreshed on every sync cycle;
 * checked before writing a gated action locally so a free group gets an
 * immediate upsell message instead of a local write that's silently
 * rejected later when the outbox pushes (same reasoning as `period-lock.ts`).
 */
export interface SubscriptionCacheRow {
  readonly groupId: string;
  readonly status: string;
  readonly currentPeriodEnd: string | null;
}

/**
 * La clé de chiffrement de cet appareil. Stockée telle quelle : IndexedDB sait
 * ranger une `CryptoKey` non exportable, et c'est précisément ce qui fait
 * qu'elle ne peut pas être relue en JavaScript.
 */
export interface VaultKeyRow {
  readonly id: string;
  readonly key: CryptoKey;
}

/** Une donnée sensible gardée sur cet appareil seulement, jamais en clair. */
export interface LocalSecretRow {
  readonly id: string;
  readonly iv: Uint8Array<ArrayBuffer>;
  readonly data: ArrayBuffer;
}

/**
 * Les taux de référence déjà rapatriés (V2, lot B2).
 *
 * Gardés localement pour une raison précise : les taux d'un jour passé ne
 * changent plus jamais. Une fois lus, ils permettent de saisir hors ligne une
 * dépense en devise étrangère datée d'hier, sans rien demander à personne.
 */
export interface RateCacheRow {
  /** La date demandée, `YYYY-MM-DD` — pas forcément celle de la publication. */
  readonly date: string;
  readonly base: string;
  /** Le jour réellement publié : un samedi renvoie le vendredi. */
  readonly asOf: string;
  readonly rates: Record<string, number>;
  readonly fetchedAt: number;
}

/**
 * Le code de verrouillage d'un groupe sur **cet appareil** (V2, lot B5).
 *
 * On ne range jamais le code lui-même, seulement une empreinte PBKDF2 et son
 * sel. Vérifier se fait donc hors ligne, sans rien demander au serveur — c'est
 * la condition pour qu'un verrou d'écran fonctionne dans le métro.
 *
 * Portée exacte, à ne pas surestimer : il protège contre quelqu'un qui prend le
 * téléphone déverrouillé et ouvre l'application. Il ne protège pas contre
 * quelqu'un qui a déjà le jeton d'appareil, ni contre du code s'exécutant dans
 * l'origine. C'est un verrou d'écran, pas un chiffrement des données.
 */
export interface GroupLockRow {
  readonly groupId: string;
  readonly salt: Uint8Array<ArrayBuffer>;
  readonly hash: Uint8Array<ArrayBuffer>;
  readonly iterations: number;
}

export class ZeroDatabase extends Dexie {
  events!: Table<EventRow, string>;
  outbox!: Table<OutboxRow, string>;
  projectionsCache!: Table<ProjectionsCacheRow, string>;
  subscriptionCache!: Table<SubscriptionCacheRow, string>;
  vaultKeys!: Table<VaultKeyRow, string>;
  localSecrets!: Table<LocalSecretRow, string>;
  rateCache!: Table<RateCacheRow, string>;
  groupLocks!: Table<GroupLockRow, string>;

  constructor(name = 'zero') {
    super(name);
    this.version(1).stores({
      events: 'id, groupId, [groupId+seq]',
      outbox: 'id, groupId, clientTs',
      projectionsCache: 'groupId',
    });
    this.version(2).stores({
      subscriptionCache: 'groupId',
    });
    this.version(3).stores({
      vaultKeys: 'id',
      localSecrets: 'id',
    });
    this.version(4).stores({
      rateCache: 'date',
    });
    this.version(5).stores({
      groupLocks: 'groupId',
    });
  }
}

export const db = new ZeroDatabase();

/**
 * Wipes every local trace of a group after it's been deleted on the server
 * (see `api-client.ts`'s `deleteGroup`) — this device has no more use for
 * its events, outbox entries, or cached projections/subscription status
 * once the group itself no longer exists there.
 */
export async function clearLocalGroupData(groupId: string): Promise<void> {
  await db.events.where('groupId').equals(groupId).delete();
  await db.outbox.where('groupId').equals(groupId).delete();
  await db.projectionsCache.delete(groupId);
  await db.subscriptionCache.delete(groupId);
  // Les secrets locaux de ce groupe partent avec lui : un IBAN qui survivrait à
  // son groupe serait exactement la donnée orpheline qu'on ne veut pas garder.
  await db.localSecrets.where('id').startsWith(`${groupId}:`).delete();
  // Le verrou d'un groupe disparu ne protège plus rien.
  await db.groupLocks.delete(groupId);
}
