import type { CapacitorConfig } from '@capacitor/cli';

/**
 * La coquille Android d'Ardoise, construite avec Capacitor plutôt qu'une TWA.
 *
 * La TWA (voir l'ancien `android/twa-manifest.json`, abandonné) ouvrait
 * simplement Chrome en plein écran : aucune notification poussée ne
 * s'affichait jamais, sans qu'aucune erreur n'apparaisse nulle part — la
 * délégation de notifications à Chrome sur Android s'est révélée trop peu
 * fiable pour en dépendre. Capacitor embarque le même site dans une WebView
 * native, mais les notifications passent par le plugin
 * `@capacitor/push-notifications`, qui parle directement à Firebase Cloud
 * Messaging au niveau du système — en dehors de Chrome, donc en dehors du
 * problème.
 *
 * `webDir` pointe vers la sortie de build du site (`apps/web/build`) : c'est
 * exactement le même HTML/JS/CSS que ce que sert Caddy, rien n'est dupliqué
 * ni réécrit pour l'APK.
 */
const config: CapacitorConfig = {
	appId: 'fr.notreardoise.app',
	appName: 'Ardoise',
	webDir: 'build',
	// L'app native charge le site en ligne plutôt que les fichiers embarqués :
	// exactement comme la TWA, une mise à jour du site s'affiche sans jamais
	// reconstruire l'APK. Seuls les changements natifs (icône, nom, plugins)
	// en demandent une.
	server: {
		url: 'https://notreardoise.fr',
		androidScheme: 'https',
	},
};

export default config;
