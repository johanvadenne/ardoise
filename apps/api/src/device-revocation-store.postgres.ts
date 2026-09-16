import { eq } from 'drizzle-orm';
import type { Database } from './db/client.js';
import { revokedDevices } from './db/schema.js';
import type { DeviceRevocationStore } from './device-revocation-store.js';

/**
 * Adaptateur Postgres. Comme les autres adaptateurs Postgres de ce dépôt :
 * écrit contre le schéma, jamais exercé contre une vraie base dans cet
 * environnement (ni Docker ni psql disponibles ici).
 */
export class PostgresDeviceRevocationStore implements DeviceRevocationStore {
  constructor(private readonly db: Database) {}

  async isRevoked(deviceId: string): Promise<boolean> {
    const [row] = await this.db
      .select({ deviceId: revokedDevices.deviceId })
      .from(revokedDevices)
      .where(eq(revokedDevices.deviceId, deviceId))
      .limit(1);
    return row !== undefined;
  }

  async revoke(groupId: string, deviceId: string): Promise<void> {
    // Révoquer deux fois n'est pas une erreur : c'est ce qui arrive quand deux
    // administrateurs cliquent en même temps, ou qu'un lot est renvoyé.
    await this.db
      .insert(revokedDevices)
      .values({ deviceId, groupId })
      .onConflictDoNothing({ target: revokedDevices.deviceId });
  }

  async listForGroup(groupId: string): Promise<string[]> {
    const rows = await this.db
      .select({ deviceId: revokedDevices.deviceId })
      .from(revokedDevices)
      .where(eq(revokedDevices.groupId, groupId));
    return rows.map((row) => row.deviceId);
  }

  async removeAllForGroup(groupId: string): Promise<void> {
    await this.db.delete(revokedDevices).where(eq(revokedDevices.groupId, groupId));
  }
}
