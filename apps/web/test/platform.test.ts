import { afterEach, describe, expect, it } from 'vitest';
import { canOfferSubscription, currentPlatform, isNativeApp } from '../src/lib/platform.js';

function pretendNative(platform: 'ios' | 'android') {
  (globalThis as Record<string, unknown>)['Capacitor'] = {
    isNativePlatform: () => true,
    getPlatform: () => platform,
  };
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>)['Capacitor'];
});

describe('platform', () => {
  it('reports the web platform when no native shell is present', () => {
    expect(isNativeApp()).toBe(false);
    expect(currentPlatform()).toBe('web');
  });

  it('recognises the iOS and Android shells', () => {
    pretendNative('ios');
    expect(isNativeApp()).toBe(true);
    expect(currentPlatform()).toBe('ios');

    pretendNative('android');
    expect(currentPlatform()).toBe('android');
  });

  /**
   * La règle qui protège la marge (V2 § 2) : la souscription reste
   * exclusivement sur le web. Ce test est le garde-fou — si quelqu'un remet un
   * prix dans la coque mobile un jour, il casse ici avant d'être refusé par une
   * revue de l'App Store deux semaines plus tard.
   */
  it('never offers a subscription from inside a native shell', () => {
    expect(canOfferSubscription()).toBe(true);

    pretendNative('ios');
    expect(canOfferSubscription()).toBe(false);

    pretendNative('android');
    expect(canOfferSubscription()).toBe(false);
  });

  it('treats a half-initialised Capacitor global as web', () => {
    (globalThis as Record<string, unknown>)['Capacitor'] = {};
    expect(isNativeApp()).toBe(false);
    expect(currentPlatform()).toBe('web');
    expect(canOfferSubscription()).toBe(true);
  });
});
