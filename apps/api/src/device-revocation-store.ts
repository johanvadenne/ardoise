/**
 * Les appareils révoqués (V2, lot B5).
 *
 * **Un index, pas une source de vérité.** La vérité reste l'événement
 * `device.revoked` dans le journal, comme `device.linked` : cette table ne fait
 * qu'en permettre la lecture en temps constant, à chaque requête, sans rejouer
 * le journal du groupe. Elle est entièrement reconstructible — la perdre ne
 * perd rien, `rebuildFromJournal` la refait.
 *
 * Pourquoi elle existe quand même : le jeton d'appareil est un JWT signé, donc
 * valable tant qu'il n'a pas expiré, y compris après une révocation. Sans liste
 * consultée à chaque requête, « révoquer » ne révoquerait rien du tout — juste
 * un bouton qui cache une ligne dans une interface.
 */
export interface DeviceRevocationStore {
  /** Consulté à chaque requête authentifiée : doit rester très bon marché. */
  isRevoked(deviceId: string): Promise<boolean>;
  revoke(groupId: string, deviceId: string): Promise<void>;
  listForGroup(groupId: string): Promise<string[]>;
  /** Le groupe supprimé emporte ses révocations : plus de groupe, plus de jetons. */
  removeAllForGroup(groupId: string): Promise<void>;
}
