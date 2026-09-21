/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst } from 'workbox-strategies';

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
 *
 * Deuxième défaut trouvé ensuite : la coquille précachait tout — chaque
 * fragment de code de chaque route, plus de 110 fichiers. Une installation de
 * service worker est tout ou rien : qu'un seul de ces fichiers échoue, sur un
 * réseau mobile capricieux, et l'installation entière échoue, silencieusement,
 * pour toujours — un appareil Android restait « enregistré, inactif » alors
 * que tous les fichiers répondaient très bien depuis un poste fixe. Seule la
 * coquille (voir `vite.config.ts`) est précachée désormais ; le reste entre en
 * cache à l'usage, ci-dessous.
 *
 * Troisième défaut, le vrai responsable final : `createHandlerBoundToURL('/')`
 * exige une entrée **exacte** dans le manifeste précaché — et `index.html`
 * n'y a jamais figuré, dans aucune version de ce fichier. `adapter-static`
 * l'écrit après coup, une fois le manifeste de précache déjà calculé : il
 * n'existe simplement pas encore au moment où ce greffon regarde le dossier de
 * sortie. L'appel levait donc une exception dès l'évaluation du script — et
 * comme JavaScript arrête tout à la première exception non rattrapée, **rien
 * de ce qui suit ce point dans le fichier ne s'exécutait**, `push` et
 * `notificationclick` compris. Corrigé en abandonnant le précache pour la
 * coquille : `NetworkFirst` la sert depuis le réseau quand il y en a, et
 * depuis sa propre copie mise en cache sinon — sans dépendre d'aucune entrée
 * de manifeste qui n'existe pas.
 */
declare const self: ServiceWorkerGlobalScope & {
	__WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

/**
 * Le troisième défaut ci-dessus s'est caché deux jours parce qu'une exception
 * ici n'apparaît **nulle part accessible à distance** : pas dans les journaux
 * serveur, pas dans un inspecteur qu'on n'a pas sous la main. Ces deux lignes
 * doivent rester les toutes premières instructions du fichier, avant tout
 * appel risqué : un appareil qui plante l'envoie alors lui-même au serveur,
 * sans USB, sans ordinateur, sans qu'on ait besoin de le demander.
 */
function reportError(context: string, error: unknown): void {
	try {
		const message = error instanceof Error ? error.message : String(error);
		fetch('/v1/client-error', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			// La page qui a ouvert ce worker peut disparaître avant que la requête
			// ne parte, surtout si c'est le crash lui-même qui la ferme : sans
			// `keepalive`, le navigateur annulerait une requête encore en vol.
			keepalive: true,
			body: JSON.stringify({
				message,
				stack: error instanceof Error ? error.stack : undefined,
				context,
				url: self.location.href,
				userAgent: navigator.userAgent,
			}),
		}).catch(() => {});
	} catch {
		// Le gestionnaire d'erreurs ne doit jamais devenir lui-même une source
		// d'erreur non rattrapée.
	}
}
self.addEventListener('error', (event) => reportError('error', event.error ?? event.message));
self.addEventListener('unhandledrejection', (event) => reportError('unhandledrejection', event.reason));

self.skipWaiting();
clientsClaim();

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// Toute route inconnue rend la coquille : l'application résout ses écrans
// côté client. Réseau d'abord — c'est la copie la plus fraîche — puis la
// dernière copie mise en cache si le réseau manque. L'APK est exclu, sinon le
// téléchargement rendrait du HTML sous le nom du fichier et Android
// refuserait de l'installer.
registerRoute(
	new NavigationRoute(new NetworkFirst({ cacheName: 'ardoise-shell' }), {
		denylist: [/\.apk$/],
	}),
);

// Les fragments de code par route, mis en cache à l'usage plutôt qu'à
// l'installation. `CacheFirst` sans revalidation est sûr ici : chaque nom de
// fichier contient l'empreinte de son contenu (Vite), donc une URL déjà en
// cache ne change jamais — une nouvelle version porte forcément une nouvelle
// URL. Ce qui n'a jamais été visité en ligne ne s'ouvre pas hors ligne avant
// sa première visite ; c'est le compromis retenu face à une installation qui,
// elle, ne marchait plus du tout.
registerRoute(
	({ url }) => url.pathname.startsWith('/_app/immutable/'),
	new CacheFirst({
		cacheName: 'ardoise-app-chunks',
		plugins: [new ExpirationPlugin({ maxEntries: 300 })],
	}),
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
