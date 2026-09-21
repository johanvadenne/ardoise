/**
 * L'état réel des notifications sur **cet** appareil.
 *
 * Écrit après deux jours passés à corriger des causes réelles sans jamais
 * savoir laquelle bloquait encore. « Ça ne marche pas » ne dit pas si
 * l'autorisation manque, si le service worker est absent, si l'abonnement
 * n'existe pas, ou si tout est en place et que seul l'affichage est muet.
 *
 * Le test décisif est `showLocalNotification` : il demande au service worker
 * d'afficher une notification **sans passer par le serveur ni par Google**.
 * S'il n'affiche rien, aucune correction côté serveur ne changera quoi que ce
 * soit — c'est le système qui refuse.
 */
export interface PushDiagnostics {
	/** `default`, `granted` ou `denied`, ou `indisponible` si l'API manque. */
	readonly permission: string;
	readonly serviceWorkerRegistered: boolean;
	readonly serviceWorkerActive: boolean;
	/** Le script réellement contrôlant la page, utile quand une vieille version persiste. */
	readonly scriptUrl: string;
	readonly hasSubscription: boolean;
	/** Début de l'endpoint : identifie le service de push sans divulguer le jeton. */
	readonly endpointPrefix: string;
	/** Ouvert depuis l'écran d'accueil ou l'APK, plutôt que dans un onglet. */
	readonly standalone: boolean;
}

export async function collectPushDiagnostics(): Promise<PushDiagnostics> {
	const unavailable: PushDiagnostics = {
		permission: 'indisponible',
		serviceWorkerRegistered: false,
		serviceWorkerActive: false,
		scriptUrl: '',
		hasSubscription: false,
		endpointPrefix: '',
		standalone: false,
	};

	if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return unavailable;

	const standalone =
		window.matchMedia('(display-mode: standalone)').matches ||
		(navigator as Navigator & { standalone?: boolean }).standalone === true;

	const registration = await navigator.serviceWorker.getRegistration();
	const subscription = await registration?.pushManager.getSubscription();

	return {
		permission: 'Notification' in window ? Notification.permission : 'indisponible',
		serviceWorkerRegistered: registration !== undefined,
		serviceWorkerActive: registration?.active !== null && registration?.active !== undefined,
		scriptUrl: registration?.active?.scriptURL ?? '',
		hasSubscription: subscription !== null && subscription !== undefined,
		endpointPrefix: subscription ? new URL(subscription.endpoint).host : '',
		standalone,
	};
}

/**
 * Affiche une notification **localement**, sans serveur ni service de push.
 *
 * C'est le partage des eaux : si elle apparaît, toute la chaîne d'affichage
 * fonctionne et le problème est en amont. Si elle n'apparaît pas alors que
 * l'autorisation est accordée, c'est le système d'exploitation qui la retient
 * — réglages de notifications de l'application, ou économie de batterie.
 */
export async function showLocalNotification(): Promise<void> {
	const registration = await navigator.serviceWorker.ready;
	await registration.showNotification('Ardoise', {
		body: 'Notification locale : l’affichage fonctionne sur cet appareil.',
		icon: '/icon-192.png',
		badge: '/icon-192.png',
		tag: 'ardoise-diagnostic',
	});
}
