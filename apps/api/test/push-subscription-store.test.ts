import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryPushSubscriptionStore } from '../src/push-subscription-store.memory.js';

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc';
const OTHER_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/xyz';
const GROUP_A = 'group-a';
const GROUP_B = 'group-b';

function record(over: Partial<{ endpoint: string; groupId: string; memberId: string }> = {}) {
  return {
    endpoint: ENDPOINT,
    groupId: GROUP_A,
    memberId: 'me',
    p256dh: 'k',
    auth: 'a',
    createdAt: new Date().toISOString(),
    ...over,
  };
}

describe('un appareil peut suivre plusieurs groupes', () => {
  let store: InMemoryPushSubscriptionStore;

  beforeEach(() => {
    store = new InMemoryPushSubscriptionStore();
  });

  it('garde une ligne par groupe pour le même endpoint', async () => {
    // Le même navigateur a le même endpoint partout : indexer sur l'endpoint
    // seul faisait que l'ouverture d'un second groupe effaçait le premier.
    await store.upsert(record({ groupId: GROUP_A }));
    await store.upsert(record({ groupId: GROUP_B }));

    expect(await store.listForGroup(GROUP_A)).toHaveLength(1);
    expect(await store.listForGroup(GROUP_B)).toHaveLength(1);
  });

  it('remplace la ligne quand le même appareil se réabonne au même groupe', async () => {
    await store.upsert(record({ groupId: GROUP_A, memberId: 'me' }));
    await store.upsert(record({ groupId: GROUP_A, memberId: 'moi' }));

    const rows = await store.listForGroup(GROUP_A);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.memberId).toBe('moi');
  });

  it('un endpoint mort disparaît de tous les groupes à la fois', async () => {
    await store.upsert(record({ groupId: GROUP_A }));
    await store.upsert(record({ groupId: GROUP_B }));
    await store.upsert(record({ groupId: GROUP_A, endpoint: OTHER_ENDPOINT }));

    await store.remove(ENDPOINT);

    expect(await store.listForGroup(GROUP_B)).toHaveLength(0);
    // L'autre appareil du même groupe n'est pas touché.
    expect(await store.listForGroup(GROUP_A)).toHaveLength(1);
  });

  it('la suppression d’un groupe ne touche pas les autres', async () => {
    await store.upsert(record({ groupId: GROUP_A }));
    await store.upsert(record({ groupId: GROUP_B }));

    await store.removeForGroup(GROUP_A);

    expect(await store.listForGroup(GROUP_A)).toHaveLength(0);
    expect(await store.listForGroup(GROUP_B)).toHaveLength(1);
  });
});
