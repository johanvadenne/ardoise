/**
 * Per-viewer device credentials, one device token per group this device
 * has joined (by creating it or by redeeming an invite). Deliberately
 * localStorage, not Dexie: this is device identity, not synced group data.
 */
export interface GroupSession {
  readonly groupId: string;
  readonly groupName: string;
  readonly memberId: string;
  readonly memberName: string;
  readonly deviceToken: string;
  /**
   * L'identifiant de cet appareil (V2, lot B5).
   *
   * Optionnel, et il le restera : les sessions enregistrées avant ce lot n'en
   * ont pas. Sert uniquement à reconnaître « cet appareil » dans la liste, pour
   * ne pas proposer de se révoquer soi-même — ce qui déconnecterait
   * immédiatement la personne qui vient de cliquer.
   */
  readonly deviceId?: string;
  /**
   * Marque le groupe de démonstration créé au premier lancement (voir
   * `demo-group.ts`). Optionnel comme `deviceId` : sert uniquement à
   * l'afficher différemment dans la liste des groupes, jamais à changer son
   * fonctionnement — c'est un vrai groupe par ailleurs.
   */
  readonly isDemo?: boolean;
}

const STORAGE_KEY = 'zero:sessions';

function readAll(): Record<string, GroupSession> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, GroupSession>) : {};
  } catch {
    return {};
  }
}

function writeAll(sessions: Record<string, GroupSession>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
  } catch {
    // Private browsing / storage disabled: sessions just won't persist across reloads.
  }
}

export function listSessions(): GroupSession[] {
  return Object.values(readAll());
}

export function getSession(groupId: string): GroupSession | null {
  return readAll()[groupId] ?? null;
}

export function saveSession(session: GroupSession): void {
  const sessions = readAll();
  sessions[session.groupId] = session;
  writeAll(sessions);
}

export function forgetSession(groupId: string): void {
  const sessions = readAll();
  delete sessions[groupId];
  writeAll(sessions);
}
