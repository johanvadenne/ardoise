import type { FcmTokenRecord, FcmTokenStore } from './fcm-token-store.js';

/**
 * La clé est **(jeton, groupe)**, comme pour les abonnements Web Push : le
 * même appareil a le même jeton pour tous ses groupes, et n'en indexer que le
 * jeton reviendrait à n'être abonné qu'au dernier groupe ouvert.
 */
function key(token: string, groupId: string): string {
  return `${groupId} ${token}`;
}

export class InMemoryFcmTokenStore implements FcmTokenStore {
  private readonly byKey = new Map<string, FcmTokenRecord>();

  async listForGroup(groupId: string): Promise<FcmTokenRecord[]> {
    return [...this.byKey.values()].filter((record) => record.groupId === groupId);
  }

  async upsert(record: FcmTokenRecord): Promise<void> {
    this.byKey.set(key(record.token, record.groupId), record);
  }

  /** Un jeton mort l'est pour tous les groupes : on le retire partout. */
  async remove(token: string): Promise<void> {
    for (const [mapKey, record] of this.byKey) {
      if (record.token === token) this.byKey.delete(mapKey);
    }
  }

  async removeForGroup(groupId: string): Promise<void> {
    for (const [mapKey, record] of this.byKey) {
      if (record.groupId === groupId) this.byKey.delete(mapKey);
    }
  }
}
