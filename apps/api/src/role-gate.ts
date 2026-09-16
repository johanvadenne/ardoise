import {
  assertAdminRemains,
  memberCan,
  permissionDenialReason,
  permissionForEventType,
  RoleError,
  type MemberProjection,
  type Permission,
} from '@zero/core';
import type { IncomingEvent } from './wire.js';

/**
 * Le contrôle des rôles à la frontière de l'API (V2, lot B5).
 *
 * Même forme que `subscription-gate.ts`, et pour la même raison : un seul
 * endroit qui fasse correspondre un type d'événement à sa règle, plutôt qu'un
 * `if` disséminé dans chaque route.
 *
 * **Le client vérifie déjà, et ce n'est pas suffisant.** Un verrou d'interface
 * empêche une erreur ; il n'empêche pas quelqu'un qui bricole les requêtes.
 * Comme le journal ne se réécrit jamais, une écriture acceptée à tort est
 * définitive — la frontière est le dernier endroit où l'on puisse encore dire
 * non.
 */

/**
 * La permission qu'exige un événement.
 *
 * Simple relais vers `@zero/core` : la table elle-même y vit, pour que le
 * client et le serveur en lisent une seule, jamais deux copies qui dérivent.
 */
export function permissionFor(event: IncomingEvent): Permission | null {
  return permissionForEventType(event.type);
}

/**
 * L'acteur du lot, ou un membre au rôle par défaut s'il est introuvable.
 *
 * Ce repli est délibéré, et il suit la même logique que `DEFAULT_ROLE` :
 * **les rôles ne retirent jamais un droit tout seuls.** Un jeton d'appareil
 * n'est émis qu'à la création d'un groupe ou à l'acceptation d'une invitation,
 * deux chemins qui garantissent l'existence du membre, et un membre retiré
 * n'est jamais effacé du journal. En pratique ce cas ne devrait donc jamais se
 * produire.
 *
 * S'il se produit quand même — journal incomplet, restauration partielle —
 * refuser enfermerait tout un groupe dehors, sans compte ni support pour l'en
 * sortir. Le vrai contrôle reste le rôle explicitement attribué.
 */
export function actorOrDefault(
  members: readonly MemberProjection[],
  memberId: string,
): MemberProjection {
  return (
    members.find((m) => m.memberId === memberId) ?? {
      memberId,
      name: '',
      removed: false,
      notificationLevel: 'all',
      weights: [],
      periods: [],
      joinedOn: null,
      leftOn: null,
    }
  );
}

export interface RoleDenial {
  readonly event: IncomingEvent;
  readonly reason: string;
}

/**
 * Le premier événement du lot que cet acteur n'a pas le droit d'écrire.
 *
 * Contrôle aussi la garantie « au moins un administrateur » (lot B5) : elle
 * dépend de l'état du groupe et non de la forme du message, donc zod ne peut
 * pas la porter. Les rôles d'un même lot se cumulent au fil du parcours —
 * envoyer « je nomme Bob » puis « je me retire » dans un seul envoi doit
 * fonctionner, et « je me retire » seul doit échouer.
 */
export function findRoleDenial(
  events: readonly IncomingEvent[],
  members: readonly MemberProjection[],
  actorMemberId: string,
): RoleDenial | undefined {
  const actor = actorOrDefault(members, actorMemberId);
  let state = [...members];

  for (const event of events) {
    const permission = permissionFor(event);
    if (permission !== null && !memberCan(actor, permission)) {
      return { event, reason: permissionDenialReason(permission) };
    }

    // Les gestes qui touchent à la composition des administrateurs sont
    // rejoués au fil du lot, pour que le contrôle porte sur l'état réel.
    try {
      if (event.type === 'member.role_set') {
        assertAdminRemains(state, { memberId: event.payload.memberId, role: event.payload.role });
        state = state.map((m) =>
          m.memberId === event.payload.memberId ? { ...m, role: event.payload.role } : m,
        );
      } else if (event.type === 'member.removed') {
        assertAdminRemains(state, { memberId: event.payload.memberId, removed: true });
        state = state.map((m) =>
          m.memberId === event.payload.memberId ? { ...m, removed: true } : m,
        );
      }
    } catch (err) {
      if (err instanceof RoleError) return { event, reason: err.message };
      throw err;
    }
  }

  return undefined;
}

