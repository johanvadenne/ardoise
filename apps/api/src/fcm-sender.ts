import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import type { FcmTokenStore } from './fcm-token-store.js';
import type { PushSender } from './push-sender.js';

/**
 * L'envoi par Firebase Cloud Messaging, pour l'application Android
 * (Capacitor) — voir `push-sender.ts` pour le même envoi en Web Push, côté
 * navigateur. Les deux implémentent `PushSender` et se combinent avec
 * `combinePushSenders`, ci-dessous.
 *
 * Pourquoi un second transport : une WebView Android n'expose pas l'API Push
 * du navigateur (`PushManager`), contrairement à Chrome — c'est précisément
 * ce qui a rendu la TWA peu fiable pour les notifications. FCM parle
 * directement au système, en dehors du navigateur.
 */
export interface FirebaseServiceAccount {
  readonly projectId: string;
  readonly clientEmail: string;
  readonly privateKey: string;
}

/**
 * Lit le compte de service depuis sa forme JSON telle que Firebase la
 * distribue au téléchargement — pour ne pas faire recopier les trois champs
 * à la main dans les variables d'environnement.
 */
export function parseServiceAccountJson(json: string): FirebaseServiceAccount {
  const parsed: unknown = JSON.parse(json);
  const obj = parsed as Record<string, unknown>;
  const projectId = obj['project_id'];
  const clientEmail = obj['client_email'];
  const privateKey = obj['private_key'];
  if (
    typeof projectId !== 'string' ||
    typeof clientEmail !== 'string' ||
    typeof privateKey !== 'string'
  ) {
    throw new Error('Compte de service Firebase invalide : project_id, client_email ou private_key manquant.');
  }
  return { projectId, clientEmail, privateKey };
}

function getOrInitApp(account: FirebaseServiceAccount): App {
  // Un seul `initializeApp` par process : un second appel avec le même nom
  // par défaut lève une exception plutôt que de rendre l'app existante.
  const existing = getApps();
  if (existing.length > 0) return existing[0] as App;
  return initializeApp({
    credential: cert({
      projectId: account.projectId,
      clientEmail: account.clientEmail,
      privateKey: account.privateKey,
    }),
  });
}

export function createFcmSender(
  store: FcmTokenStore,
  account: FirebaseServiceAccount,
  appUrl: string,
  messaging: Messaging = getMessaging(getOrInitApp(account)),
): PushSender {
  return {
    async send(groupId, messages) {
      if (messages.length === 0) return 0;

      const tokens = await store.listForGroup(groupId);
      if (tokens.length === 0) return 0;

      const byMember = new Map<string, typeof tokens>();
      for (const token of tokens) {
        const list = byMember.get(token.memberId) ?? [];
        list.push(token);
        byMember.set(token.memberId, list);
      }

      let delivered = 0;

      await Promise.all(
        messages.flatMap((message) =>
          (byMember.get(message.memberId) ?? []).map(async (record) => {
            try {
              await messaging.send({
                token: record.token,
                notification: { title: message.title, body: message.body },
                data: { url: `${appUrl}/groups/${groupId}${message.path}` },
                // Pas de `channelId` explicite : un canal qui n'existe pas
                // encore sur l'appareil ferait tomber la notification sans
                // erreur nulle part — précisément le genre de panne muette
                // déjà vécu avec la TWA. Le SDK Firebase crée et utilise son
                // propre canal par défaut, garanti présent.
              });
              delivered += 1;
            } catch (error) {
              // Jeton périmé (application désinstallée, données effacées) :
              // Firebase répond `messaging/registration-token-not-registered`.
              // On le retire, sinon on le retente à chaque dépense jusqu'à
              // ce que Google bloque le serveur.
              const code = (error as { code?: string }).code;
              if (code === 'messaging/registration-token-not-registered') {
                await store.remove(record.token).catch(() => {});
              }
              // Toute autre erreur est avalée : une notification manquée ne
              // doit jamais faire échouer l'enregistrement d'une dépense.
            }
          }),
        ),
      );

      return delivered;
    },
  };
}

/**
 * Additionne deux transports sous une seule interface `PushSender` : l'appel
 * qui déclenche l'envoi (`push-notifications.ts` → route `/push-test`, et la
 * synchronisation) n'a pas à savoir combien de canaux existent, ni lesquels
 * sont configurés.
 */
export function combinePushSenders(senders: readonly PushSender[]): PushSender {
  return {
    async send(groupId, messages) {
      const counts = await Promise.all(senders.map((sender) => sender.send(groupId, messages)));
      return counts.reduce((total, count) => total + count, 0);
    },
  };
}
