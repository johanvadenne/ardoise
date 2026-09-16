// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db.js';
import {
  clearLockCode,
  hasLockCode,
  isUnlocked,
  lockNow,
  markUnlocked,
  MIN_LOCK_CODE_LENGTH,
  needsUnlock,
  setLockCode,
  verifyLockCode,
} from '../src/lib/group-lock.js';

const groupId = 'g1';

describe('verrouillage d’un groupe par code (V2, lot B5)', () => {
  beforeEach(async () => {
    await db.groupLocks.clear();
    sessionStorage.clear();
  });

  it('asks for nothing until a code is set', async () => {
    expect(await hasLockCode(groupId)).toBe(false);
    expect(await needsUnlock(groupId)).toBe(false);
  });

  it('accepts the right code and rejects the wrong one', async () => {
    await setLockCode(groupId, '4821');
    expect(await verifyLockCode(groupId, '4821')).toBe(true);
    expect(await verifyLockCode(groupId, '4822')).toBe(false);
    expect(await verifyLockCode(groupId, '')).toBe(false);
  });

  /**
   * Ce qui est rangé est une empreinte, pas le code. Retrouver la ligne dans
   * IndexedDB ne doit pas suffire à lire le code — c'est tout ce qu'un dérivé
   * salé peut offrir, et c'est déjà beaucoup mieux que le code en clair.
   */
  it('never stores the code itself', async () => {
    await setLockCode(groupId, '4821');
    const row = await db.groupLocks.get(groupId);

    expect(row).toBeDefined();
    expect(JSON.stringify(row)).not.toContain('4821');
    expect(row?.salt.length).toBe(16);
    expect(row?.hash.length).toBe(32);
  });

  it('gives every group its own salt, so the same code hashes differently', async () => {
    await setLockCode('g1', '4821');
    await setLockCode('g2', '4821');

    const a = await db.groupLocks.get('g1');
    const b = await db.groupLocks.get('g2');
    expect(a?.hash).not.toEqual(b?.hash);
  });

  it('refuses a code that is too short to mean anything', async () => {
    await expect(setLockCode(groupId, '12')).rejects.toThrow();
    expect(await hasLockCode(groupId)).toBe(false);
    expect(MIN_LOCK_CODE_LENGTH).toBe(4);
  });

  /**
   * Sans cette exigence, le verrou ne servirait à rien : la personne qui vient
   * de trouver le téléphone n'aurait qu'à cliquer « retirer le code ».
   */
  it('demands the current code before removing the lock', async () => {
    await setLockCode(groupId, '4821');

    await expect(clearLockCode(groupId, '0000')).rejects.toThrow('Code incorrect');
    expect(await hasLockCode(groupId)).toBe(true);

    await clearLockCode(groupId, '4821');
    expect(await hasLockCode(groupId)).toBe(false);
  });

  describe('durée du déverrouillage', () => {
    it('does not ask again within the same session', async () => {
      await setLockCode(groupId, '4821');
      markUnlocked(groupId);
      expect(await needsUnlock(groupId)).toBe(false);
    });

    /**
     * Fermer l'application doit reverrouiller. Avec un stockage persistant, le
     * code ne serait demandé qu'une fois dans la vie de l'appareil et ne
     * protégerait plus rien dès le lendemain.
     */
    it('asks again once the session is gone', async () => {
      await setLockCode(groupId, '4821');
      markUnlocked(groupId);
      sessionStorage.clear();
      expect(await needsUnlock(groupId)).toBe(true);
    });

    it('unlocks one group without unlocking the others', async () => {
      await setLockCode('g1', '4821');
      await setLockCode('g2', '9999');
      // Poser un code déverrouille le groupe concerné : on repart d'une session
      // vierge, comme à la réouverture de l'application.
      sessionStorage.clear();
      markUnlocked('g1');

      expect(await needsUnlock('g1')).toBe(false);
      expect(await needsUnlock('g2')).toBe(true);
    });

    it('can be locked again on demand', async () => {
      await setLockCode(groupId, '4821');
      markUnlocked(groupId);
      lockNow(groupId);
      expect(isUnlocked(groupId)).toBe(false);
      expect(await needsUnlock(groupId)).toBe(true);
    });

    /** Poser le code déverrouille : on ne se met pas dehors soi-même. */
    it('leaves the group open to whoever just set the code', async () => {
      await setLockCode(groupId, '4821');
      expect(await needsUnlock(groupId)).toBe(false);
    });
  });
});
