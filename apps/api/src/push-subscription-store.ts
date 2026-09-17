/**
 * Les abonnements aux notifications du téléphone.
 *
 * **Hors du journal d'événements**, pour la même raison que les adresses email
 * et les IBAN : un abonnement push contient une URL d'endpoint propre à
 * l'appareil, donc une donnée personnelle. Le journal est append-only ; y
 * écrire cela rendrait le droit à l'effacement impossible à honorer.
 *
 * Une ligne par **appareil**, pas par membre : quelqu'un qui consulte depuis
 * son téléphone et sa tablette veut être prévenu sur les deux, et révoquer un
 * appareil perdu ne doit pas faire taire l'autre.
 */
export interface PushSubscriptionRecord {
  readonly groupId: string;
  readonly memberId: string;
  /** L'URL fournie par le service de push du navigateur. Identifie la ligne. */
  readonly endpoint: string;
  /** Clé publique de l'appareil, pour chiffrer la charge utile. */
  readonly p256dh: string;
  /** Secret d'authentification, fourni par le navigateur avec la clé. */
  readonly auth: string;
  readonly createdAt: string;
}

export interface PushSubscriptionStore {
  /** Tous les abonnements d'un groupe, pour prévenir les autres membres. */
  listForGroup(groupId: string): Promise<PushSubscriptionRecord[]>;
  upsert(record: PushSubscriptionRecord): Promise<void>;
  /**
   * Retire un abonnement. Appelé au désabonnement volontaire, et aussi quand
   * le service de push répond 404 ou 410 : un endpoint mort réessayé chaque
   * jour finit par faire blacklister le serveur.
   */
  remove(endpoint: string): Promise<void>;
  /** Droit à l'effacement : tout disparaît avec le groupe. */
  removeForGroup(groupId: string): Promise<void>;
}
