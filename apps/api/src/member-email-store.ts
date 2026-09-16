export interface MemberEmailRecord {
  readonly groupId: string;
  readonly memberId: string;
  readonly email: string;
  /**
   * Jeton opaque, long et aléatoire. Il fait deux choses et rien d'autre :
   * ouvrir la page de consultation en lecture seule, et permettre la
   * désinscription en un clic. Il n'autorise aucune écriture sur le groupe.
   */
  readonly token: string;
  readonly createdAt: string;
}

/**
 * Les adresses email des membres, **délibérément hors du journal
 * d'événements** (V1.1, lot C).
 *
 * C'est le point qui mérite d'être écrit noir sur blanc : le journal est
 * append-only, un événement publié n'est jamais modifié ni supprimé. Y écrire
 * une adresse email rendrait le droit de rectification et le droit à
 * l'effacement impossibles à honorer — on ne pourrait ni corriger une faute de
 * frappe, ni effacer l'adresse de quelqu'un qui le demande.
 *
 * Une table mutable à part, comme `subscriptions`, règle les deux : on met à
 * jour, on supprime, et le journal ne contient toujours aucune donnée
 * personnelle au-delà d'un prénom que le groupe s'est donné lui-même.
 *
 * Le **niveau de notification**, lui, reste dans le journal : ce n'est pas une
 * donnée personnelle, c'est un réglage du groupe, rejouable hors ligne comme
 * le reste.
 */
export interface MemberEmailStore {
  /** L'adresse d'un membre, ou `null` s'il n'en a pas rattaché. */
  find(groupId: string, memberId: string): Promise<MemberEmailRecord | null>;
  /** Toutes les adresses d'un groupe — pour l'envoi du récapitulatif à la clôture. */
  listForGroup(groupId: string): Promise<MemberEmailRecord[]>;
  /** Résout un jeton de consultation/désinscription. */
  findByToken(token: string): Promise<MemberEmailRecord | null>;
  upsert(record: MemberEmailRecord): Promise<void>;
  /** Désinscription, et droit à l'effacement : la ligne disparaît vraiment. */
  remove(groupId: string, memberId: string): Promise<void>;
  /** Fait partie de la suppression complète d'un groupe. */
  removeAllForGroup(groupId: string): Promise<void>;
}
