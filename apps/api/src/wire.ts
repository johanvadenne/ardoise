import { z } from 'zod';
import type { SplitInputJSON, WireEvent } from '@zero/core';

export { toDomainEvent } from '@zero/core';
export type { StoredWireEvent as StoredEvent } from '@zero/core';

const uuid = z.string().uuid();
/** Une date calendaire `YYYY-MM-DD`, jamais un instant : troisième usage, elle mérite un nom. */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cents = z.number().int();
const shares = z.record(z.string(), cents);

const splitInputSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('equal'), memberIds: z.array(uuid).min(1) }),
  z.object({ mode: z.literal('weighted'), weights: z.record(z.string(), z.number()) }),
  z.object({ mode: z.literal('percentage'), percentages: z.record(z.string(), z.number()) }),
  z.object({ mode: z.literal('fixed'), amounts: shares }),
  z.object({ mode: z.literal('prorata'), weights: z.record(z.string(), z.number().positive()) }),
]) satisfies z.ZodType<SplitInputJSON>;

function envelope<Type extends string, Payload extends z.ZodRawShape>(
  type: Type,
  payload: Payload,
) {
  return envelopeOf(type, z.object(payload));
}

/**
 * Comme `envelope`, mais pour un payload qui n'est pas un simple objet — le
 * cas d'une dépense, dont le payload est lui-même une union discriminée sur sa
 * version (V1.2, lot E : le champ `v` est lu et validé, pas subi).
 *
 * L'union des versions est **imbriquée** dans l'union des types : il ne peut y
 * avoir qu'une seule entrée par `type` dans l'union externe, sinon le
 * discriminant ne discrimine plus rien.
 */
function envelopeOf<Type extends string, Payload extends z.ZodTypeAny>(
  type: Type,
  payload: Payload,
) {
  return z.object({
    id: uuid,
    type: z.literal(type),
    clientTs: z.string().datetime(),
    actorMemberId: uuid.optional(),
    deviceId: uuid.optional(),
    payload,
  });
}

/** Les champs communs aux deux versions d'une dépense. */
const expenseCommon = {
  expenseId: uuid,
  label: z.string().min(1),
  date: isoDate,
  amount: cents,
  shares,
  category: z.string().min(1).optional(),
  recurringId: uuid.optional(),
};

/** La somme des avances vaut exactement le montant — l'invariant du zéro. */
const payersCoverAmount = (payload: {
  payers: Record<string, number>;
  amount: number;
}): boolean =>
  Object.keys(payload.payers).length > 0 &&
  Object.values(payload.payers).reduce((total, value) => total + value, 0) === payload.amount;

const payersCoverAmountMessage = {
  message: 'La somme des avances doit être égale au montant de la dépense.',
};

/**
 * La provenance d'une dépense en devise étrangère (V2, lot B2).
 *
 * `amount` est en unités mineures de **sa** devise — un entier, qu'il s'agisse
 * de centimes, de yens ou de fils. `rate`, lui, est le seul flottant que le
 * journal accepte : un taux n'est pas une somme d'argent.
 */
const foreignAmountSchema = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/, 'Code ISO 4217 attendu, en majuscules.'),
  amount: z.number().int().positive(),
  rate: z.number().positive().finite(),
  rateSource: z.enum(['reference', 'manual']),
  rateAsOf: isoDate.optional(),
});

/**
 * Les champs d'un appel de fonds, communs à sa création et à sa correction
 * (V2, lot B3). Une correction remplace l'appel en entier : c'est plus simple à
 * relire qu'une mise à jour partielle, et un appel se corrige rarement.
 */
const fundCallCommon = {
  v: z.literal(1),
  fundCallId: uuid,
  label: z.string().min(1),
  collectorId: uuid,
  amount: cents.positive(),
  shares,
  dueDate: isoDate,
  expectedOn: isoDate.optional(),
  note: z.string().min(1).max(500).optional(),
};

const expensePayloadSchema = z.discriminatedUnion('v', [
  z.object({ v: z.literal(1), payerId: uuid, ...expenseCommon }),
  // La somme des avances doit valoir exactement le montant : c'est l'invariant
  // qui garantit que la somme des soldes reste nulle. Le vérifier ici, à la
  // frontière, évite qu'un client buggé ne corrompe un journal pour toujours.
  z
    .object({ v: z.literal(2), payers: shares, ...expenseCommon })
    .refine(payersCoverAmount, payersCoverAmountMessage),
  // v3 : même invariant, et `amount` est déjà converti dans la devise du
  // groupe. La conversion a lieu une fois, à la saisie ; le serveur ne
  // reconvertit jamais rien, sinon le taux cesserait d'être figé.
  z
    .object({ v: z.literal(3), payers: shares, original: foreignAmountSchema, ...expenseCommon })
    .refine(payersCoverAmount, payersCoverAmountMessage),
]);

/**
 * Validates untrusted input into `@zero/core`'s `WireEvent` shape. Kept as
 * its own union (rather than generated from `WireEvent`) because Zod has no
 * way to derive a validator from a TypeScript type — the `satisfies` clause
 * below is what keeps the two from drifting.
 */
export const incomingEventSchema = z.discriminatedUnion('type', [
  envelope('group.created', {
    v: z.literal(1),
    groupId: uuid,
    name: z.string().min(1),
    currency: z.string().length(3),
    kind: z.string().min(1).max(40).optional(),
  }),
  envelope('group.updated', {
    v: z.literal(1),
    groupId: uuid,
    name: z.string().min(1).optional(),
    defaultSplitProfileId: uuid.optional(),
    mergeLoansIntoBalance: z.boolean().optional(),
    mileageRateCents: z.number().int().positive().optional(),
    kind: z.string().min(1).max(40).optional(),
  }),

  envelope('member.added', {
    v: z.literal(1),
    memberId: uuid,
    name: z.string().min(1),
    effectiveDate: isoDate.optional(),
  }),
  envelope('member.updated', { v: z.literal(1), memberId: uuid, name: z.string().min(1) }),
  envelope('member.removed', {
    v: z.literal(1),
    memberId: uuid,
    effectiveDate: isoDate.optional(),
  }),

  // Présence datée (V1.1, lot B).
  envelope('member.joined', { v: z.literal(1), memberId: uuid, effectiveDate: isoDate }),
  envelope('member.left', { v: z.literal(1), memberId: uuid, effectiveDate: isoDate }),
  envelope('member.rejoined', { v: z.literal(1), memberId: uuid, effectiveDate: isoDate }),

  // Poids relatif pour la répartition au prorata (V2, lot B1).
  // `weight` est un poids **sans unité**, jamais un revenu : voir
  // `MemberWeightSetPayload` dans @zero/core.
  envelope('member.weight_set', {
    v: z.literal(1),
    memberId: uuid,
    weight: z.number().positive().finite(),
    effectiveDate: isoDate,
  }),

  // Rôles et révocation d'appareil (V2, lot B5). La règle « au moins un
  // administrateur à tout moment » ne se vérifie pas ici : elle dépend de
  // l'état du groupe, pas de la forme du message. Voir `role-gate.ts`.
  envelope('member.role_set', {
    v: z.literal(1),
    memberId: uuid,
    role: z.enum(['admin', 'contributor', 'reader']),
  }),
  envelope('device.revoked', { v: z.literal(1), deviceId: uuid }),

  // Catégories propres au groupe (V2.1). L'événement remplace la configuration
  // entière : une liste complète se relit d'un coup d'œil, une suite d'ajouts
  // et de retraits ne se comprend qu'en la rejouant dans sa tête.
  envelope('group.categories_updated', {
    v: z.literal(1),
    groupId: uuid,
    custom: z
      .array(
        z.object({
          // Même forme que les identifiants du catalogue de base : minuscule,
          // sans accent. C'est lui qui est stocké sur une dépense, pas le
          // libellé, qui peut changer.
          id: z.string().regex(/^[a-z0-9-]{1,40}$/),
          emoji: z.string().min(1).max(8),
          label: z.string().min(1).max(40),
        }),
      )
      .max(40),
    disabled: z.array(z.string().min(1).max(40)).max(60),
  }),

  // Appels de fonds (V2, lot B3). Un appel annonce une dépense à venir : il ne
  // déplace rien par lui-même, seuls les versements comptent. Voir
  // `fund-call.ts` dans @zero/core.
  envelope('fund_call.created', { ...fundCallCommon }),
  envelope('fund_call.updated', { ...fundCallCommon }),
  envelope('fund_call.contributed', {
    v: z.literal(1),
    fundCallId: uuid,
    memberId: uuid,
    amount: cents.positive(),
    date: isoDate,
  }),
  envelope('fund_call.converted', { v: z.literal(1), fundCallId: uuid, expenseId: uuid }),
  envelope('fund_call.cancelled', {
    v: z.literal(1),
    fundCallId: uuid,
    reason: z.string().min(1).max(500).optional(),
  }),

  // Contributions non monétaires (V2, lot B4). Le contrôle « tous les
  // bénéficiaires ont accepté » n'est pas ici : il dépend de l'ensemble des
  // réponses, pas de la forme d'un message. Voir `contribution.ts`.
  envelope('contribution.proposed', {
    v: z.literal(1),
    contributionId: uuid,
    memberId: uuid,
    kind: z.enum(['mileage', 'valued']),
    label: z.string().min(1),
    date: isoDate,
    amount: cents.positive(),
    shares,
    mileage: z
      .object({
        distanceKm: z.number().positive().finite(),
        ratePerKmCents: z.number().int().positive(),
      })
      .optional(),
    note: z.string().min(1).max(500).optional(),
  }),
  envelope('contribution.accepted', {
    v: z.literal(1),
    contributionId: uuid,
    memberId: uuid,
  }),
  envelope('contribution.rejected', {
    v: z.literal(1),
    contributionId: uuid,
    memberId: uuid,
    reason: z.string().min(1).max(500).optional(),
  }),
  envelope('contribution.withdrawn', { v: z.literal(1), contributionId: uuid }),

  // Préférences de notification par groupe (V1.1, lot C).
  envelope('member.notification_prefs_updated', {
    v: z.literal(1),
    memberId: uuid,
    level: z.enum(['all', 'closures', 'none']),
  }),

  // Prêts entre membres (V1.2, lot C) — registre distinct des dépenses.
  envelope('loan.created', {
    v: z.literal(1),
    loanId: uuid,
    lenderId: uuid,
    borrowerId: uuid,
    amount: cents.positive(),
    date: isoDate,
    note: z.string().min(1).max(280).optional(),
    dueDate: isoDate.optional(),
  }),
  envelope('loan.updated', {
    v: z.literal(1),
    loanId: uuid,
    amount: cents.positive(),
    date: isoDate,
    note: z.string().min(1).max(280).optional(),
    dueDate: isoDate.optional(),
  }),
  envelope('loan.repaid', {
    v: z.literal(1),
    loanId: uuid,
    amount: cents.positive(),
    date: isoDate,
  }),
  envelope('loan.cancelled', { v: z.literal(1), loanId: uuid }),

  // Dépôt de garantie (V1.1, lot B) — registre distinct des dépenses.
  envelope('deposit.paid', {
    v: z.literal(1),
    depositId: uuid,
    memberId: uuid,
    amount: cents,
    date: isoDate,
  }),
  envelope('deposit.refunded', {
    v: z.literal(1),
    depositId: uuid,
    amount: cents,
    date: isoDate,
    reason: z.string().min(1).optional(),
  }),

  envelope('device.linked', { v: z.literal(1), deviceId: uuid, memberId: uuid }),

  envelopeOf('expense.created', expensePayloadSchema),
  envelopeOf('expense.updated', expensePayloadSchema),
  envelope('expense.deleted', { v: z.literal(1), expenseId: uuid }),

  envelope('settlement.created', {
    v: z.literal(1),
    settlementId: uuid,
    fromMemberId: uuid,
    toMemberId: uuid,
    amount: cents,
  }),
  envelope('settlement.deleted', { v: z.literal(1), settlementId: uuid }),

  envelope('recurring.created', {
    v: z.literal(1),
    recurringId: uuid,
    label: z.string().min(1),
    payerId: uuid,
    amount: cents.nullable(),
    dayOfMonth: z.number().int().min(1).max(28),
    split: splitInputSchema,
  }),
  envelope('recurring.updated', {
    v: z.literal(1),
    recurringId: uuid,
    label: z.string().min(1),
    payerId: uuid,
    amount: cents.nullable(),
    dayOfMonth: z.number().int().min(1).max(28),
    split: splitInputSchema,
    suspended: z.boolean(),
  }),
  envelope('recurring.deleted', { v: z.literal(1), recurringId: uuid }),

  envelope('split_profile.created', { v: z.literal(1), profileId: uuid, name: z.string().min(1), definition: splitInputSchema }),
  envelope('split_profile.updated', { v: z.literal(1), profileId: uuid, name: z.string().min(1), definition: splitInputSchema }),
  envelope('split_profile.deleted', { v: z.literal(1), profileId: uuid }),

  envelope('attachment.added', { v: z.literal(1), attachmentId: uuid, expenseId: uuid, storageKey: z.string().min(1) }),
  envelope('attachment.removed', { v: z.literal(1), attachmentId: uuid }),

  // "Par défaut un mois calendaire" (product doc, section 5): the id is the
  // human-readable YYYY-MM, not a UUID — no V1 period is anything else.
  envelope('period.closed', { v: z.literal(1), periodId: z.string().regex(/^\d{4}-\d{2}$/) }),
  envelope('period.reopened', { v: z.literal(1), periodId: z.string().regex(/^\d{4}-\d{2}$/) }),
]) satisfies z.ZodType<WireEvent>;

export type IncomingEvent = WireEvent;
