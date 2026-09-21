import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { SvelteKitPWA } from '@vite-pwa/sveltekit';
import { defineConfig } from 'vite';

export default defineConfig({
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) => filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// SPA fallback: group and join routes are dynamic, data-driven pages
			// with nothing to prerender — the client resolves them from Dexie
			// and the API, not from a build-time static file.
			adapter: adapter({ fallback: 'index.html' }),
			// SvelteKit détecte `src/service-worker.ts` et l'enregistrerait tout
			// seul, en plus de l'enregistrement explicite déjà fait dans
			// `+layout.svelte`. Celui-ci gère la détection de fonctionnalité et les
			// échecs proprement ; l'automatique n'ajoute qu'un second enregistrement
			// dont personne ne contrôle le moment.
			serviceWorker: { register: false }
		}),
		SvelteKitPWA({
			registerType: 'autoUpdate',
			// `injectManifest` plutôt que la génération automatique : celle-ci
			// produisait un module AMD dont la fabrique appelait `importScripts`
			// de façon différée, ce qui est interdit dans un service worker et
			// faisait silencieusement disparaître le gestionnaire `push`.
			// Voir l'en-tête de `src/service-worker.ts`.
			//
			// `service-worker.ts` est le nom que SvelteKit reconnaît lui-même : il
			// le compile et le regroupe avant que ce greffon n'y injecte le
			// manifeste de cache. Un autre nom laisserait le fichier source tel
			// quel, jamais compilé, et l'étape d'injection échouerait à le lire.
			strategies: 'injectManifest',
			// Precache seulement la coquille — pas les 110+ fragments de code par
			// route. L'installation d'un service worker est tout ou rien : que
			// **un seul** des fichiers demandés échoue, sur un réseau mobile
			// capricieux, et l'installation entière échoue, pour toujours, sans
			// aucun message nulle part. C'est exactement ce qui est arrivé — un
			// appareil Android restait « enregistré, inactif » alors que les 120
			// fichiers demandés répondaient très bien depuis un poste fixe.
			//
			// Le reste (`_app/immutable/**`) est mis en cache à l'usage plutôt qu'à
			// l'installation, dans `service-worker.ts` — chaque fragment de route
			// entre en cache la première fois qu'on visite cette route, comme
			// n'importe quel site. La contrepartie assumée : une route qu'on n'a
			// jamais ouverte ne s'ouvre pas hors ligne avant sa toute première
			// visite en ligne. C'est un compromis honnête face à une installation
			// qui, elle, ne marchait plus du tout.
			injectManifest: {
				// Préfixés par `client/`, chemin réel dans `.svelte-kit/output` : sans
				// au moins un motif qui commence ainsi, le greffon rajoute
				// silencieusement son propre motif large
				// (`client/**/*.{js,css,ico,png,svg,webp,webmanifest}`), qui annule
				// exactement ce resserrement — piège vécu en le découvrant vide.
				globPatterns: ['client/index.html', 'client/manifest.webmanifest', 'client/*.{png,ico,svg}'],
			},
			manifest: {
				name: 'Ardoise',
				short_name: 'Ardoise',
				description: 'Chaque mois, on repart à zéro.',
				// Sans ça le manifeste sort en `"lang":"en"` par défaut, exactement
				// comme le `<html lang="en">` laissé par le scaffold initial.
				lang: 'fr',
				dir: 'ltr',
				start_url: '/',
				display: 'standalone',
				background_color: '#fafafa',
				theme_color: '#fafafa',
				icons: [
					{ src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
					{ src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
					// Sans variante `maskable`, Android ne fait pas confiance à
					// l'icône : il la rétrécit dans une pastille blanche posée au
					// milieu du cadre, et elle ne ressemble plus à aucune autre
					// icône de l'écran d'accueil. Celle-ci est à fond perdu, avec
					// le dessin resserré dans la zone que le masque ne rogne pas.
					{
						src: '/icon-maskable-512.png',
						sizes: '512x512',
						type: 'image/png',
						purpose: 'maskable',
					},
				],
			},
		}),
	]
});
