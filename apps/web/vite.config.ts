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
			adapter: adapter({ fallback: 'index.html' })
		}),
		SvelteKitPWA({
			registerType: 'autoUpdate',
			// Every read is local (section 9.2): the app shell and every route
			// must work fully offline, not just show a fallback page.
			workbox: {
				globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest}'],
				navigateFallback: '/',
				// Sans cette exclusion, le clic sur le lien de téléchargement est
				// traité comme une navigation : le service worker rendrait la
				// coquille HTML sous le nom `ardoise.apk`, et Android refuserait
				// d'installer un fichier qui n'est pas une archive.
				navigateFallbackDenylist: [/\.apk$/],
				// Les gestionnaires `push` et `notificationclick`, que la génération
				// automatique ne sait pas produire. Un fichier importé plutôt que la
				// stratégie `injectManifest` : on garde le cache hors ligne engendré,
				// qui fonctionne, et on n'ajoute que ce qui lui manque.
				importScripts: ['/push-sw.js'],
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
