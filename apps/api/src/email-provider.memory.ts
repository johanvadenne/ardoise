import type { EmailProvider, RenewalReminderDetails } from './email-provider.js';

export interface SentEmail {
  readonly to: string;
  readonly details: RenewalReminderDetails;
}

/** A fake email sender for tests and the in-memory dev server: no network call, no real account. */
export class InMemoryEmailProvider implements EmailProvider {
  public readonly sent: SentEmail[] = [];

  async sendRenewalReminder(to: string, details: RenewalReminderDetails): Promise<void> {
    this.sent.push({ to, details });
  }
}
