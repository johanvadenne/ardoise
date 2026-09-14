import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FilesystemStorage } from '../src/storage.filesystem.js';
import { InMemoryStorage } from '../src/storage.memory.js';
import type { Storage } from '../src/storage.js';

function sharedStorageTests(name: string, createStorage: () => Storage) {
  describe(name, () => {
    let storage: Storage;

    beforeEach(() => {
      storage = createStorage();
    });

    it('returns null for a key that was never written', async () => {
      expect(await storage.get('missing/key.webp')).toBeNull();
    });

    it('round-trips bytes written with put', async () => {
      const data = new Uint8Array([1, 2, 3, 4]);
      await storage.put('g1/a1.webp', { data, contentType: 'image/webp' });

      const stored = await storage.get('g1/a1.webp');
      expect(stored?.data).toEqual(data);
    });

    it('overwrites a key on a second put', async () => {
      await storage.put('g1/a1.webp', { data: new Uint8Array([1]), contentType: 'image/webp' });
      await storage.put('g1/a1.webp', { data: new Uint8Array([2, 2]), contentType: 'image/webp' });

      const stored = await storage.get('g1/a1.webp');
      expect(stored?.data).toEqual(new Uint8Array([2, 2]));
    });

    it('deletes a key, after which get returns null', async () => {
      await storage.put('g1/a1.webp', { data: new Uint8Array([1]), contentType: 'image/webp' });
      await storage.delete('g1/a1.webp');
      expect(await storage.get('g1/a1.webp')).toBeNull();
    });

    it('does not throw when deleting a key that never existed', async () => {
      await expect(storage.delete('never/existed.webp')).resolves.toBeUndefined();
    });

    it('keeps keys in different "directories" independent', async () => {
      await storage.put('g1/a1.webp', { data: new Uint8Array([1]), contentType: 'image/webp' });
      await storage.put('g2/a1.webp', { data: new Uint8Array([2]), contentType: 'image/webp' });

      expect((await storage.get('g1/a1.webp'))?.data).toEqual(new Uint8Array([1]));
      expect((await storage.get('g2/a1.webp'))?.data).toEqual(new Uint8Array([2]));
    });
  });
}

sharedStorageTests('InMemoryStorage', () => new InMemoryStorage());

describe('FilesystemStorage', () => {
  let dir: string;
  let storage: FilesystemStorage;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'zero-storage-test-'));
    storage = new FilesystemStorage(dir);
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('returns null for a missing key', async () => {
    expect(await storage.get('missing.webp')).toBeNull();
  });

  it('writes and reads back bytes, creating nested directories as needed', async () => {
    const data = new Uint8Array([10, 20, 30]);
    await storage.put('g1/a1.webp', { data, contentType: 'image/webp' });

    const stored = await storage.get('g1/a1.webp');
    expect(stored?.data).toEqual(data);
  });

  it('infers content type from the file extension', async () => {
    await storage.put('g1/a1.webp', { data: new Uint8Array([1]), contentType: 'ignored' });
    await storage.put('g1/a2.jpg', { data: new Uint8Array([1]), contentType: 'ignored' });

    expect((await storage.get('g1/a1.webp'))?.contentType).toBe('image/webp');
    expect((await storage.get('g1/a2.jpg'))?.contentType).toBe('image/jpeg');
  });

  it('deletes a file from disk', async () => {
    await storage.put('g1/a1.webp', { data: new Uint8Array([1]), contentType: 'image/webp' });
    await storage.delete('g1/a1.webp');
    expect(await storage.get('g1/a1.webp')).toBeNull();
  });

  it('rejects a key that tries to escape the storage root', async () => {
    await expect(
      storage.put('../outside.webp', { data: new Uint8Array([1]), contentType: 'image/webp' }),
    ).rejects.toThrow('Invalid storage key');
  });
});
