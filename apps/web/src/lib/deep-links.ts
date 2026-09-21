import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

/**
 * Rejoindre un groupe depuis l'application Android (Capacitor).
 *
 * Un lien d'invitation (`https://notreardoise.fr/join/<jeton>`) est un lien
 * web ordinaire : par défaut, Android l'ouvrirait dans le navigateur même
 * avec l'application installée. La déclaration Android « App Links »
 * (`AndroidManifest.xml`, `assetlinks.json`) fait ouvrir l'application à sa
 * place — mais seulement au niveau du système, qui lui donne l'URL complète
 * à charger tel quel dans la WebView plutôt que de la faire naviguer dans
 * l'historique SvelteKit. Sans ce fichier, l'écran `/join/[token]` ne
 * s'afficherait jamais : la WebView rechargerait l'application à la racine,
 * en ignorant le chemin.
 */
export function onDeepLinkOpened(handlePath: (path: string) => void): void {
	if (!Capacitor.isNativePlatform()) return;
	void App.addListener('appUrlOpen', (event) => {
		try {
			const url = new URL(event.url);
			handlePath(url.pathname + url.search);
		} catch {
			// URL illisible : on ne navigue nulle part plutôt que de deviner.
		}
	});
}
