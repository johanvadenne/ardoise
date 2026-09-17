/**
 * Installation de l'application sur l'écran d'accueil.
 *
 * Ardoise est installable depuis le premier jour — manifeste, service worker,
 * HTTPS. Mais rien ne le disait : il fallait connaître le menu du navigateur.
 * Une fonction que personne ne trouve n'existe pas.
 *
 * Trois navigateurs, trois comportements, et c'est là toute la difficulté :
 *
 * - Chrome et Edge émettent `beforeinstallprompt`, qu'on peut retenir pour
 *   déclencher l'installation depuis un bouton à nous ;
 * - Firefox ne propose pas d'installation sur ordinateur, et rien ne sert de
 *   montrer un bouton qui ne fera rien ;
 * - Safari sur iOS installe très bien, mais **sans aucun événement** : il faut
 *   décrire le geste (Partager, puis « Sur l'écran d'accueil »).
 *
 * D'où un état à trois valeurs plutôt qu'un booléen.
 */

/** L'événement n'est typé nulle part dans la lib DOM standard. */
export interface BeforeInstallPromptEvent extends Event {
	readonly platforms: string[];
	prompt(): Promise<void>;
	readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export type InstallAvailability =
	/** Un bouton peut déclencher l'installation lui-même. */
	| 'prompt'
	/** Installable, mais à la main : on explique le geste (iOS). */
	| 'manual'
	/** Déjà installée, ou navigateur qui ne sait pas installer. */
	| 'unavailable';

/**
 * Vrai quand la page tourne dans la fenêtre de l'application installée plutôt
 * que dans un onglet. `standalone` sur `navigator` est la variante Safari,
 * qui ne suit pas la norme et n'est donc pas dans les types.
 */
export function isInstalled(): boolean {
	if (typeof window === 'undefined') return false;
	if (window.matchMedia('(display-mode: standalone)').matches) return true;
	return (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/**
 * Safari sur iPhone ou iPad. Le test porte sur le tactile autant que sur le
 * nom : depuis iPadOS 13, l'iPad se présente comme un Mac, et un `Macintosh`
 * à écran tactile est un iPad.
 */
export function isIosSafari(): boolean {
	if (typeof navigator === 'undefined') return false;
	const ua = navigator.userAgent;
	const isIos = /iPad|iPhone|iPod/.test(ua) || (ua.includes('Macintosh') && navigator.maxTouchPoints > 1);
	if (!isIos) return false;
	// Sur iOS, tous les navigateurs utilisent WebKit, mais seul Safari propose
	// « Sur l'écran d'accueil ». Chrome iOS s'annonce `CriOS`, Firefox `FxiOS`.
	return !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua);
}
