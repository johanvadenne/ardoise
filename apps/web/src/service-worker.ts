/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

/**
 * Le service worker, écrit à la main plutôt qu'engendré.
 *
 * Pourquoi ce changement : la génération automatique produisait un module AMD
 * dont la fabrique appelait `importScripts('/push-sw.js')` **dans un
 * `.then()`**, donc après l'évaluation initiale du worker. Or `importScripts`
 * n'est permis que pendant cette évaluation : l'appel échouait, et le
 * gestionnaire `push` n'était jamais chargé.
 *
 * Le symptôme était parfait pour égarer : le service worker s'enregistrait,
 * le cache hors ligne marchait, une notification demandée depuis la page
 * s'affichait — mais une notification **poussée** ne trouvait personne pour
 * l'afficher. Chrome montrait alors son message générique « ce site a été mis
 * à jour en arrière-plan », ou rien du tout selon l'appareil.
 *
 * Tout vit maintenant dans un seul fichier, évalué d'un bloc au chargement.
 * Plus d'import différé, donc plus rien à rater.
 */
declare const self: ServiceWorkerGlobalScope & {
	__WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

self.skipWaiting();
clientsClaim();

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Toute route inconnue rend la coquille : l'application résout ses écrans
// côté client. L'APK est exclu, sinon le téléchargement rendrait du HTML sous
// le nom du fichier et Android refuserait de l'installer.
registerRoute(
	new NavigationRoute(createHandlerBoundToURL('/'), { denylist: [/\.apk$/] }),
);

interface PushPayload {
	readonly title?: string;
	readonly body?: string;
	readonly url?: string;
}

self.addEventListener('push', (event: PushEvent) => {
	let payload: PushPayload = {};
	try {
		payload = (event.data?.json() ?? {}) as PushPayload;
	} catch {
		// Charge utile illisible : on affiche quand même quelque chose. Chrome
		// exige une notification visible pour chaque message reçu, et un titre
		// générique vaut mieux que son propre message « site mis à jour ».
	}

	const url = payload.url ?? '/';
	event.waitUntil(
		self.registration.showNotification(payload.title ?? 'Ardoise', {
			body: payload.body ?? '',
			icon: '/icon-192.png',
			badge: '/icon-192.png',
			// Regroupe par destination : dix dépenses ajoutées d'affilée ne
			// doivent pas empiler dix lignes dans le volet.
			tag: url,
			data: { url },
		}),
	);
});

self.addEventListener('notificationclick', (event: NotificationClickEvent) => {
	event.notification.close();
	const url = (event.notification.data as { url?: string } | null)?.url ?? '/';

	// Réutilise un onglet déjà ouvert plutôt que d'en ouvrir un second à
	// chaque notification cliquée.
	event.waitUntil(
		self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
			const target = new URL(url, self.location.origin);
			for (const client of clients) {
				if (client.url.includes(target.pathname)) return client.focus();
			}
			const first = clients[0];
			if (first) return first.navigate(target.href).then((c) => c?.focus());
			return self.clients.openWindow(target.href);
		}),
	);
});
