/*
 * Envoie une notification de test directement à un jeton FCM, sans passer
 * par `fcm-sender.ts` — qui avale volontairement la plupart des erreurs
 * d'envoi (une notification manquée ne doit jamais faire échouer
 * l'enregistrement d'une dépense). Utile pour le diagnostic, jamais en
 * production : ici on veut justement voir l'erreur brute de Firebase.
 *
 * À lancer DANS le conteneur api, qui a `firebase-admin` et les identifiants :
 *   docker compose exec -T api node /repo/infra/tester-notification-fcm.cjs <token>
 * Sans argument, envoie au jeton le plus récemment enregistré en base.
 */
const { initializeApp, cert } = require('firebase-admin/app');
const { getMessaging } = require('firebase-admin/messaging');
const { Client } = require('pg');

(async () => {
	const raw = process.env.FCM_SERVICE_ACCOUNT_JSON;
	if (!raw) {
		console.error('FCM_SERVICE_ACCOUNT_JSON absent de l’environnement.');
		process.exit(1);
	}
	const account = JSON.parse(raw);

	let token = process.argv[2];
	if (!token) {
		const client = new Client({ connectionString: process.env.DATABASE_URL });
		await client.connect();
		const { rows } = await client.query(
			'SELECT token FROM fcm_tokens ORDER BY created_at DESC LIMIT 1',
		);
		await client.end();
		if (rows.length === 0) {
			console.error('Aucun jeton FCM en base.');
			process.exit(1);
		}
		token = rows[0].token;
		console.log('Jeton le plus récent utilisé :', token.slice(0, 20) + '…');
	}

	initializeApp({
		credential: cert({
			projectId: account.project_id,
			clientEmail: account.client_email,
			privateKey: account.private_key,
		}),
	});

	try {
		const id = await getMessaging().send({
			token,
			notification: {
				title: 'Ardoise — diagnostic',
				body: 'Si vous lisez ceci, l’envoi direct via Firebase fonctionne.',
			},
			data: { url: 'https://notreardoise.fr/' },
		});
		console.log('OK — message accepté par Firebase, id :', id);
	} catch (error) {
		console.error('ECHEC — Firebase a refusé l’envoi :');
		console.error('  code   :', error.code);
		console.error('  message:', error.message);
		if (error.errorInfo) console.error('  détail :', JSON.stringify(error.errorInfo, null, 2));
		process.exit(1);
	}
})().catch((err) => {
	console.error(err);
	process.exit(1);
});
