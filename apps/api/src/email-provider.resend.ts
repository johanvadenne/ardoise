import type { EmailProvider, RenewalReminderDetails } from './email-provider.js';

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
    `<p>L'abonnement ${PLAN_LABELS[details.plan]} du groupe « ${details.groupName} » sur Zéro ` +
    `sera renouvelé automatiquement le ${date}, pour ${formatEuros(details.amountCents)}.</p>` +
    `<p>Vous pouvez gérer ou résilier cet abonnement à tout moment depuis la page tarifs du groupe, ` +
    `en un seul geste, sans justificatif à fournir.</p>` +
    `<p>— Zéro</p>`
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
        subject: `Zéro — rappel avant renouvellement de votre abonnement`,
        html: renderBody(details),
      }),
    });

    if (!response.ok) {
      throw new Error(`Resend request failed with status ${response.status}`);
    }
  }
}
