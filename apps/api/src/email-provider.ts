export interface RenewalReminderDetails {
  readonly groupName: string;
  readonly plan: 'monthly' | 'yearly';
  readonly amountCents: number;
  readonly currentPeriodEnd: string;
}

/**
 * Ports-and-adapters boundary around outbound email, same reasoning as
 * `PaymentProvider`: routes and jobs depend only on this interface, never
 * on a specific email vendor's SDK or network being reachable.
 */
export interface EmailProvider {
  sendRenewalReminder(to: string, details: RenewalReminderDetails): Promise<void>;
}
