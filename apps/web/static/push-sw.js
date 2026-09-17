/*
 * Gestion des notifications du téléphone, ajoutée au service worker engendré
 * par vite-plugin-pwa (`workbox.importScripts`).
 *
 * Fichier à part plutôt que stratégie `injectManifest` : on garde la
 * génération automatique du cache hors ligne, qui marche, et on n'ajoute que
 * ce qu'elle ne sait pas faire.
 */

self.addEventListener('push', (event) => {
	if (!event.data) return;

	let payload;
	try {
		payload = event.data.json();
	} catch {
		// Une charge utile illisible ne doit pas faire une notification vide :
		// mieux vaut ne rien montrer que « undefined ».
		return;
	}

	const title = payload.title || 'Ardoise';
	event.waitUntil(
		self.registration.showNotification(title, {
			body: payload.body || '',
			icon: '/icon-192.png',
			badge: '/icon-192.png',
			// Regroupe les notifications d'un même groupe : dix dépenses ajoutées
			// d'affilée ne doivent pas empiler dix lignes dans le volet.
			tag: payload.url || 'ardoise',
			renotify: true,
			data: { url: payload.url || '/' },
		}),
	);
});

self.addEventListener('notificationclick', (event) => {
	event.notification.close();
	const url = (event.notification.data && event.notification.data.url) || '/';

	// Réutilise un onglet déjà ouvert sur l'application plutôt que d'en ouvrir
	// un deuxième : sinon on se retrouve avec autant d'onglets que de
	// notifications cliquées.
	event.waitUntil(
		self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
			for (const client of clients) {
				if (client.url.includes(new URL(url, self.location.origin).pathname) && 'focus' in client) {
					return client.focus();
				}
			}
			if (clients.length > 0 && 'navigate' in clients[0]) {
				return clients[0].navigate(url).then((client) => client && client.focus());
			}
			return self.clients.openWindow(url);
		}),
	);
});
