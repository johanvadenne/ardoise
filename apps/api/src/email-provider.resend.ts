import type {
  EmailProvider,
  EntryReminderDetails,
  FundCallReminderDetails,
  MonthlyRecapDetails,
  RenewalReminderDetails,
} from './email-provider.js';

export interface ResendConfig {
  readonly apiKey: string;
  readonly fromAddress: string;
}

const PLAN_LABELS: Record<RenewalReminderDetails['plan'], string> = {
  monthly: 'mensuel',
  yearly: 'annuel',
};

function formatEuros(amountCents: number): string {
  return `${(amountCents / 100).toFixed(2).replace('.', ',')} €`;
}

function renderBody(details: RenewalReminderDetails): string {
  const date = new Date(details.currentPeriodEnd).toLocaleDateString('fr-FR');
  return (
    `<p>Bonjour,</p>` +
    `<p>L'abonnement ${PLAN_LABELS[details.plan]} du groupe « ${details.groupName} » sur Ardoise ` +
    `sera renouvelé automatiquement le ${date}, pour ${formatEuros(details.amountCents)}.</p>` +
    `<p>Vous pouvez gérer ou résilier cet abonnement à tout moment depuis la page tarifs du groupe, ` +
    `en un seul geste, sans justificatif à fournir.</p>` +
    `<p>— Ardoise</p>`
  );
}

/**
 * Real Resend integration, using their plain REST API directly (no SDK
 * dependency needed for a single endpoint). Wired but never exercised live
 * in this environment — no Resend account exists yet, same posture as
 * `payment-provider.stripe.ts` with no Stripe account and `sentry.ts` with
 * no DSN. `server.ts` only constructs this when both env vars are present.
 */
export class ResendEmailProvider implements EmailProvider {
  constructor(private readonly config: ResendConfig) {}

  async sendRenewalReminder(to: string, details: RenewalReminderDetails): Promise<void> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.fromAddress,
        to: [to],
        subject: `Ardoise — rappel avant renouvellement de votre abonnement`,
        html: renderBody(details),
      }),
    });

    if (!response.ok) {
      throw new Error(`Resend request failed with status ${response.status}`);
    }
  }

  async sendMonthlyRecap(to: string, details: MonthlyRecapDetails): Promise<void> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.fromAddress,
        to: [to],
        subject: `Ardoise — ${details.groupName}, ${formatMonth(details.month)}`,
        html: renderRecap(details),
        // En-tête standard : les clients mail affichent alors leur propre
        // bouton de désinscription, et les filtres anti-spam cessent de
        // considérer l'envoi comme suspect.
        headers: {
          'List-Unsubscribe': `<${details.unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Resend request failed with status ${response.status}`);
    }
  }

  async sendEntryReminder(to: string, details: EntryReminderDetails): Promise<void> {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.fromAddress,
        to: [to],
        subject: `Ardoise — ${details.groupName}`,
        html:
          `<p>Bonjour ${details.memberName},</p>` +
          `<p>Aucune dépense de votre part n'a été enregistrée dans « ${details.groupName} » ` +
          `depuis ${details.days} jours. Si vous en avez avancé, c'est le moment de les ajouter ` +
          `— sinon, il n'y a rien à faire.</p>` +
          `<p style="font-size:12px;color:#666"><a href="${details.unsubscribeUrl}">Ne plus recevoir ces emails</a></p>`,
        headers: {
          'List-Unsubscribe': `<${details.unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Resend request failed with status ${response.status}`);
    }
  }

  /**
   * La relance d'appel de fonds. Le texte est le lot : il constate ce qui reste
   * à verser et à qui, sans reprocher quoi que ce soit et **sans jamais dire
   * qui a déjà payé** — un rappel qui devient un tableau d'honneur transforme
   * une échéance oubliée en affaire personnelle.
   */
  async sendFundCallReminder(to: string, details: FundCallReminderDetails): Promise<void> {
    const amount = new Intl.NumberFormat('fr-FR', {
      style: 'currency',
      currency: details.currency,
    }).format(details.outstandingCents / 100);

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: this.config.fromAddress,
        to: [to],
        subject: `Ardoise — ${details.callLabel}`,
        html:
          `<p>Bonjour ${details.memberName},</p>` +
          `<p>Pour « ${details.callLabel} » dans « ${details.groupName} », il reste ` +
          `${amount} à verser${details.collectorName ? ` à ${details.collectorName}` : ''}. ` +
          `La date indiquée était le ${details.dueDate}.</p>` +
          `<p>Si c'est déjà fait, demandez simplement que ce soit enregistré dans l'application.</p>` +
          `<p style="font-size:12px;color:#666"><a href="${details.unsubscribeUrl}">Ne plus recevoir ces emails</a></p>`,
        headers: {
          'List-Unsubscribe': `<${details.unsubscribeUrl}>`,
          'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Resend request failed with status ${response.status}`);
    }
  }
}

function formatMonth(month: string): string {
  const [year, monthNumber] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric' }).format(
    new Date(year ?? 1970, (monthNumber ?? 1) - 1, 1),
  );
}

function formatAmount(cents: number, currency: string): string {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency }).format(cents / 100);
}

/**
 * Le corps du récapitulatif. Court par construction : un email de fin de mois
 * qui ne se lit pas en trente secondes ne se lit pas. Le détail complet vit
 * derrière le lien de consultation, pas dans le message.
 */
function renderRecap(details: MonthlyRecapDetails): string {
  const amount = (cents: number) => formatAmount(cents, details.currency);
  const verdict =
    details.balanceCents === 0
      ? `Vous êtes à jour.`
      : details.balanceCents > 0
        ? `On vous doit <strong>${amount(details.balanceCents)}</strong>.`
        : `Vous devez <strong>${amount(-details.balanceCents)}</strong>.`;

  return (
    `<p>Bonjour ${details.memberName},</p>` +
    `<p>Le mois de ${formatMonth(details.month)} vient d'être clôturé dans « ${details.groupName} ».</p>` +
    `<p>${verdict}</p>` +
    `<ul>` +
    `<li>Vous avez avancé ${amount(details.paidCents)}</li>` +
    `<li>Votre part du mois : ${amount(details.owedCents)}</li>` +
    `<li>Total dépensé par le groupe : ${amount(details.groupTotalCents)} sur ${details.lineCount} ligne(s) vous concernant</li>` +
    `</ul>` +
    `<p><a href="${details.recapUrl}">Voir le détail</a> — sans compte et sans rien installer.</p>` +
    `<p style="font-size:12px;color:#666">` +
    `<a href="${details.unsubscribeUrl}">Ne plus recevoir ces emails</a>` +
    `</p>`
  );
}
