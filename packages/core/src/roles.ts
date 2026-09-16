import type { MemberProjection } from './projections.js';
import type { MemberId } from './split.js';

/**
 * Rôles et permissions (V2, lot B5).
 *
 * Pensé pour les groupes de plus de huit personnes, où « tout le monde peut
 * tout faire » cesse d'être un choix et devient un accident : le colocataire
 * qui clôture un mois par erreur, l'ami de passage qui supprime une dépense
 * qu'il croyait à lui.
 */

export type MemberRole =
  /** Tout, y compris les rôles, les clôtures et les réglages du groupe. */
  | 'admin'
  /** Saisit et corrige les dépenses. Ne touche ni aux membres, ni aux réglages, ni aux clôtures. */
  | 'contributor'
  /** Lit, et rien d'autre. Reste maître de ce qui arrive dans sa boîte mail. */
  | 'reader';

export const MEMBER_ROLES: readonly MemberRole[] = ['admin', 'contributor', 'reader'];

/**
 * Le rôle de quelqu'un dont personne n'a jamais réglé le rôle : **administrateur**.
 *
 * Ce n'est pas un choix de confort, c'est la seule valeur qui ne casse rien.
 * Avant ce lot, chaque membre pouvait déjà tout faire ; tous les groupes
 * existants n'ont aucun événement de rôle. Si l'absence valait
 * « contributeur », ces groupes se réveilleraient **sans aucun administrateur**,
 * donc incapables de clôturer un mois ou de se donner des rôles — un produit
 * cassé du jour au lendemain, sans que personne n'ait rien demandé.
 *
 * Les rôles ne **retirent** donc jamais un droit tout seuls : il faut qu'un
 * administrateur en attribue un explicitement.
 */
export const DEFAULT_ROLE: MemberRole = 'admin';

export function roleOf(member: Pick<MemberProjection, 'role'>): MemberRole {
  return member.role ?? DEFAULT_ROLE;
}

/**
 * Les gestes que l'on peut permettre ou refuser.
 *
 * Volontairement quatre, et pas une par écran : une matrice de trente
 * permissions serait impossible à expliquer à l'utilisateur, donc impossible à
 * régler correctement. Chaque action ci-dessous se dit en une phrase.
 */
export type Permission =
  /** Saisir et corriger des dépenses, des remboursements, des justificatifs, des prêts. */
  | 'contribute'
  /** Clôturer et rouvrir une période. */
  | 'close_period'
  /** Ajouter, renommer, retirer un membre, corriger ses dates de présence. */
  | 'manage_members'
  /** Réglages du groupe : nom, profils de répartition, récurrentes, cautions. */
  | 'manage_group'
  /** Distribuer les rôles, révoquer un appareil. Le pouvoir sur le pouvoir. */
  | 'manage_roles';

const PERMISSIONS: Readonly<Record<MemberRole, readonly Permission[]>> = {
  admin: ['contribute', 'close_period', 'manage_members', 'manage_group', 'manage_roles'],
  contributor: ['contribute'],
  reader: [],
};

export function can(role: MemberRole, permission: Permission): boolean {
  return PERMISSIONS[role].includes(permission);
}

/** Ce que ce membre a le droit de faire, en tenant compte du rôle par défaut. */
export function memberCan(
  member: Pick<MemberProjection, 'role'> | undefined,
  permission: Permission,
): boolean {
  // Un membre inconnu du groupe n'a aucun droit. Ce cas ne devrait pas se
  // produire — le jeton d'appareil est lié à un membre — mais refuser vaut
  // mieux que retomber sur le rôle par défaut, qui est le plus permissif.
  if (!member) return false;
  return can(roleOf(member), permission);
}

/** Les membres actifs qui sont administrateurs. */
export function adminsOf(members: Iterable<MemberProjection>): MemberProjection[] {
  return [...members].filter((m) => !m.removed && roleOf(m) === 'admin');
}

export class RoleError extends Error {}

/**
 * Le groupe garde-t-il au moins un administrateur ?
 *
 * La règle qui rend le transfert d'administration sûr (feuille de route, lot
 * B5 : « au moins un administrateur garanti à tout moment »). Sans elle, se
 * rétrograder soi-même par curiosité enfermerait tout le groupe dehors, sans
 * aucun recours : il n'y a pas de support client, pas de compte, personne à
 * qui écrire pour redevenir administrateur.
 *
 * On refuse donc le geste plutôt que de le rattraper après coup. L'ordre
 * imposé est « nommer son successeur, puis se retirer » — deux gestes, dont le
 * premier est réversible.
 */
export function assertAdminRemains(
  members: Iterable<MemberProjection>,
  change: { readonly memberId: MemberId; readonly role?: MemberRole; readonly removed?: boolean },
): void {
  const after = [...members].map((member) => {
    if (member.memberId !== change.memberId) return member;
    return {
      ...member,
      ...(change.role !== undefined ? { role: change.role } : {}),
      ...(change.removed !== undefined ? { removed: change.removed } : {}),
    };
  });

  if (adminsOf(after).length === 0) {
    throw new RoleError(
      'Le groupe doit garder au moins un administrateur. Nommez quelqu’un d’autre avant de vous retirer.',
    );
  }
}

/** Le geste est-il permis ? Même question que `assertAdminRemains`, sans exception. */
export function wouldLeaveNoAdmin(
  members: Iterable<MemberProjection>,
  change: { readonly memberId: MemberId; readonly role?: MemberRole; readonly removed?: boolean },
): boolean {
  try {
    assertAdminRemains(members, change);
    return false;
  } catch {
    return true;
  }
}

/**
 * La permission qu'exige un type d'événement, ou `null` s'il n'en exige aucune.
 *
 * **Dans `@zero/core` et pas ailleurs**, parce que le client et le serveur
 * doivent lire exactement la même table. Deux copies finiraient par diverger, et
 * une divergence ici ne produit pas une erreur bruyante : elle produit soit un
 * bouton qui échoue en arrière-plan, soit une écriture acceptée à tort dans un
 * journal qu'on ne réécrit jamais.
 *
 * Les événements sans permission sont ceux qui ne concernent que la personne
 * qui les émet et ne déplacent aucun argent : son niveau de notification.
 * Quelqu'un en lecture seule doit pouvoir cesser de recevoir des emails.
 *
 * `member.weight_set` exige en revanche `contribute` : un poids relatif pèse
 * sur toutes les répartitions au prorata à venir. C'est un réglage personnel à
 * effet collectif, donc pas un réglage de lecteur.
 */
export function permissionForEventType(type: string): Permission | null {
  switch (type) {
    // Le pouvoir sur le pouvoir.
    case 'member.role_set':
    case 'device.revoked':
      return 'manage_roles';

    case 'period.closed':
    case 'period.reopened':
      return 'close_period';

    // Composition du groupe et présence.
    case 'member.added':
    case 'member.updated':
    case 'member.removed':
    case 'member.joined':
    case 'member.left':
    case 'member.rejoined':
      return 'manage_members';

    // Réglages durables du groupe.
    case 'group.created':
    case 'group.updated':
    case 'split_profile.created':
    case 'split_profile.updated':
    case 'split_profile.deleted':
    case 'recurring.created':
    case 'recurring.updated':
    case 'recurring.deleted':
      return 'manage_group';

    // Ce qui ne regarde que soi et ne déplace pas d'argent.
    case 'member.notification_prefs_updated':
      return null;

    /**
     * Répondre à une contribution qu'on vous propose (V2, lot B4) n'exige aucun
     * rôle, et c'est délibéré : ce n'est pas une écriture, c'est une réponse à
     * une question qui vous est posée.
     *
     * Le refus surtout. Une valorisation proposée par quelqu'un d'autre
     * **débiterait** le bénéficiaire ; lui refuser le droit de dire non
     * reviendrait à lui imposer une charge qu'il ne peut pas contester, ce qui
     * est exactement ce que la règle d'acceptation du lot B4 existe pour
     * empêcher. Un membre en lecture seule ne peut de toute façon rien proposer
     * — il ne peut que consentir à une part qu'un autre a décidée, ou la
     * refuser.
     */
    case 'contribution.accepted':
    case 'contribution.rejected':
      return null;

    // Un appareil qui se rattache n'a pas encore de rôle à faire valoir :
    // c'est l'invitation qui l'autorise, et elle est contrôlée ailleurs.
    case 'device.linked':
      return null;

    // Tout le reste est de la saisie courante : dépenses, remboursements,
    // justificatifs, prêts, cautions, poids relatifs.
    default:
      return 'contribute';
  }
}

/** Ce qu'on dit à quelqu'un à qui l'on refuse un geste. */
export function permissionDenialReason(permission: Permission): string {
  switch (permission) {
    case 'manage_roles':
      return 'Seul un administrateur peut distribuer les rôles ou révoquer un appareil.';
    case 'close_period':
      return 'Seul un administrateur peut clôturer ou rouvrir une période.';
    case 'manage_members':
      return 'Seul un administrateur peut modifier la composition du groupe.';
    case 'manage_group':
      return 'Seul un administrateur peut modifier les réglages du groupe.';
    case 'contribute':
      return 'Votre accès à ce groupe est en lecture seule.';
  }
}

/** Le nom du rôle tel qu'on l'affiche. */
export function roleLabel(role: MemberRole): string {
  switch (role) {
    case 'admin':
      return 'Administrateur';
    case 'contributor':
      return 'Contributeur';
    case 'reader':
      return 'Lecture seule';
  }
}
