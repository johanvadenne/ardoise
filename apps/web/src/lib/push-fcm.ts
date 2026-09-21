import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { PushNotifications, type Token } from '@capacitor/push-notifications';
import type { PushState } from './push.js';

/**
 * Les notifications du téléphone, côté application Android (Capacitor).
 *
 * Pendant à `push.ts`, qui fait la même chose pour le navigateur en Web Push
 * — les deux coexistent, `+layout.svelte` et l'écran de réglages choisissent
 * l'un ou l'autre selon `isFcmAvailable()`.
 *
 * Pourquoi un fichier séparé plutôt qu'une branche dans `push.ts` : une
 * WebView Android n'expose pas `PushManager`, donc `isPushSupported()` y rend
 * déjà `false` — ce n'est pas une histoire de mieux détecter la plateforme,
 * c'est un mécanisme entièrement différent (le plugin natif, pas l'API Push
 * du navigateur).
 */

/** `true` seulement dans l'APK — jamais dans un onglet de navigateur, même sur le même appareil. */
export function isFcmAvailable(): boolean {
	return Capacitor.isNativePlatform();
}

/**
 * Contrairement à `PushSubscription` côté navigateur, le plugin ne rend pas
 * le jeton courant à la demande : il n'arrive qu'une fois, via l'événement
 * `registration`. On le garde ici pour savoir, au prochain démarrage, si cet
 * appareil est déjà enregistré, et pour pouvoir le transmettre au serveur au
 * moment de désactiver.
 */
const TOKEN_KEY = 'ardoise.fcm.token';

/** Miroir de `currentPushState()` (Web Push), pour le même écran de réglages. */
export async function currentFcmState(): Promise<PushState> {
	if (!isFcmAvailable()) return 'unsupported';
	const { receive } = await PushNotifications.checkPermissions();
	if (receive === 'denied') return 'denied';
	if (receive === 'granted' && localStorage.getItem(TOKEN_KEY)) return 'enabled';
	return 'available';
}

/**
 * Demande l'autorisation puis enregistre l'appareil auprès de Firebase. Rend
 * le jeton à transmettre au serveur, ou `null` si la personne a refusé — un
 * refus n'est pas une erreur.
 *
 * Contrairement à `enablePush()` (Web Push), le jeton n'est pas la valeur de
 * retour directe de l'appel d'enregistrement : Capacitor le livre de façon
 * asynchrone via l'événement `registration`, une fois que Google a répondu.
 */
export async function enableFcmPush(): Promise<string | null> {
	if (!isFcmAvailable()) return null;

	const { receive } = await PushNotifications.checkPermissions();
	let status = receive;
	if (status === 'prompt' || status === 'prompt-with-rationale') {
		status = (await PushNotifications.requestPermissions()).receive;
	}
	if (status !== 'granted') return null;

	// Même permission Android (`POST_NOTIFICATIONS`) que `PushNotifications`,
	// mais un plugin distinct la vérifie de son côté : demandée ici aussi pour
	// que l'affichage manuel en premier plan (`onFcmNotificationReceivedInForeground`)
	// ne se retrouve jamais bloqué par un greffon qui croit ne rien avoir.
	await LocalNotifications.requestPermissions().catch(() => {});

	const token = await new Promise<string | null>((resolve) => {
		let cleanup = async () => {};

		// `addListener` rend une promesse du greffon d'écoute, pas le greffon
		// lui-même : les deux doivent être posés avant `register()`, sinon un
		// jeton livré très vite pourrait arriver avant que le second écouteur
		// n'existe.
		Promise.all([
			PushNotifications.addListener('registration', (token: Token) => {
				void cleanup();
				resolve(token.value);
			}),
			// Google injoignable, projet mal configuré (`google-services.json`
			// absent ou périmé) : sans ce filet, l'appel ne se résoudrait jamais.
			PushNotifications.addListener('registrationError', () => {
				void cleanup();
				resolve(null);
			}),
		]).then(([onToken, onError]) => {
			cleanup = async () => {
				await onToken.remove();
				await onError.remove();
			};
			void PushNotifications.register();
		});
	});

	if (token) localStorage.setItem(TOKEN_KEY, token);
	return token;
}

/**
 * Révoque le jeton côté Firebase et l'oublie localement. Rend le jeton
 * retiré, à transmettre au serveur — symétrique de `disablePush()` (Web
 * Push), qui rend l'endpoint retiré pour la même raison.
 */
export async function disableFcmPush(): Promise<string | null> {
	if (!isFcmAvailable()) return null;
	const token = localStorage.getItem(TOKEN_KEY);
	if (!token) return null;
	localStorage.removeItem(TOKEN_KEY);
	// `unregister()` supprime le jeton Firebase ; on ne retire pas les autres
	// écouteurs ici, notamment celui du clic sur une notification, posé une
	// fois pour toute la session dans la mise en page racine.
	await PushNotifications.unregister();
	return token;
}

/**
 * Ouvre la bonne page quand on touche une notification — appli fermée ou en
 * arrière-plan (notification système livrée par FCM), **ou** au premier plan
 * (notification affichée à la main par `onFcmNotificationReceivedInForeground`
 * ci-dessous, via un mécanisme différent). Les deux plugins ont chacun leur
 * propre événement de clic ; les deux sont écoutés ici pour que l'appelant
 * n'ait à en connaître qu'un seul. Équivalent natif de `notificationclick`
 * dans `service-worker.ts`. À appeler une seule fois, tôt (`+layout.svelte`).
 */
export function onFcmNotificationTapped(handleUrl: (url: string) => void): void {
	if (!isFcmAvailable()) return;
	void PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
		const url = (action.notification.data as { url?: string } | null)?.url;
		if (url) handleUrl(url);
	});
	void LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
		const url = (action.notification.extra as { url?: string } | null)?.url;
		if (url) handleUrl(url);
	});
}

/**
 * Affiche la notification nous-mêmes quand l'application est déjà ouverte au
 * premier plan. Sans ça, silence total dans ce cas précis : Android **ne**
 * l'affiche automatiquement que si l'application est en arrière-plan ou
 * fermée — c'est le comportement standard du système, découvert en
 * diagnostiquant « le serveur dit avoir livré, rien ne s'affiche » alors que
 * le téléphone avait l'écran de réglages ouvert au moment du test.
 *
 * Une première tentative passait par `registration.showNotification()` (la
 * méthode du service worker, celle qui marche très bien en Web Push dans un
 * vrai navigateur) — silencieusement sans effet ici : la WebView embarquée
 * par Capacitor n'implémente pas cette partie de l'API Notifications du
 * navigateur, contrairement à Chrome. `@capacitor/local-notifications` passe
 * par du code natif Android, comme `@capacitor/push-notifications` lui-même,
 * et affiche donc réellement quelque chose.
 */
export function onFcmNotificationReceivedInForeground(): void {
	if (!isFcmAvailable()) return;
	void PushNotifications.addListener('pushNotificationReceived', (notification) => {
		const data = (notification.data ?? {}) as { url?: string };
		LocalNotifications.schedule({
			notifications: [
				{
					// Un identifiant par notification, pas une constante : avec une
					// valeur fixe, chaque nouvelle notification remplacerait la
					// précédente au lieu de s'ajouter.
					id: Math.floor(Date.now() % 2147483647),
					title: notification.title ?? 'Ardoise',
					body: notification.body ?? '',
					smallIcon: 'ic_stat_notify',
					extra: data,
				},
			],
		}).catch(() => {
			// Affichage impossible : pas pire que le silence déjà en place.
		});
	});
}
