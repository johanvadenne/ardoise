/**
 * Où l'application tourne-t-elle : dans un navigateur, ou dans une coque
 * native installée depuis un magasin d'applications ?
 *
 * ── Pourquoi ce fichier existe ──
 *
 * La V2 (§ 2, « le piège de la facturation ») pose une règle qui protège
 * l'intégralité de la marge du produit : **la souscription reste exclusivement
 * sur le web**. Publiée sur l'App Store, une application qui affiche un prix ou
 * propose un achat tombe sous les règles d'Apple sur les achats intégrés — avec
 * leur commission, et surtout leur instabilité : ces règles ont beaucoup bougé
 * entre le règlement européen sur les marchés numériques et plusieurs décisions
 * de justice américaines.
 *
 * La stratégie retenue est celle qui ne dépend d'aucune évolution de
 * règlement : la coque mobile **n'affiche aucun prix, ne propose aucun achat**,
 * et se contente de reconnaître un groupe déjà abonné. On ne conteste pas la
 * règle, on reste simplement hors de son périmètre.
 *
 * ── Comment la détection fonctionne ──
 *
 * Aucune dépendance : Capacitor expose un objet global sur la coque native. Le
 * lire directement évite d'embarquer une bibliothèque entière dans le bundle
 * web pour une seule question booléenne — et rend ce module testable sans rien
 * installer.
 */

interface CapacitorGlobal {
  readonly isNativePlatform?: () => boolean;
  readonly getPlatform?: () => string;
}

function capacitor(): CapacitorGlobal | undefined {
  if (typeof globalThis === 'undefined') return undefined;
  return (globalThis as { Capacitor?: CapacitorGlobal }).Capacitor;
}

/** `true` uniquement dans la coque iOS ou Android, jamais dans un navigateur. */
export function isNativeApp(): boolean {
  return capacitor()?.isNativePlatform?.() === true;
}

/** `'ios'`, `'android'`, ou `'web'` — y compris pour une PWA installée. */
export function currentPlatform(): 'ios' | 'android' | 'web' {
  const platform = capacitor()?.getPlatform?.();
  return platform === 'ios' || platform === 'android' ? platform : 'web';
}

/**
 * Peut-on proposer de souscrire ici ?
 *
 * Faux sur toute coque native. La règle vaut pour **iOS et Android** : Google
 * applique une politique voisine, et maintenir deux comportements différents
 * garantirait d'en oublier un lors d'une refonte.
 *
 * Ce que la coque affiche à la place : l'état de l'abonnement du groupe, et une
 * phrase disant que la souscription se fait sur le site. Jamais un montant.
 */
export function canOfferSubscription(): boolean {
  return !isNativeApp();
}
