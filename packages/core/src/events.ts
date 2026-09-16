import type { ForeignAmount } from './exchange.js';
import type { Money } from './money.js';
import type { ContributionKind, MileageDetail } from './contribution.js';
import type { MemberRole } from './roles.js';
import type { MemberId, SplitInput } from './split.js';

/**
 * Once published, an event type's payload shape is never changed or removed.
 * Evolutions add a new event type, or a new optional field guarded by `v`.
 */
export interface GroupCreatedPayload {
  readonly v: 1;
  readonly groupId: string;
  readonly name: string;
  readonly currency: string;
  /**
   * Le type de groupe : coloc, vacances, cagnotte… (V2.1).
   *
   * **Une étiquette, et rien de plus.** Elle sert à s'y retrouver entre
   * plusieurs groupes ; elle ne change aucun calcul, ne masque aucun écran et
   * n'active aucune règle. Champ optionnel : les groupes créés avant lui n'en
   * ont pas, et c'est très bien.
   */
  readonly kind?: string | undefined;
}

/** A partial update: only the fields present are changed. */
export interface GroupUpdatedPayload {
  readonly v: 1;
  readonly groupId: string;
  readonly name?: string | undefined;
  readonly defaultSplitProfileId?: string | undefined;
  /**
   * Afficher les prêts fondus dans le solde net (V1.2, lot C, règle 4).
   *
   * **Désactivé par défaut, et ça n'est pas négociable** : découvrir un
   * dépannage de 200 € mélangé aux courses du mois rend le solde
   * inexploitable. Champ optionnel, donc absent des événements écrits avant
   * lui — absent vaut `false`.
   */
  readonly mergeLoansIntoBalance?: boolean | undefined;
  /**
   * Le barème kilométrique du groupe, en centimes par kilomètre (V2, lot B4).
   *
   * Champ optionnel, comme celui du dessus : absent des événements écrits avant
   * lui, et absent vaut `DEFAULT_MILEAGE_RATE_CENTS`. Le changer ne réécrit
   * aucune contribution passée — chacune fige le barème qu'on lui a appliqué.
   */
  readonly mileageRateCents?: number | undefined;
  /** Le type de groupe, corrigeable après coup. Voir `GroupCreatedPayload.kind`. */
  readonly kind?: string | undefined;
}

/** Une catégorie de dépense propre au groupe (V2.1). */
export interface CustomCategory {
  /** Identifiant stable, minuscule et sans accent. C'est lui qui est stocké sur une dépense. */
  readonly id: string;
  readonly emoji: string;
  readonly label: string;
}

/**
 * Les catégories du groupe (V2.1) : celles qu'il ajoute, celles qu'il écarte.
 *
 * **Désactiver n'efface rien.** Une catégorie retirée de la liste reste lisible
 * sur les dépenses qui la portent : le journal ne se réécrit pas, et une
 * dépense ne doit pas perdre son étiquette parce que le groupe a changé d'avis.
 * Elle disparaît seulement du sélecteur.
 *
 * L'événement remplace la configuration **entière** plutôt que d'exprimer un
 * ajout ou un retrait. Une liste complète se relit d'un coup d'œil ; une suite
 * d'ajouts et de retraits ne se comprend qu'en la rejouant dans sa tête.
 */
export interface GroupCategoriesUpdatedPayload {
  readonly v: 1;
  readonly groupId: string;
  readonly custom: readonly CustomCategory[];
  /** Les identifiants du catalogue de base que ce groupe ne veut pas voir. */
  readonly disabled: readonly string[];
}

export interface MemberUpdatedPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  readonly name: string;
}

export interface DeviceLinkedPayload {
  readonly v: 1;
  readonly deviceId: string;
  readonly memberId: MemberId;
}

export interface ExpenseCreatedPayload {
  readonly v: 1;
  readonly expenseId: string;
  readonly label: string;
  /** Calendar date the expense applies to, `YYYY-MM-DD` — not the event's own timestamp. */
  readonly date: string;
  readonly payerId: MemberId;
  readonly amount: Money;
  /** The computed ventilation, stored once and never recalculated. */
  readonly shares: ReadonlyMap<MemberId, Money>;
  /** First to go if the schedule slips (section 3 of the roadmap). */
  readonly category?: string | undefined;
  /** Set when this expense confirms a variable-amount recurring template for the month. */
  readonly recurringId?: string | undefined;
}

/**
 * Version 2 : une dépense peut être **avancée par plusieurs personnes**
 * (V1.2, lot A). Le resto à 180 € où l'un met 120 € en carte et l'autre
 * complète 60 € en espèces n'avait, jusqu'ici, aucune représentation juste —
 * il fallait inventer deux dépenses, ce qui cassait la lecture et empêchait
 * d'attacher un seul justificatif.
 *
 * **La v1 n'est pas remplacée, elle continue d'exister et de se rejouer, pour
 * toujours.** Une dépense v1 vaut exactement une dépense v2 dont l'unique
 * avance couvre 100 % du montant : la « migration » est une lecture, jamais une
 * réécriture du journal. Voir `normalizeExpense` dans `expense.ts`.
 */
export interface ExpenseCreatedPayloadV2 {
  readonly v: 2;
  readonly expenseId: string;
  readonly label: string;
  readonly date: string;
  /**
   * Qui a sorti combien. La somme vaut **exactement** `amount` — c'est
   * l'invariant que la saisie contrôle et que le rejeu revérifie.
   *
   * Totalement indépendant de `shares` : on peut avancer sans rien porter, et
   * porter sans rien avancer.
   */
  readonly payers: ReadonlyMap<MemberId, Money>;
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly category?: string | undefined;
  readonly recurringId?: string | undefined;
}

/**
 * Version 3 : la dépense a été **payée dans une autre devise que celle du
 * groupe** (V2, lot B2). Le week-end à Londres réglé en livres, la coloc
 * genevoise dont une facture arrive en francs.
 *
 * `amount`, `payers` et `shares` restent **dans la devise du groupe**, déjà
 * convertis. Ce n'est pas un détail d'implémentation mais la décision centrale
 * du lot : les soldes continuent de se calculer sur des entiers d'une seule
 * devise, leur somme reste nulle, et `computeBalances` n'a pas une ligne à
 * changer. Convertir des parts déjà réparties aurait créé un arrondi par
 * membre à chaque lecture.
 *
 * `original` conserve ce qui a réellement été payé, et le taux appliqué ce
 * jour-là. **Ce taux est figé pour toujours** : relire une dépense de mars en
 * décembre donne le même solde qu'en mars.
 *
 * Une dépense dans la devise du groupe reste une v2 : on ne passe en v3 que
 * quand il y a vraiment une conversion à raconter.
 */
export interface ExpenseCreatedPayloadV3 {
  readonly v: 3;
  readonly expenseId: string;
  readonly label: string;
  readonly date: string;
  readonly payers: ReadonlyMap<MemberId, Money>;
  /** Montant **dans la devise du groupe**, converti une fois pour toutes. */
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly category?: string | undefined;
  readonly recurringId?: string | undefined;
  /** La dépense telle qu'elle a eu lieu, avant conversion. */
  readonly original: ForeignAmount;
}

export type AnyExpenseCreatedPayload =
  | ExpenseCreatedPayload
  | ExpenseCreatedPayloadV2
  | ExpenseCreatedPayloadV3;

export interface ExpenseUpdatedPayload {
  readonly v: 1;
  readonly expenseId: string;
  readonly label: string;
  readonly date: string;
  readonly payerId: MemberId;
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly category?: string | undefined;
  readonly recurringId?: string | undefined;
}

/** Même évolution que `ExpenseCreatedPayloadV2`, pour la modification. */
export interface ExpenseUpdatedPayloadV2 {
  readonly v: 2;
  readonly expenseId: string;
  readonly label: string;
  readonly date: string;
  readonly payers: ReadonlyMap<MemberId, Money>;
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly category?: string | undefined;
  readonly recurringId?: string | undefined;
}

/**
 * Même évolution que `ExpenseCreatedPayloadV3`, pour la modification.
 *
 * Point de vigilance du lot : corriger le libellé d'une dépense en livres un
 * mois plus tard réémet `original` **tel quel**, avec son taux d'origine. Aller
 * rechercher le taux du jour à chaque modification ferait bouger un solde
 * qu'on ne pensait pas toucher.
 */
export interface ExpenseUpdatedPayloadV3 {
  readonly v: 3;
  readonly expenseId: string;
  readonly label: string;
  readonly date: string;
  readonly payers: ReadonlyMap<MemberId, Money>;
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly category?: string | undefined;
  readonly recurringId?: string | undefined;
  readonly original: ForeignAmount;
}

export type AnyExpenseUpdatedPayload =
  | ExpenseUpdatedPayload
  | ExpenseUpdatedPayloadV2
  | ExpenseUpdatedPayloadV3;

export interface ExpenseDeletedPayload {
  readonly v: 1;
  readonly expenseId: string;
}

export interface SettlementCreatedPayload {
  readonly v: 1;
  readonly settlementId: string;
  /** The member who paid the reimbursement. */
  readonly fromMemberId: MemberId;
  /** The member who received it. */
  readonly toMemberId: MemberId;
  readonly amount: Money;
}

export interface SettlementDeletedPayload {
  readonly v: 1;
  readonly settlementId: string;
}

export interface MemberAddedPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  readonly name: string;
  /**
   * Jour d'entrée dans le groupe, `YYYY-MM-DD` (V1.1 § 2 : à porter dès la V1,
   * même si aucune interface ne l'expose encore — sans lui, la V1.1 devrait
   * rejouer tout le journal avec des dates inventées).
   *
   * Optionnel, et il le restera : les événements écrits avant ce champ n'en
   * ont pas, et un type d'événement publié ne se réécrit jamais. Absent = le
   * membre est considéré présent depuis toujours, ce qui reproduit exactement
   * le comportement d'avant.
   */
  readonly effectiveDate?: string | undefined;
}

export interface MemberRemovedPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  /**
   * Jour de sortie, `YYYY-MM-DD`. Même statut que `MemberAddedPayload.effectiveDate` :
   * optionnel à vie. Absent = sortie sans date connue, le membre reste
   * répartissable sur toutes les dates (comportement d'avant, préservé).
   */
  readonly effectiveDate?: string | undefined;
}

/**
 * Présence datée (V1.1, lot B). Trois types distincts plutôt qu'un seul
 * « member.presence_updated » : chacun dit ce qui s'est passé dans le monde
 * réel — on corrige une date d'entrée, quelqu'un s'en va, quelqu'un revient —
 * et un journal se relit bien mieux quand ses événements racontent des faits
 * plutôt que des mutations de champs.
 */
export interface MemberJoinedPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  /** Corrige le début du séjour en cours, `YYYY-MM-DD`. */
  readonly effectiveDate: string;
}

export interface MemberLeftPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  /** Dernier jour de présence, inclus. */
  readonly effectiveDate: string;
}

export interface MemberRejoinedPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  /** Premier jour du nouveau séjour, inclus. */
  readonly effectiveDate: string;
}

/**
 * Ce qu'un membre accepte de recevoir (V1.1, lot C).
 *
 * Trois niveaux et pas davantage : « tout », « clôtures et soldes uniquement »,
 * « rien ». Un réglage par groupe, jamais global — on peut vouloir tout suivre
 * de sa colocation et rien de la maison de vacances.
 */
export type NotificationLevel = 'all' | 'closures' | 'none';

export interface MemberNotificationPrefsUpdatedPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  readonly level: NotificationLevel;
}

/**
 * Dépôt de garantie (V1.1, lot B). Un registre **distinct des dépenses** :
 * l'argent d'une caution n'est pas une dépense partagée, il dort quelque part
 * et revient (ou pas) au départ. Il n'entre donc **jamais** dans le calcul des
 * soldes courants — c'est la règle explicite de la feuille de route, et
 * `computeBalances` l'ignore délibérément.
 */
export interface DepositPaidPayload {
  readonly v: 1;
  readonly depositId: string;
  readonly memberId: MemberId;
  readonly amount: Money;
  /** Jour du versement, `YYYY-MM-DD`. */
  readonly date: string;
}

export interface DepositRefundedPayload {
  readonly v: 1;
  readonly depositId: string;
  /** Montant réellement restitué : peut être partiel, voire nul. */
  readonly amount: Money;
  readonly date: string;
  /** Pourquoi la restitution n'est pas intégrale, le cas échéant. */
  readonly reason?: string | undefined;
}

export interface RecurringExpenseCreatedPayload {
  readonly v: 1;
  readonly recurringId: string;
  readonly label: string;
  readonly payerId: MemberId;
  /** Null for a variable amount: confirmed at generation time each month. */
  readonly amount: Money | null;
  /** Day of month the expense is generated on, 1-28 to stay valid every month. */
  readonly dayOfMonth: number;
  readonly split: SplitInput;
}

export interface RecurringExpenseUpdatedPayload {
  readonly v: 1;
  readonly recurringId: string;
  readonly label: string;
  readonly payerId: MemberId;
  readonly amount: Money | null;
  readonly dayOfMonth: number;
  readonly split: SplitInput;
  readonly suspended: boolean;
}

export interface RecurringExpenseDeletedPayload {
  readonly v: 1;
  readonly recurringId: string;
}

export interface SplitProfileCreatedPayload {
  readonly v: 1;
  readonly profileId: string;
  readonly name: string;
  readonly definition: SplitInput;
}

export interface SplitProfileUpdatedPayload {
  readonly v: 1;
  readonly profileId: string;
  readonly name: string;
  readonly definition: SplitInput;
}

export interface SplitProfileDeletedPayload {
  readonly v: 1;
  readonly profileId: string;
}

export interface AttachmentAddedPayload {
  readonly v: 1;
  readonly attachmentId: string;
  readonly expenseId: string;
  readonly storageKey: string;
}

export interface AttachmentRemovedPayload {
  readonly v: 1;
  readonly attachmentId: string;
}

export interface PeriodClosedPayload {
  readonly v: 1;
  readonly periodId: string;
}

export interface PeriodReopenedPayload {
  readonly v: 1;
  readonly periodId: string;
}

interface EventEnvelope<Type extends string, Payload> {
  readonly type: Type;
  /** Server-assigned order of truth. */
  readonly seq: number;
  readonly payload: Payload;
}

export type DomainEvent =
  | EventEnvelope<'group.created', GroupCreatedPayload>
  | EventEnvelope<'group.updated', GroupUpdatedPayload>
  | EventEnvelope<'member.added', MemberAddedPayload>
  | EventEnvelope<'member.updated', MemberUpdatedPayload>
  | EventEnvelope<'member.removed', MemberRemovedPayload>
  | EventEnvelope<'member.joined', MemberJoinedPayload>
  | EventEnvelope<'member.left', MemberLeftPayload>
  | EventEnvelope<'member.rejoined', MemberRejoinedPayload>
  | EventEnvelope<'member.notification_prefs_updated', MemberNotificationPrefsUpdatedPayload>
  | EventEnvelope<'member.weight_set', MemberWeightSetPayload>
  | EventEnvelope<'member.role_set', MemberRoleSetPayload>
  | EventEnvelope<'device.revoked', DeviceRevokedPayload>
  | EventEnvelope<'group.categories_updated', GroupCategoriesUpdatedPayload>
  | EventEnvelope<'fund_call.created', FundCallCreatedPayload>
  | EventEnvelope<'fund_call.updated', FundCallUpdatedPayload>
  | EventEnvelope<'fund_call.contributed', FundCallContributedPayload>
  | EventEnvelope<'fund_call.converted', FundCallConvertedPayload>
  | EventEnvelope<'fund_call.cancelled', FundCallCancelledPayload>
  | EventEnvelope<'contribution.proposed', ContributionProposedPayload>
  | EventEnvelope<'contribution.accepted', ContributionAcceptedPayload>
  | EventEnvelope<'contribution.rejected', ContributionRejectedPayload>
  | EventEnvelope<'contribution.withdrawn', ContributionWithdrawnPayload>
  | EventEnvelope<'loan.created', LoanCreatedPayload>
  | EventEnvelope<'loan.updated', LoanUpdatedPayload>
  | EventEnvelope<'loan.repaid', LoanRepaidPayload>
  | EventEnvelope<'loan.cancelled', LoanCancelledPayload>
  | EventEnvelope<'deposit.paid', DepositPaidPayload>
  | EventEnvelope<'deposit.refunded', DepositRefundedPayload>
  | EventEnvelope<'device.linked', DeviceLinkedPayload>
  | EventEnvelope<'expense.created', AnyExpenseCreatedPayload>
  | EventEnvelope<'expense.updated', AnyExpenseUpdatedPayload>
  | EventEnvelope<'expense.deleted', ExpenseDeletedPayload>
  | EventEnvelope<'settlement.created', SettlementCreatedPayload>
  | EventEnvelope<'settlement.deleted', SettlementDeletedPayload>
  | EventEnvelope<'recurring.created', RecurringExpenseCreatedPayload>
  | EventEnvelope<'recurring.updated', RecurringExpenseUpdatedPayload>
  | EventEnvelope<'recurring.deleted', RecurringExpenseDeletedPayload>
  | EventEnvelope<'split_profile.created', SplitProfileCreatedPayload>
  | EventEnvelope<'split_profile.updated', SplitProfileUpdatedPayload>
  | EventEnvelope<'split_profile.deleted', SplitProfileDeletedPayload>
  | EventEnvelope<'attachment.added', AttachmentAddedPayload>
  | EventEnvelope<'attachment.removed', AttachmentRemovedPayload>
  | EventEnvelope<'period.closed', PeriodClosedPayload>
  | EventEnvelope<'period.reopened', PeriodReopenedPayload>;

export type DomainEventType = DomainEvent['type'];

export function byAscendingSeq(events: readonly DomainEvent[]): DomainEvent[] {
  return [...events].sort((a, b) => a.seq - b.seq);
}

/**
 * Prêts entre membres (V1.2, lot C).
 *
 * Quatre types plutôt qu'un seul « loan.changed » : créer, corriger, rembourser
 * et annuler sont quatre faits différents du monde réel, et un journal se relit
 * bien mieux quand ses événements racontent ce qui s'est passé.
 */
export interface LoanCreatedPayload {
  readonly v: 1;
  readonly loanId: string;
  readonly lenderId: MemberId;
  readonly borrowerId: MemberId;
  readonly amount: Money;
  /** Jour du prêt, `YYYY-MM-DD`. */
  readonly date: string;
  readonly note?: string | undefined;
  /** Échéance indicative. Elle ne bloque rien, elle rappelle. */
  readonly dueDate?: string | undefined;
}

export interface LoanUpdatedPayload {
  readonly v: 1;
  readonly loanId: string;
  readonly amount: Money;
  readonly date: string;
  readonly note?: string | undefined;
  readonly dueDate?: string | undefined;
}

/** Un remboursement, total ou partiel. Plusieurs peuvent se suivre. */
export interface LoanRepaidPayload {
  readonly v: 1;
  readonly loanId: string;
  readonly amount: Money;
  readonly date: string;
}

/** Annulation : le prêt n'a plus d'effet sur les soldes, mais reste lisible. */
export interface LoanCancelledPayload {
  readonly v: 1;
  readonly loanId: string;
}

/**
 * Poids relatif d'un membre pour la répartition au prorata (V2, lot B1).
 *
 * ── La règle de confidentialité, non négociable ──
 *
 * **On ne stocke jamais un salaire.** Ce que porte cet événement est un *poids
 * relatif* — « 1 contre 2 », « 40 contre 60 » — choisi par le membre lui-même.
 * Le groupe en voit le pourcentage appliqué, jamais un revenu.
 *
 * Ce que cette garantie couvre, et ce qu'elle ne couvre pas, parce qu'il faut
 * être exact : le journal est synchronisé sur tous les appareils du groupe, donc
 * le poids y est **techniquement lisible** par les autres membres. Ce qui n'y
 * figure jamais, c'est le revenu qui a servi à le choisir. La différence n'est
 * pas cosmétique : « Alice porte 40 % » est une décision commune, « Alice gagne
 * 1 600 € » est une information qui ne regarde qu'elle. L'interface ne demande
 * donc à aucun moment un salaire, et n'en propose aucun champ.
 */
/**
 * Le rôle d'un membre (V2, lot B5).
 *
 * Dans le journal, pas dans une table à part : ce n'est pas une donnée
 * personnelle mais un réglage du groupe, que tous les appareils doivent voir et
 * rejouer hors ligne comme le reste. Un membre dont le rôle n'a jamais été
 * réglé est **administrateur** — voir `DEFAULT_ROLE`, dont le commentaire
 * explique pourquoi toute autre valeur casserait les groupes existants.
 */
export interface MemberRoleSetPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  readonly role: MemberRole;
}

/**
 * Un appareil qui n'a plus le droit d'écrire (V2, lot B5).
 *
 * Le pendant de `device.linked`, et dans le même journal pour la même raison :
 * chaque appareil doit pouvoir constater, hors ligne, qu'un autre a été
 * révoqué. Le serveur en tient par ailleurs un index pour pouvoir refuser le
 * jeton sans rejouer le journal à chaque requête — un index reconstructible,
 * jamais une source de vérité.
 *
 * Révoquer n'efface rien : ce qu'un appareil a écrit avant sa révocation reste
 * valable et lisible. On lui retire l'avenir, pas le passé.
 */
export interface DeviceRevokedPayload {
  readonly v: 1;
  readonly deviceId: string;
}

/**
 * Un appel de fonds (V2, lot B3) : ce que chacun doit verser, à qui, et avant
 * quand.
 *
 * **N'invente aucune dépense.** Il annonce une dépense à venir ; ce sont les
 * versements qui déplacent de l'argent, et la dépense réelle, quand elle a
 * lieu, est une dépense ordinaire. Voir `fund-call.ts`.
 */
export interface FundCallCreatedPayload {
  readonly v: 1;
  readonly fundCallId: string;
  readonly label: string;
  /** Qui encaisse — celui qui avancera, ou qui tient la caisse. */
  readonly collectorId: MemberId;
  readonly amount: Money;
  /** Ce que chacun doit verser ; la somme vaut `amount`. */
  readonly shares: ReadonlyMap<MemberId, Money>;
  /** Date limite de versement, `YYYY-MM-DD`. */
  readonly dueDate: string;
  /** Date prévue de la dépense elle-même, quand elle est connue. */
  readonly expectedOn?: string | undefined;
  readonly note?: string | undefined;
}

/** Même forme : corriger un montant ou repousser une échéance. */
export interface FundCallUpdatedPayload extends Omit<FundCallCreatedPayload, 'v'> {
  readonly v: 1;
}

/**
 * Un versement reçu. C'est de l'argent réellement transféré : il compte dans
 * les soldes exactement comme un remboursement.
 */
export interface FundCallContributedPayload {
  readonly v: 1;
  readonly fundCallId: string;
  readonly memberId: MemberId;
  readonly amount: Money;
  readonly date: string;
}

/**
 * L'appel a donné lieu à la dépense réelle, désormais rattachée.
 *
 * L'événement **enregistre** le rattachement, il ne crée pas la dépense :
 * celle-ci est créée normalement, par quelqu'un, quand l'argent est réellement
 * sorti. Voir le commentaire de `fund-call.ts` sur ce point.
 */
export interface FundCallConvertedPayload {
  readonly v: 1;
  readonly fundCallId: string;
  readonly expenseId: string;
}

/**
 * L'appel est abandonné. **Les versements déjà reçus restent comptés** : cet
 * argent existe, et celui qui l'a encaissé le doit toujours. Les effacer ferait
 * disparaître de l'argent réel d'un simple clic.
 */
export interface FundCallCancelledPayload {
  readonly v: 1;
  readonly fundCallId: string;
  readonly reason?: string | undefined;
}

/**
 * Une contribution non monétaire proposée au groupe (V2, lot B4).
 *
 * Proposée, pas enregistrée : elle ne déplace aucun solde tant que tous ceux
 * qui en portent une part ne l'ont pas explicitement acceptée. Voir
 * `contribution.ts` pour la règle complète et pourquoi il n'y a pas
 * d'acceptation tacite.
 *
 * `amount` et `shares` sont dans la devise du groupe, comme partout ailleurs.
 * Le barème kilométrique éventuel est figé ici, au moment de la proposition :
 * le changer plus tard ne réécrit pas ce qui a déjà été accepté.
 */
export interface ContributionProposedPayload {
  readonly v: 1;
  readonly contributionId: string;
  /** Celui qui contribue, et que le groupe créditera s'il accepte. */
  readonly memberId: MemberId;
  readonly kind: ContributionKind;
  readonly label: string;
  readonly date: string;
  readonly amount: Money;
  readonly shares: ReadonlyMap<MemberId, Money>;
  readonly mileage?: MileageDetail | undefined;
  readonly note?: string | undefined;
}

/** Un bénéficiaire donne son accord. Il en faut un de chacun d'eux. */
export interface ContributionAcceptedPayload {
  readonly v: 1;
  readonly contributionId: string;
  readonly memberId: MemberId;
}

/**
 * Un bénéficiaire refuse. Un seul refus suffit à bloquer la contribution :
 * celui qui devrait porter une part qu'il juge excessive doit pouvoir dire non
 * tout seul, sans avoir à convaincre les autres.
 */
export interface ContributionRejectedPayload {
  readonly v: 1;
  readonly contributionId: string;
  readonly memberId: MemberId;
  readonly reason?: string | undefined;
}

/** Le contributeur retire sa proposition. Rien n'a jamais bougé, rien ne bouge. */
export interface ContributionWithdrawnPayload {
  readonly v: 1;
  readonly contributionId: string;
}

export interface MemberWeightSetPayload {
  readonly v: 1;
  readonly memberId: MemberId;
  /** Poids relatif, strictement positif. Sans unité : seuls les rapports comptent. */
  readonly weight: number;
  /**
   * À partir de quel jour ce poids s'applique, `YYYY-MM-DD`.
   *
   * Jamais rétroactif : une dépense déjà répartie garde sa ventilation, qui est
   * stockée et jamais recalculée. Changer de poids n'altère donc aucun passé —
   * et surtout aucune période clôturée.
   */
  readonly effectiveDate: string;
}
