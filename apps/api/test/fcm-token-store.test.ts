import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryFcmTokenStore } from '../src/fcm-token-store.memory.js';

const TOKEN = 'fcm-token-abc';
const OTHER_TOKEN = 'fcm-token-xyz';
const GROUP_A = 'group-a';
const GROUP_B = 'group-b';

function record(over: Partial<{ token: string; groupId: string; memberId: string }> = {}) {
  return {
    token: TOKEN,
    groupId: GROUP_A,
    memberId: 'me',
    createdAt: new Date().toISOString(),
    ...over,
  };
}

describe('un appareil Android peut suivre plusieurs groupes', () => {
  let store: InMemoryFcmTokenStore;

  beforeEach(() => {
    store = new InMemoryFcmTokenStore();
  });

  it('garde une ligne par groupe pour le même jeton', async () => {
    // Le même appareil a le même jeton FCM partout : indexer sur le jeton
    // seul faisait que l'ouverture d'un second groupe effaçait le premier
    // (défaut déjà vu et corrigé côté Web Push).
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

  it('un jeton mort disparaît de tous les groupes à la fois', async () => {
    await store.upsert(record({ groupId: GROUP_A }));
    await store.upsert(record({ groupId: GROUP_B }));
    await store.upsert(record({ groupId: GROUP_A, token: OTHER_TOKEN }));

    await store.remove(TOKEN);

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
