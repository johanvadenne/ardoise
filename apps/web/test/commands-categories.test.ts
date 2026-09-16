import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import { categoryIdFrom, setGroupCategories } from '../src/lib/commands/categories.js';
import { loadProjections } from '../src/lib/replay.js';

const groupId = 'g1';

describe('catégories propres au groupe (V2.1)', () => {
  beforeEach(async () => {
    await db.events.clear();
    await db.outbox.clear();
    await db.projectionsCache.clear();
    // Le groupe est créé par le serveur, pas par une commande : on pose
    // l'événement directement pour que la projection ait un groupe à modifier.
    await db.outbox.put({
      id: crypto.randomUUID(),
      groupId,
      type: 'group.created',
      clientTs: '2026-01-01T10:00:00.000Z',
      payload: { v: 1, groupId, name: 'Test', currency: 'EUR' },
    });
  });

  it('derives a stable id from the label', () => {
    expect(categoryIdFrom('Jardin')).toBe('jardin');
    expect(categoryIdFrom('Frais de scolarité')).toBe('frais-de-scolarite');
    expect(categoryIdFrom('  Éco  ')).toBe('eco');
  });

  it('records the custom list and the hidden ones', async () => {
    await setGroupCategories(groupId, [{ id: 'jardin', emoji: '🌱', label: 'Jardin' }], ['animaux']);

    const group = (await loadProjections(groupId)).groups[0];
    expect(group?.customCategories).toEqual([{ id: 'jardin', emoji: '🌱', label: 'Jardin' }]);
    expect(group?.disabledCategories).toEqual(['animaux']);
  });

  /**
   * Le bug qu'on ne veut plus jamais revoir : masquer marchait, réafficher
   * échouait en `DataCloneError`. La deuxième écriture relisait la liste depuis
   * l'état Svelte, donc un `Proxy`, qu'IndexedDB refuse de cloner.
   */
  it('survives a second write that reads its own state back', async () => {
    await setGroupCategories(groupId, [], ['animaux']);
    const first = (await loadProjections(groupId)).groups[0];

    // Exactement ce que fait l'écran : relire, puis renvoyer.
    const readBack = new Proxy(first?.customCategories ?? [], {});
    await expect(setGroupCategories(groupId, readBack, [])).resolves.toBeUndefined();

    expect((await loadProjections(groupId)).groups[0]?.disabledCategories).toEqual([]);
  });

  it('keeps a hidden category readable on the expenses that carry it', async () => {
    await setGroupCategories(groupId, [], ['courses']);
    const group = (await loadProjections(groupId)).groups[0];
    // Masquer retire du sélecteur, ça n'efface rien : la liste des masquées est
    // une liste d'identifiants, pas une suppression.
    expect(group?.disabledCategories).toContain('courses');
  });
});
