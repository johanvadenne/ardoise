// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { startAutoSync } from '../src/lib/auto-sync.js';

describe('startAutoSync', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  it('syncs once immediately when started', async () => {
    const sync = vi.fn(async () => {});
    const stop = startAutoSync(sync);
    await Promise.resolve();
    expect(sync).toHaveBeenCalledTimes(1);
    stop();
  });

  it('resyncs when the browser comes back online', async () => {
    const sync = vi.fn(async () => {});
    const stop = startAutoSync(sync);
    await Promise.resolve();
    sync.mockClear();

    window.dispatchEvent(new Event('online'));
    await Promise.resolve();

    expect(sync).toHaveBeenCalledTimes(1);
    stop();
  });

  it('resyncs when the tab becomes visible again', async () => {
    const sync = vi.fn(async () => {});
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    const stop = startAutoSync(sync);
    await Promise.resolve();
    sync.mockClear();

    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();

    expect(sync).toHaveBeenCalledTimes(1);
    stop();
  });

  it('does not resync on a visibilitychange into hidden', async () => {
    const sync = vi.fn(async () => {});
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    const stop = startAutoSync(sync);
    await Promise.resolve();
    sync.mockClear();

    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();

    expect(sync).not.toHaveBeenCalled();
    stop();
  });

  it('stops listening once stopped', async () => {
    const sync = vi.fn(async () => {});
    const stop = startAutoSync(sync);
    await Promise.resolve();
    sync.mockClear();

    stop();
    window.dispatchEvent(new Event('online'));
    await Promise.resolve();

    expect(sync).not.toHaveBeenCalled();
  });

  it('swallows a sync failure instead of throwing into the event listener', async () => {
    const sync = vi.fn(async () => {
      throw new Error('offline');
    });
    expect(() => startAutoSync(sync)).not.toThrow();
    await Promise.resolve();
  });
});
