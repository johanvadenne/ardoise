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
  /** Le récapitulatif de fin de mois (V1.1, lot C) : son solde, ses dépenses, le total du groupe. */
  sendMonthlyRecap(to: string, details: MonthlyRecapDetails): Promise<void>;
  /**
   * La relance de saisie (V1.1, lot C). Un rappel **unique**, neutre, jamais
   * culpabilisant : il constate, il ne reproche pas. Quelqu'un qui n'a rien
   * payé depuis deux semaines n'a rien fait de mal.
   */
  sendEntryReminder(to: string, details: EntryReminderDetails): Promise<void>;
  /**
   * La relance d'appel de fonds (V2, lot B3). Même exigence de neutralité : on
   * constate ce qui reste à verser et à qui, sans jamais dire qui a déjà payé.
   */
  sendFundCallReminder(to: string, details: FundCallReminderDetails): Promise<void>;
}

export interface FundCallReminderDetails {
  readonly groupName: string;
  readonly memberName: string;
  readonly callLabel: string;
  /** À qui verser. */
  readonly collectorName: string;
  readonly outstandingCents: number;
  readonly currency: string;
  readonly dueDate: string;
  readonly unsubscribeUrl: string;
}

export interface MonthlyRecapDetails {
  readonly groupName: string;
  readonly memberName: string;
  /** Le mois concerné, `YYYY-MM`. */
  readonly month: string;
  readonly currency: string;
  /** Positif : on lui doit. Négatif : il doit. */
  readonly balanceCents: number;
  readonly paidCents: number;
  readonly owedCents: number;
  readonly groupTotalCents: number;
  readonly lineCount: number;
  /** Lien de consultation en lecture seule, sans compte ni application. */
  readonly recapUrl: string;
  /** Désinscription en un clic — obligatoire, et jamais enfouie. */
  readonly unsubscribeUrl: string;
}

export interface EntryReminderDetails {
  readonly groupName: string;
  readonly memberName: string;
  /** Depuis combien de jours rien n'a été saisi par cette personne. */
  readonly days: number;
  readonly unsubscribeUrl: string;
}
