/*
 * Envoie une notification de test à tous les appareils abonnés d'un groupe.
 *
 * À lancer DANS le conteneur api, qui a `web-push` et les clés VAPID :
 *   docker compose exec -T api node /app/infra/tester-notification.cjs <groupId>
 *
 * Pourquoi cet outil existe : quand « les notifications ne marchent pas », il
 * y a quatre maillons possibles — l'abonnement du navigateur, son
 * enregistrement en base, l'envoi depuis le serveur, l'affichage par le
 * service worker. Ce script court-circuite les deux premiers et dit
 * lequel des deux derniers est en cause.
 */
const webpush = require('web-push');
const { Client } = require('pg');

const groupId = process.argv[2];
const publicKey = process.env.VAPID_PUBLIC_KEY;
const privateKey = process.env.VAPID_PRIVATE_KEY;
const subject = process.env.VAPID_SUBJECT || 'mailto:contact@vad-n.fr';

if (!publicKey || !privateKey) {
	console.error('Clés VAPID absentes de l’environnement.');
	process.exit(1);
}

webpush.setVapidDetails(subject, publicKey, privateKey);

(async () => {
	const client = new Client({ connectionString: process.env.DATABASE_URL });
	await client.connect();
	const { rows } = groupId
		? await client.query('SELECT * FROM push_subscriptions WHERE group_id = $1', [groupId])
		: await client.query('SELECT * FROM push_subscriptions');
	await client.end();

	console.log(`${rows.length} abonnement(s) trouvé(s).`);

	for (const row of rows) {
		const payload = JSON.stringify({
			title: 'Ardoise',
			body: 'Notification de test : si vous lisez ceci, tout fonctionne.',
			url: 'https://notreardoise.fr/',
		});
		try {
			await webpush.sendNotification(
				{ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
				payload,
				{ TTL: 60 },
			);
			console.log('OK  ', row.endpoint.slice(0, 60));
		} catch (error) {
			console.log('ECHEC', row.endpoint.slice(0, 60), '→', error.statusCode, error.body || error.message);
		}
	}
})().catch((err) => {
	console.error(err);
	process.exit(1);
});
