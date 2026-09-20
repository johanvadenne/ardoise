import webpush from 'web-push';
import type { PushMessage } from './push-notifications.js';
import type { PushSubscriptionStore } from './push-subscription-store.js';

/**
 * L'envoi réseau des notifications, isolé des règles qui décident de leur
 * contenu (`push-notifications.ts`). Deux raisons : les règles restent
 * testables sans réseau, et l'absence de clés VAPID dégrade proprement au
 * lieu de faire échouer une synchronisation.
 */
export interface PushSender {
  /** Rend le nombre d'appareils réellement touchés — zéro est une réponse, pas un succès. */
  send(groupId: string, messages: readonly PushMessage[]): Promise<number>;
}

export interface VapidConfig {
  readonly publicKey: string;
  readonly privateKey: string;
  /** Exigé par la norme : une adresse joignable en cas d'abus. */
  readonly subject: string;
}

/** Ne fait rien, et le fait sans se plaindre : le cas « pas de clés VAPID ». */
export const noopPushSender: PushSender = {
  async send() {
    return 0;
  },
};

export function createWebPushSender(
  store: PushSubscriptionStore,
  vapid: VapidConfig,
  appUrl: string,
): PushSender {
  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  return {
    async send(groupId, messages) {
      if (messages.length === 0) return 0;

      const subscriptions = await store.listForGroup(groupId);
      if (subscriptions.length === 0) return 0;

      let delivered = 0;

      const byMember = new Map<string, typeof subscriptions>();
      for (const subscription of subscriptions) {
        const list = byMember.get(subscription.memberId) ?? [];
        list.push(subscription);
        byMember.set(subscription.memberId, list);
      }

      await Promise.all(
        messages.flatMap((message) =>
          (byMember.get(message.memberId) ?? []).map(async (subscription) => {
            const payload = JSON.stringify({
              title: message.title,
              body: message.body,
              url: `${appUrl}/groups/${groupId}${message.path}`,
            });

            try {
              await webpush.sendNotification(
                {
                  endpoint: subscription.endpoint,
                  keys: { p256dh: subscription.p256dh, auth: subscription.auth },
                },
                payload,
                { TTL: 60 * 60 * 24 },
              );
              delivered += 1;
            } catch (error) {
              // 404 et 410 : l'abonnement est mort (application désinstallée,
              // navigateur réinitialisé). On l'efface, sinon on le retente à
              // chaque dépense et le service de push finit par nous bloquer.
              const status = (error as { statusCode?: number }).statusCode;
              if (status === 404 || status === 410) {
                await store.remove(subscription.endpoint).catch(() => {});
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
