import type { Storage, StoredFile } from './storage.js';

export class InMemoryStorage implements Storage {
  private readonly files = new Map<string, StoredFile>();

  async put(key: string, file: StoredFile): Promise<void> {
    this.files.set(key, file);
  }

  async get(key: string): Promise<StoredFile | null> {
    return this.files.get(key) ?? null;
  }

  async delete(key: string): Promise<void> {
    this.files.delete(key);
  }
}
