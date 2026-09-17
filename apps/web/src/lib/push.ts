/**
 * Les notifications du téléphone, côté client.
 *
 * Trois choses doivent être vraies pour qu'elles marchent, et chacune peut
 * manquer séparément : le navigateur doit savoir les faire, la personne doit
 * les avoir autorisées, et le serveur doit avoir une clé publique VAPID à
 * proposer. On distingue donc les trois plutôt que de rendre un booléen qui
 * ne dirait pas quoi faire ensuite.
 */

export type PushState =
	/** Le navigateur ne sait pas : rien à proposer. */
	| 'unsupported'
	/** Possible, pas encore demandé. */
	| 'available'
	/** En place sur cet appareil. */
	| 'enabled'
	/** Refusé une fois : le navigateur ne redemandera plus, il faut passer par ses réglages. */
	| 'denied';

export function isPushSupported(): boolean {
	return (
		typeof window !== 'undefined' &&
		'serviceWorker' in navigator &&
		'PushManager' in window &&
		'Notification' in window
	);
}

/**
 * La clé publique VAPID arrive en base64url et doit être passée en octets.
 * Sans cette conversion, `subscribe()` échoue avec une erreur qui ne dit rien
 * de ce qui manque.
 */
function urlBase64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
	const padding = '='.repeat((4 - (base64.length % 4)) % 4);
	const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
	const raw = atob(normalized);
	// `ArrayBuffer` explicite : `subscribe()` refuse un `Uint8Array` adossé à
	// un `SharedArrayBuffer`, que le type par défaut autorise.
	const output = new Uint8Array(new ArrayBuffer(raw.length));
	for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
	return output;
}

export async function currentPushState(): Promise<PushState> {
	if (!isPushSupported()) return 'unsupported';
	if (Notification.permission === 'denied') return 'denied';

	const registration = await navigator.serviceWorker.getRegistration();
	const subscription = await registration?.pushManager.getSubscription();
	if (subscription) return 'enabled';

	return 'available';
}

export interface PushSubscriptionPayload {
	readonly endpoint: string;
	readonly keys: { readonly p256dh: string; readonly auth: string };
}

function toPayload(subscription: PushSubscription): PushSubscriptionPayload {
	const json = subscription.toJSON();
	return {
		endpoint: subscription.endpoint,
		keys: {
			p256dh: json.keys?.p256dh ?? '',
			auth: json.keys?.auth ?? '',
		},
	};
}

/**
 * Demande l'autorisation puis s'abonne. Rend l'abonnement à transmettre au
 * serveur, ou `null` si la personne a refusé — un refus n'est pas une erreur.
 */
export async function enablePush(vapidPublicKey: string): Promise<PushSubscriptionPayload | null> {
	if (!isPushSupported()) return null;

	const permission = await Notification.requestPermission();
	if (permission !== 'granted') return null;

	const registration = await navigator.serviceWorker.ready;
	const existing = await registration.pushManager.getSubscription();
	if (existing) return toPayload(existing);

	const subscription = await registration.pushManager.subscribe({
		// Chrome l'exige : pas de notification silencieuse, chaque envoi doit
		// être visible. C'est aussi la seule chose honnête à faire.
		userVisibleOnly: true,
		applicationServerKey: urlBase64ToBytes(vapidPublicKey),
	});
	return toPayload(subscription);
}

/** Se désabonne sur cet appareil. Rend l'endpoint retiré, pour le dire au serveur. */
export async function disablePush(): Promise<string | null> {
	if (!isPushSupported()) return null;
	const registration = await navigator.serviceWorker.getRegistration();
	const subscription = await registration?.pushManager.getSubscription();
	if (!subscription) return null;
	const { endpoint } = subscription;
	await subscription.unsubscribe();
	return endpoint;
}

/**
 * Active les notifications sans rien demander à l'écran, quand c'est possible.
 *
 * Appelée à l'ouverture d'un groupe. Trois cas, et un seul déclenche une
 * question :
 *
 * - autorisation **déjà donnée** : on se réabonne en silence. C'est le cas
 *   d'un second groupe, ou d'un abonnement perdu après un vidage de cache.
 * - autorisation **jamais demandée** : on la demande, **une seule fois**. Un
 *   refus retenu par le navigateur est très difficile à défaire, donc on ne
 *   redemande pas à chaque ouverture.
 * - autorisation refusée, ou navigateur incapable : on ne fait rien.
 *
 * Rend l'abonnement à transmettre au serveur, ou `null` s'il n'y a rien à
 * faire. Ne lève jamais : une notification est un confort, pas une fonction
 * dont l'échec doit empêcher d'ouvrir un groupe.
 */
const ASKED_KEY = 'ardoise.push.asked';

export async function autoEnablePush(
	vapidPublicKey: string,
): Promise<PushSubscriptionPayload | null> {
	try {
		if (!isPushSupported() || !vapidPublicKey) return null;
		if (Notification.permission === 'denied') return null;

		const registration = await navigator.serviceWorker.ready;
		const existing = await registration.pushManager.getSubscription();
		if (existing) return toPayload(existing);

		if (Notification.permission === 'default') {
			if (localStorage.getItem(ASKED_KEY) === '1') return null;
			localStorage.setItem(ASKED_KEY, '1');
		}

		return await enablePush(vapidPublicKey);
	} catch {
		return null;
	}
}
