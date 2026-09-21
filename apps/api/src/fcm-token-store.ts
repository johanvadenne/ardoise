/**
 * Les jetons Firebase Cloud Messaging de l'application Android (Capacitor).
 *
 * Distinct de `push-subscription-store.ts` : un abonnement Web Push a un
 * endpoint et des clés de chiffrement propres au navigateur, un jeton FCM
 * n'est qu'une chaîne opaque fournie par Google. Les deux transports
 * coexistent — un même membre peut recevoir ses notifications par Web Push
 * dans le navigateur et par FCM dans l'application, sur des appareils
 * différents.
 *
 * Hors du journal d'événements, pour la même raison que les abonnements Web
 * Push : le jeton identifie un appareil, donc une donnée personnelle.
 */
export interface FcmTokenRecord {
  readonly groupId: string;
  readonly memberId: string;
  /** Le jeton fourni par Firebase à l'installation. Identifie la ligne. */
  readonly token: string;
  readonly createdAt: string;
}

export interface FcmTokenStore {
  /** Tous les jetons d'un groupe, pour prévenir les autres membres. */
  listForGroup(groupId: string): Promise<FcmTokenRecord[]>;
  upsert(record: FcmTokenRecord): Promise<void>;
  /**
   * Retire un jeton. Appelé au désabonnement volontaire, et aussi quand FCM
   * répond que le jeton n'est plus enregistré (application désinstallée,
   * ou jeton remplacé par Google) : un jeton mort réessayé chaque jour finit
   * par faire bloquer le serveur.
   */
  remove(token: string): Promise<void>;
  /** Droit à l'effacement : tout disparaît avec le groupe. */
  removeForGroup(groupId: string): Promise<void>;
}
