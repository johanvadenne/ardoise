import type { DeviceRevocationStore } from './device-revocation-store.js';

export class InMemoryDeviceRevocationStore implements DeviceRevocationStore {
  private readonly byDevice = new Map<string, string>();

  async isRevoked(deviceId: string): Promise<boolean> {
    return this.byDevice.has(deviceId);
  }

  async revoke(groupId: string, deviceId: string): Promise<void> {
    this.byDevice.set(deviceId, groupId);
  }

  async listForGroup(groupId: string): Promise<string[]> {
    return [...this.byDevice].filter(([, id]) => id === groupId).map(([deviceId]) => deviceId);
  }

  async removeAllForGroup(groupId: string): Promise<void> {
    for (const [deviceId, id] of this.byDevice) {
      if (id === groupId) this.byDevice.delete(deviceId);
    }
  }
}
