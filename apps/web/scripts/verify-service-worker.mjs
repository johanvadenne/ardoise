#!/usr/bin/env node
/**
 * Prouve que le service worker compilé s'évalue sans exception, et que
 * `push` et `notificationclick` sont bien enregistrés.
 *
 * Ce n'est pas une précaution théorique : la version précédente de ce fichier
 * levait une exception à l'évaluation à cause de `createHandlerBoundToURL('/')`,
 * qui exigeait une entrée `index.html` jamais présente dans le manifeste de
 * précache. Comme JavaScript arrête tout à la première exception non
 * rattrapée, tout ce qui suivait cette ligne — `push`, `notificationclick` —
 * ne s'exécutait jamais. Aucune erreur n'apparaissait nulle part : ni dans le
 * navigateur, ni sur le serveur. Il a fallu simuler l'environnement pour le
 * voir. Ce script fait cette simulation à chaque build, pour que la même
 * classe de défaut ne reparte plus jamais inaperçue.
 *
 * Lancé en `postbuild` : voir `package.json`.
 */
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const webDir = dirname(dirname(fileURLToPath(import.meta.url)));
const swPath = join(webDir, 'build', 'service-worker.js');

if (!existsSync(swPath)) {
	console.error(`[verify-service-worker] introuvable : ${swPath}`);
	process.exit(1);
}

const src = readFileSync(swPath, 'utf8');

const listeners = {};
const self = {
	location: new URL('https://notreardoise.fr/service-worker.js'),
	addEventListener(type, fn) {
		(listeners[type] ??= []).push(fn);
	},
	skipWaiting() {},
	registration: { showNotification: async () => {} },
	clients: { matchAll: async () => [] },
};
self.self = self;

const context = vm.createContext({
	self,
	caches: { open: async () => ({}), match: async () => undefined, keys: async () => [] },
	fetch: async () => {
		throw new Error('réseau non simulé — attendu, les stratégies runtime ne sont pas exercées ici');
	},
	console,
	location: self.location,
	importScripts: () => {
		throw new Error(
			'importScripts appelé au niveau supérieur : interdit hors de l’évaluation initiale, et ' +
				'c’est précisément le premier défaut trouvé dans ce fichier (voir son en-tête).',
		);
	},
	Request,
	Response,
	URL,
});

try {
	vm.runInContext(src, context, { filename: 'service-worker.js' });
} catch (err) {
	console.error('[verify-service-worker] le script lève une exception à l’évaluation :', err.message);
	console.error('Tout gestionnaire enregistré APRÈS le point de l’exception est absent — vérifiez');
	console.error('lequel, avant de redéployer : une notification silencieusement cassée ne se voit');
	console.error('ni dans le navigateur, ni dans les journaux serveur.');
	process.exit(1);
}

const required = ['push', 'notificationclick', 'error', 'unhandledrejection'];
const missing = required.filter((type) => !listeners[type]);
if (missing.length > 0) {
	console.error(`[verify-service-worker] gestionnaire(s) manquant(s) : ${missing.join(', ')}`);
	process.exit(1);
}

console.log(
	`[verify-service-worker] ok — gestionnaires enregistrés : ${Object.keys(listeners).join(', ')}`,
);
