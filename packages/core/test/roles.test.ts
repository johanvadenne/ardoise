import { describe, expect, it } from 'vitest';
import {
  adminsOf,
  assertAdminRemains,
  can,
  computeProjections,
  DEFAULT_ROLE,
  memberCan,
  money,
  RoleError,
  roleLabel,
  roleOf,
  wouldLeaveNoAdmin,
  type DomainEvent,
  type MemberProjection,
} from '../src/index.js';

function member(overrides: Partial<MemberProjection> = {}): MemberProjection {
  return {
    memberId: 'm1',
    name: 'Alice',
    removed: false,
    notificationLevel: 'all',
    weights: [],
    periods: [{ from: null, to: null }],
    joinedOn: null,
    leftOn: null,
    ...overrides,
  };
}

describe('rôle par défaut', () => {
  /**
   * La décision la plus lourde du lot, et celle qu'il ne faut jamais
   * « corriger » : l'absence de rôle vaut **administrateur**.
   *
   * Avant ce lot, chaque membre pouvait déjà tout faire, et aucun groupe
   * existant n'a d'événement de rôle. Si l'absence valait « contributeur », tous
   * ces groupes se réveilleraient sans aucun administrateur — donc incapables
   * de clôturer un mois ou de se donner des rôles, sans que personne n'ait rien
   * demandé et sans aucun recours.
   */
  it('treats a member with no role at all as an admin', () => {
    expect(DEFAULT_ROLE).toBe('admin');
    expect(roleOf(member())).toBe('admin');
    expect(memberCan(member(), 'manage_roles')).toBe(true);
  });

  it('never writes a default role into the projection', () => {
    const { members } = computeProjections([
      { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'm1', name: 'Alice' } },
    ]);
    // Absent, et non « admin » écrit en dur : sans quoi « jamais réglé » et
    // « explicitement administrateur » deviendraient indiscernables.
    expect(members.get('m1')?.role).toBeUndefined();
    expect(roleOf(members.get('m1')!)).toBe('admin');
  });

  it('gives nothing at all to someone who is not in the group', () => {
    expect(memberCan(undefined, 'contribute')).toBe(false);
    expect(memberCan(undefined, 'manage_roles')).toBe(false);
  });
});

describe('permissions', () => {
  it('lets an admin do everything', () => {
    for (const permission of [
      'contribute',
      'close_period',
      'manage_members',
      'manage_group',
      'manage_roles',
    ] as const) {
      expect(can('admin', permission)).toBe(true);
    }
  });

  it('lets a contributor enter expenses and nothing else', () => {
    expect(can('contributor', 'contribute')).toBe(true);
    expect(can('contributor', 'close_period')).toBe(false);
    expect(can('contributor', 'manage_members')).toBe(false);
    expect(can('contributor', 'manage_group')).toBe(false);
    expect(can('contributor', 'manage_roles')).toBe(false);
  });

  it('lets a reader write nothing at all', () => {
    expect(can('reader', 'contribute')).toBe(false);
    expect(can('reader', 'close_period')).toBe(false);
    expect(can('reader', 'manage_roles')).toBe(false);
  });

  it('names each role in French for the interface', () => {
    expect(roleLabel('admin')).toBe('Administrateur');
    expect(roleLabel('contributor')).toBe('Contributeur');
    expect(roleLabel('reader')).toBe('Lecture seule');
  });
});

describe('au moins un administrateur, à tout moment', () => {
  const alice = member({ memberId: 'alice', role: 'admin' });
  const bob = member({ memberId: 'bob', role: 'contributor' });

  it('counts only active admins', () => {
    const gone = member({ memberId: 'chloe', role: 'admin', removed: true });
    expect(adminsOf([alice, bob, gone]).map((m) => m.memberId)).toEqual(['alice']);
  });

  /**
   * Sans cette règle, se rétrograder par curiosité enfermerait tout le groupe
   * dehors : il n'y a ni compte, ni support, ni personne à qui écrire pour
   * redevenir administrateur.
   */
  it('refuses to demote the last admin', () => {
    expect(() => assertAdminRemains([alice, bob], { memberId: 'alice', role: 'reader' })).toThrow(
      RoleError,
    );
    expect(wouldLeaveNoAdmin([alice, bob], { memberId: 'alice', role: 'contributor' })).toBe(true);
  });

  it('refuses to remove the last admin', () => {
    expect(() => assertAdminRemains([alice, bob], { memberId: 'alice', removed: true })).toThrow(
      RoleError,
    );
  });

  it('allows demoting an admin while another one remains', () => {
    const chloe = member({ memberId: 'chloe', role: 'admin' });
    expect(() =>
      assertAdminRemains([alice, chloe, bob], { memberId: 'alice', role: 'reader' }),
    ).not.toThrow();
  });

  /** L'ordre imposé : nommer son successeur d'abord, se retirer ensuite. */
  it('allows the hand-over once the successor is named', () => {
    const promoted = [alice, { ...bob, role: 'admin' as const }];
    expect(() => assertAdminRemains(promoted, { memberId: 'alice', role: 'reader' })).not.toThrow();
  });

  it('says so in French, and says what to do instead', () => {
    try {
      assertAdminRemains([alice, bob], { memberId: 'alice', role: 'reader' });
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain('au moins un administrateur');
      expect((err as Error).message).toContain('Nommez');
    }
  });

  /**
   * Un groupe entier sans aucun rôle réglé n'a rien à craindre : tout le monde
   * y est administrateur par défaut, donc retirer quelqu'un ne peut pas vider
   * la liste. C'est la conséquence directe du choix de `DEFAULT_ROLE`.
   */
  it('cannot lock out a group that never set any role', () => {
    const plain = [member({ memberId: 'a' }), member({ memberId: 'b' })];
    expect(() => assertAdminRemains(plain, { memberId: 'a', removed: true })).not.toThrow();
  });
});

describe('les rôles dans le journal', () => {
  const journal: DomainEvent[] = [
    { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'alice', name: 'Alice' } },
    { type: 'member.added', seq: 2, payload: { v: 1, memberId: 'bob', name: 'Bob' } },
    { type: 'member.role_set', seq: 3, payload: { v: 1, memberId: 'bob', role: 'reader' } },
  ];

  it('records the role, and the latest one wins', () => {
    expect(computeProjections(journal).members.get('bob')?.role).toBe('reader');

    const promoted = computeProjections([
      ...journal,
      { type: 'member.role_set', seq: 4, payload: { v: 1, memberId: 'bob', role: 'contributor' } },
    ]);
    expect(promoted.members.get('bob')?.role).toBe('contributor');
  });

  it('ignores a role set for someone who is not in the group', () => {
    const stray = computeProjections([
      ...journal,
      { type: 'member.role_set', seq: 4, payload: { v: 1, memberId: 'ghost', role: 'admin' } },
    ]);
    expect(stray.members.has('ghost')).toBe(false);
  });

  /**
   * Une projection constate, elle ne refuse pas. La garantie « au moins un
   * administrateur » est appliquée à la saisie et à la frontière de l'API —
   * pas ici, sinon un journal déjà écrit deviendrait irrejouable, et un journal
   * qu'on ne peut plus rejouer est un journal perdu.
   */
  it('replays a journal that would leave no admin, without throwing', () => {
    const everyoneDemoted = computeProjections([
      ...journal,
      { type: 'member.role_set', seq: 4, payload: { v: 1, memberId: 'alice', role: 'reader' } },
    ]);
    expect(everyoneDemoted.members.get('alice')?.role).toBe('reader');
    expect(adminsOf(everyoneDemoted.members.values())).toEqual([]);
  });

  it('keeps the role through a departure and a return', () => {
    const rejoined = computeProjections([
      ...journal,
      { type: 'member.left', seq: 4, payload: { v: 1, memberId: 'bob', effectiveDate: '2026-06-30' } },
      { type: 'member.rejoined', seq: 5, payload: { v: 1, memberId: 'bob', effectiveDate: '2026-09-01' } },
    ]);
    expect(rejoined.members.get('bob')?.role).toBe('reader');
  });
});

describe('révocation d’un appareil', () => {
  const journal: DomainEvent[] = [
    { type: 'member.added', seq: 1, payload: { v: 1, memberId: 'alice', name: 'Alice' } },
    { type: 'device.linked', seq: 2, payload: { v: 1, deviceId: 'd1', memberId: 'alice' } },
    { type: 'device.linked', seq: 3, payload: { v: 1, deviceId: 'd2', memberId: 'alice' } },
  ];

  it('drops the device from the list', () => {
    const revoked = computeProjections([
      ...journal,
      { type: 'device.revoked', seq: 4, payload: { v: 1, deviceId: 'd1' } },
    ]);
    expect([...revoked.devices.keys()]).toEqual(['d2']);
  });

  /** On retire l'avenir, pas le passé : ce que l'appareil a écrit reste. */
  it('leaves everything that device already wrote in place', () => {
    const revoked = computeProjections([
      ...journal,
      {
        type: 'expense.created',
        seq: 4,
        payload: {
          v: 2,
          expenseId: 'x1',
          label: 'Courses',
          date: '2026-09-01',
          payers: new Map([['alice', money(1000)]]),
          amount: money(1000),
          shares: new Map([['alice', money(1000)]]),
        },
      },
      { type: 'device.revoked', seq: 5, payload: { v: 1, deviceId: 'd1' } },
    ]);
    expect(revoked.expenses.get('x1')?.amount).toBe(1000);
    expect(revoked.members.get('alice')?.removed).toBe(false);
  });

  it('shrugs at a revocation for a device it never knew', () => {
    const revoked = computeProjections([
      ...journal,
      { type: 'device.revoked', seq: 4, payload: { v: 1, deviceId: 'unknown' } },
    ]);
    expect([...revoked.devices.keys()].sort()).toEqual(['d1', 'd2']);
  });
});
