import type {
  EmailProvider,
  EntryReminderDetails,
  FundCallReminderDetails,
  MonthlyRecapDetails,
  RenewalReminderDetails,
} from './email-provider.js';

export interface SentEmail {
  readonly to: string;
  readonly details: RenewalReminderDetails;
}

export interface SentRecap {
  readonly to: string;
  readonly details: MonthlyRecapDetails;
}

export interface SentReminder {
  readonly to: string;
  readonly details: EntryReminderDetails;
}

/** A fake email sender for tests and the in-memory dev server: no network call, no real account. */
export class InMemoryEmailProvider implements EmailProvider {
  public readonly sent: SentEmail[] = [];
  public readonly recaps: SentRecap[] = [];
  public readonly reminders: SentReminder[] = [];

  async sendRenewalReminder(to: string, details: RenewalReminderDetails): Promise<void> {
    this.sent.push({ to, details });
  }

  readonly fundCallReminders: { to: string; details: FundCallReminderDetails }[] = [];

  async sendMonthlyRecap(to: string, details: MonthlyRecapDetails): Promise<void> {
    this.recaps.push({ to, details });
  }

  async sendEntryReminder(to: string, details: EntryReminderDetails): Promise<void> {
    this.reminders.push({ to, details });
  }

  async sendFundCallReminder(to: string, details: FundCallReminderDetails): Promise<void> {
    this.fundCallReminders.push({ to, details });
  }
}
