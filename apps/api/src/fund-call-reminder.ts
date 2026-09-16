import { computeProjections, membersOwing, overdueFundCalls, wantsNotification } from '@zero/core';
import type { EmailProvider } from './email-provider.js';
import type { EventStore } from './event-store.js';
import type { MemberEmailStore } from './member-email-store.js';
import { toDomainEvent } from './wire.js';

export interface FundCallReminderDeps {
  readonly eventStore: EventStore;
  readonly memberEmailStore: MemberEmailStore;
  readonly emailProvider: EmailProvider | null;
  readonly publicAppUrl: string;
}

/**
 * Relances d'appel de fonds (V2, lot B3) : prévenir ceux qui n'ont pas versé
 * leur part après l'échéance.
 *
 * La feuille de route dit « relances automatiques **et neutres** », et les deux
 * mots comptent autant l'un que l'autre.
 *
 * *Neutres* : le message constate qu'il reste une somme à verser et rappelle à
 * qui. Il ne reproche rien, ne compare personne aux autres, et ne dit surtout
 * pas qui a déjà payé — transformer un rappel en tableau d'honneur est le plus
 * sûr moyen de faire d'une échéance oubliée une affaire personnelle.
 *
 * *Automatiques, mais pas quotidiennes* : comme `sendEntryReminders`, le job
 * n'agit qu'un seul jour de la semaine. Relancer tous les jours jusqu'à ce que
 * la personne cède n'est pas un rappel, c'est du harcèlement — et le jour fixe
 * rend l'envoi idempotent sans persister de drapeau « déjà relancé ».
 */
export async function sendFundCallReminders(
  deps: FundCallReminderDeps,
  today: Date = new Date(),
): Promise<{ groupId: string; memberId: string; fundCallId: string }[]> {
  if (!deps.emailProvider) return [];
  // 1 = lundi. Un seul jour, donc une relance par semaine au maximum.
  if (today.getDay() !== 1) return [];

  const date = today.toISOString().slice(0, 10);
  const sent: { groupId: string; memberId: string; fundCallId: string }[] = [];

  for (const groupId of await deps.eventStore.listGroupIds()) {
    const recipients = await deps.memberEmailStore.listForGroup(groupId);
    if (recipients.length === 0) continue;

    const stored = await deps.eventStore.listAll(groupId);
    const projections = computeProjections(stored.map(toDomainEvent));
    const group = [...projections.groups.values()][0];
    if (!group) continue;

    for (const call of overdueFundCalls(projections.fundCalls.values(), date)) {
      for (const state of membersOwing(call)) {
        // L'encaisseur ne se relance pas lui-même.
        if (state.memberId === call.collectorId) continue;

        const recipient = recipients.find((r) => r.memberId === state.memberId);
        if (!recipient) continue;

        const member = projections.members.get(state.memberId);
        // Une relance est une relance, pas une clôture : elle relève de
        // `nudge`. Quelqu'un qui a réglé « clôtures et soldes uniquement » a
        // dit vouloir qu'on ne le sollicite pas, et ça vaut ici aussi.
        if (!member || !wantsNotification(member, 'nudge')) continue;

        await deps.emailProvider.sendFundCallReminder(recipient.email, {
          groupName: group.name,
          memberName: member.name,
          callLabel: call.label,
          collectorName: projections.members.get(call.collectorId)?.name ?? '',
          outstandingCents: state.outstanding,
          currency: group.currency,
          dueDate: call.dueDate,
          unsubscribeUrl: `${deps.publicAppUrl}/recap/${recipient.token}?desinscription=1`,
        });
        sent.push({ groupId, memberId: state.memberId, fundCallId: call.fundCallId });
      }
    }
  }

  return sent;
}
