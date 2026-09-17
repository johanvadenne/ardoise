import { formatMinorUnits, type Projections } from '@zero/core';
import type { IncomingEvent } from './wire.js';

/**
 * Ce qu'une notification du téléphone dit, et à qui.
 *
 * Fonction **pure** : elle prend les événements qu'un appareil vient de
 * pousser et l'état du groupe, et rend la liste des messages à envoyer. Tout
 * l'envoi réseau vit ailleurs, ce qui rend les règles testables sans service
 * de push ni navigateur.
 *
 * Trois règles portent le reste :
 *
 * 1. **On ne se prévient jamais soi-même.** Recevoir « Vous avez ajouté une
 *    dépense » une seconde après l'avoir ajoutée est du bruit pur.
 * 2. **« Rien » veut dire rien.** Le niveau de notification choisi par chacun
 *    vaut pour le téléphone comme pour l'email, sans exception. « Clôtures
 *    uniquement » exclut donc l'activité courante.
 * 3. **Un remboursement ne prévient que celui qui le reçoit.** Celui qui paie
 *    sait déjà qu'il vient de payer, et les autres n'ont pas à connaître les
 *    règlements entre deux personnes.
 */
export interface PushMessage {
  readonly memberId: string;
  readonly title: string;
  readonly body: string;
  /** Où mène le clic, relatif à la racine du groupe. */
  readonly path: string;
}

export function planPushMessages(
  events: readonly IncomingEvent[],
  projections: Projections,
  actorMemberId: string | null,
): PushMessage[] {
  const messages: PushMessage[] = [];
  const currency = [...projections.groups.values()][0]?.currency ?? 'EUR';

  const nameOf = (memberId: string): string =>
    projections.members.get(memberId)?.name ?? 'Quelqu’un';

  // Absence de réglage = « all », comme pour les emails : c'était le
  // comportement avant que le réglage existe, et personne ne l'a refusé.
  const wantsActivity = (memberId: string): boolean => {
    const member = projections.members.get(memberId);
    if (!member || member.removed) return false;
    return (member.notificationLevel ?? 'all') === 'all';
  };

  // `formatMinorUnits` rend « 45.50 » : un point décimal, parce que le cœur
  // produit une valeur, pas une phrase. Une notification est du texte lu par
  // quelqu'un, en français : la virgule et le symbole de devise s'imposent.
  const money = (amount: unknown): string => {
    if (typeof amount !== 'number') return '';
    const plain = formatMinorUnits(amount, currency);
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(Number(plain));
  };

  for (const event of events) {
    if (event.type === 'expense.created') {
      // `label` et `amount` existent dans les trois versions du payload : on
      // ne lit que ce qui est commun, sans avoir à savoir laquelle est là.
      const payload = event.payload as { label?: string; amount?: number };
      const amount = money(payload.amount);
      const author = actorMemberId ? nameOf(actorMemberId) : 'Quelqu’un';

      for (const member of projections.members.values()) {
        if (member.memberId === actorMemberId) continue;
        if (!wantsActivity(member.memberId)) continue;
        messages.push({
          memberId: member.memberId,
          title: `${author} a ajouté une dépense`,
          body: [payload.label, amount].filter(Boolean).join(' · ') || 'Nouvelle dépense',
          path: '/expenses',
        });
      }
    }

    if (event.type === 'settlement.created') {
      const payload = event.payload as {
        fromMemberId?: string;
        toMemberId?: string;
        amount?: number;
      };
      const to = payload.toMemberId;
      if (!to || to === actorMemberId) continue;
      if (!wantsActivity(to)) continue;
      messages.push({
        memberId: to,
        title: 'Vous avez été remboursé',
        body: `${payload.fromMemberId ? nameOf(payload.fromMemberId) : 'Quelqu’un'} vous a remboursé ${money(payload.amount)}`.trim(),
        path: '',
      });
    }
  }

  return messages;
}
