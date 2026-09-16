import { computeBalances, computeMonthlyRecap, computeProjections, wantsNotification } from '@zero/core';
import type { EmailProvider } from './email-provider.js';
import type { EventStore } from './event-store.js';
import type { MemberEmailStore } from './member-email-store.js';
import { toDomainEvent } from './wire.js';

export interface RecapMailerDeps {
  readonly eventStore: EventStore;
  readonly memberEmailStore: MemberEmailStore;
  readonly emailProvider: EmailProvider | null;
  readonly publicAppUrl: string;
}

/**
 * Envoie le récapitulatif de fin de mois à chaque membre qui a rattaché une
 * adresse et qui accepte de le recevoir (V1.1, lot C).
 *
 * Orchestration seule : le contenu est calculé par `computeMonthlyRecap` dans
 * `@zero/core`, où il est testé sans réseau ni base de données.
 */
export async function sendClosureRecaps(
  deps: RecapMailerDeps,
  groupId: string,
  month: string,
): Promise<void> {
  // Pas de fournisseur d'email configuré : il n'y a rien à faire, et ce n'est
  // pas une erreur. Même posture que Stripe absent.
  if (!deps.emailProvider) return;

  const recipients = await deps.memberEmailStore.listForGroup(groupId);
  if (recipients.length === 0) return;

  const stored = await deps.eventStore.listAll(groupId);
  const events = stored.map(toDomainEvent);
  const projections = computeProjections(events);
  const balances = computeBalances(events);

  const group = [...projections.groups.values()][0];
  if (!group) return;

  for (const recipient of recipients) {
    const member = projections.members.get(recipient.memberId);
    // Le niveau `none` ne laisse rien passer, et `closures` laisse passer
    // précisément ceci.
    if (!member || !wantsNotification(member, 'recap')) continue;

    const recap = computeMonthlyRecap(projections, balances, recipient.memberId, month);
    if (!recap) continue;

    await deps.emailProvider.sendMonthlyRecap(recipient.email, {
      groupName: group.name,
      memberName: recap.memberName,
      month,
      currency: group.currency,
      balanceCents: recap.balance,
      paidCents: recap.paid,
      owedCents: recap.owed,
      groupTotalCents: recap.groupTotal,
      lineCount: recap.lines.length,
      recapUrl: `${deps.publicAppUrl}/recap/${recipient.token}`,
      unsubscribeUrl: `${deps.publicAppUrl}/recap/${recipient.token}?desinscription=1`,
    });
  }
}
