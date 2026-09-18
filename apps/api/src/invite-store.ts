export interface Invite {
  readonly tokenHash: string;
  readonly groupId: string;
  readonly expiresAt: string;
  /**
   * Le rôle donné à qui rejoint par ce lien (V2, lot B5).
   *
   * Optionnel, et il le restera : les invitations créées avant ce lot n'en ont
   * pas, et absent vaut « rien de réglé » — donc le rôle par défaut, qui est
   * administrateur. Porter le rôle sur le **lien** plutôt que de le régler
   * après coup évite la fenêtre où quelqu'un vient d'entrer avec tous les
   * droits et où personne n'a encore pensé à les lui retirer.
   */
  readonly role?: 'admin' | 'contributor' | 'reader' | undefined;
  /**
   * Le membre auquel ce lien est **réservé** (clé de secours).
   *
   * Absent pour une invitation ordinaire, qui laisse choisir son identité
   * dans la liste. Présent, le lien ne rouvre l'accès qu'à cette personne :
   * une clé de secours vit des années, et un jeton de cette durée qui
   * permettrait d'entrer sous l'identité de n'importe qui serait un passe.
   */
  readonly memberId?: string | undefined;
}

/**
 * Invites live outside the event journal (section 10.3): a hashed token,
 * the group it opens, an expiry. Ports-and-adapters boundary, same
 * reasoning as `EventStore` — routes and their tests never depend on
 * Postgres being reachable.
 */
export interface InviteStore {
  create(invite: Invite): Promise<void>;
  find(tokenHash: string): Promise<Invite | null>;
  revoke(tokenHash: string): Promise<void>;
  /** Part of a full group deletion — an orphaned invite must not keep working after its group is gone. */
  revokeAllForGroup(groupId: string): Promise<void>;
}
