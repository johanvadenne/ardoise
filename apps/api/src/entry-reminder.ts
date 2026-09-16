import { computeProjections, membersInactiveSince } from '@zero/core';
import type { EmailProvider } from './email-provider.js';
import type { EventStore } from './event-store.js';
import type { MemberEmailStore } from './member-email-store.js';
import { toDomainEvent } from './wire.js';

export interface EntryReminderDeps {
  readonly eventStore: EventStore;
  readonly memberEmailStore: MemberEmailStore;
  readonly emailProvider: EmailProvider | null;
  readonly publicAppUrl: string;
}

/**
 * Relance de saisie (V1.1, lot C) : prévenir les membres qui n'ont rien
 * enregistré depuis deux semaines.
 *
 * Deux garde-fous que la feuille de route impose et qui sont faciles à perdre
 * de vue :
 *
 *  - **Rappel unique.** Le job tourne un jour de la semaine et un seul (lundi
 *    par défaut). Sans ça, quelqu'un d'inactif recevrait le même message tous
 *    les jours jusqu'à ce qu'il cède — ce qui est du harcèlement, pas un
 *    rappel. Le choix d'un jour fixe rend l'envoi idempotent sans avoir à
 *    persister un drapeau « déjà relancé », exactement comme
 *    `isRenewalReminderDue` pour l'abonnement.
 *  - **Désactivable par le membre lui-même**, via son niveau de notification :
 *    `membersInactiveSince` écarte déjà quiconque n'a pas demandé « tout ».
 */
export async function sendEntryReminders(
  deps: EntryReminderDeps,
  today: Date = new Date(),
  inactivityDays = 14,
): Promise<{ groupId: string; memberId: string }[]> {
  if (!deps.emailProvider) return [];
  // 1 = lundi. Un seul jour de la semaine, donc un seul envoi par personne et
  // par semaine au maximum.
  if (today.getDay() !== 1) return [];

  const date = today.toISOString().slice(0, 10);
  const sent: { groupId: string; memberId: string }[] = [];

  for (const groupId of await deps.eventStore.listGroupIds()) {
    const recipients = await deps.memberEmailStore.listForGroup(groupId);
    if (recipients.length === 0) continue;

    const stored = await deps.eventStore.listAll(groupId);
    const projections = computeProjections(stored.map(toDomainEvent));
    const group = [...projections.groups.values()][0];
    if (!group) continue;

    const inactive = membersInactiveSince(projections, date, inactivityDays);
    const inactiveIds = new Set(inactive.map((member) => member.memberId));

    for (const recipient of recipients) {
      if (!inactiveIds.has(recipient.memberId)) continue;
      const member = projections.members.get(recipient.memberId);
      if (!member) continue;

      await deps.emailProvider.sendEntryReminder(recipient.email, {
        groupName: group.name,
        memberName: member.name,
        days: inactivityDays,
        unsubscribeUrl: `${deps.publicAppUrl}/recap/${recipient.token}?desinscription=1`,
      });
      sent.push({ groupId, memberId: recipient.memberId });
    }
  }

  return sent;
}
