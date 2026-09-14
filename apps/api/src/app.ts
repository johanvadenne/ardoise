import { randomUUID } from 'node:crypto';
import {
  computeProjections,
  generateEventId,
  gateAttachmentUpload,
  isEntitled,
  projectionsToJSON,
  type Subscription,
  type WireEvent,
} from '@zero/core';
import { Hono } from 'hono';
import { z } from 'zod';
import { hashInviteToken, issueInviteToken } from './auth/invite-token.js';
import type { AuthVariables } from './auth/middleware.js';
import { deviceAuth } from './auth/middleware.js';
import { signDeviceToken } from './auth/device-token.js';
import type { EventStore } from './event-store.js';
import type { InviteStore } from './invite-store.js';
import { WebhookSignatureError, type PaymentProvider, type PricingPlan } from './payment-provider.js';
import { findLockedIncomingEvent } from './period-lock.js';
import { captureError } from './sentry.js';
import type { Storage } from './storage.js';
import type { SubscriptionRecord, SubscriptionStore } from './subscription-store.js';
import { findGatedIncomingEvent } from './subscription-gate.js';
import { incomingEventSchema, toDomainEvent } from './wire.js';

export interface AppDeps {
  readonly eventStore: EventStore;
  readonly inviteStore: InviteStore;
  readonly storage: Storage;
  readonly subscriptionStore: SubscriptionStore;
  /** `null` when Stripe isn't configured yet — checkout/webhook routes answer `payments_not_configured` instead of crashing. */
  readonly paymentProvider: PaymentProvider | null;
  readonly deviceTokenSecret: string;
}

const MAX_EVENTS_PER_BATCH = 500;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Client targets ~150 KB (compression spec); this is only a safety net. */
const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
/** A technical cap, not the Lot 4 "20 free" billing tier — just anti-abuse. */
const MAX_ATTACHMENTS_PER_GROUP = 500;

const batchSchema = z.object({
  events: z.array(incomingEventSchema).min(1).max(MAX_EVENTS_PER_BATCH),
});

const sinceQuerySchema = z.coerce.number().int().min(0);
const redeemBodySchema = z.object({ memberId: z.string().uuid() });
const createGroupSchema = z.object({
  name: z.string().min(1),
  currency: z.string().length(3),
  founderName: z.string().min(1),
});
const checkoutBodySchema = z.object({
  plan: z.enum(['monthly', 'yearly', 'lifetime']) satisfies z.ZodType<PricingPlan>,
  successUrl: z.string().url(),
  cancelUrl: z.string().url(),
});

async function loadGroupProjections(eventStore: EventStore, groupId: string) {
  const stored = await eventStore.listAll(groupId);
  return computeProjections(stored.map(toDomainEvent));
}

/** The group's `'none'` status (section 8) is simply the absence of a row — no explicit free-tier record is ever written. */
function toSubscription(record: SubscriptionRecord | null): Subscription {
  if (!record) return { status: 'none', currentPeriodEnd: null };
  return { status: record.status, currentPeriodEnd: record.currentPeriodEnd };
}

export function createApp({
  eventStore,
  inviteStore,
  storage,
  subscriptionStore,
  paymentProvider,
  deviceTokenSecret,
}: AppDeps) {
  const app = new Hono<{ Variables: AuthVariables }>();

  app.onError((err, c) => {
    captureError(err);
    return c.json({ error: 'internal_error', message: 'Une erreur interne est survenue.' }, 500);
  });

  app.use('/v1/groups/:id/*', deviceAuth(deviceTokenSecret));

  // Public: a device token scoped to the group can't exist before the group
  // does. "Un seul membre doit pouvoir faire fonctionner le groupe" (section
  // 4): filling this form is the founder's entire signup.
  app.post('/v1/groups', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const parsedBody = createGroupSchema.safeParse(body);
    if (!parsedBody.success) {
      return c.json(
        { error: 'invalid_body', message: 'Nom, devise ou nom du fondateur invalide.', details: parsedBody.error.flatten() },
        400,
      );
    }

    const groupId = randomUUID();
    const memberId = randomUUID();
    const deviceId = randomUUID();
    const clientTs = new Date().toISOString();
    const { name, currency, founderName } = parsedBody.data;

    const events: WireEvent[] = [
      {
        id: generateEventId(),
        type: 'group.created',
        clientTs,
        payload: { v: 1, groupId, name, currency },
      },
      {
        id: generateEventId(),
        type: 'member.added',
        clientTs,
        payload: { v: 1, memberId, name: founderName },
      },
      {
        id: generateEventId(),
        type: 'device.linked',
        clientTs,
        payload: { v: 1, deviceId, memberId },
      },
    ];
    await eventStore.append(groupId, events, { deviceId });

    const deviceToken = await signDeviceToken({ sub: deviceId, groupId, memberId }, deviceTokenSecret);
    return c.json({ groupId, memberId, deviceId, deviceToken });
  });

  app.post('/v1/groups/:id/events', async (c) => {
    const groupId = c.req.param('id');

    const body: unknown = await c.req.json().catch(() => null);
    const parsedBody = batchSchema.safeParse(body);
    if (!parsedBody.success) {
      return c.json(
        { error: 'invalid_body', message: 'Lot d’événements invalide.', details: parsedBody.error.flatten() },
        400,
      );
    }

    const existing = await eventStore.listAll(groupId);
    const lockedEvent = findLockedIncomingEvent(existing, parsedBody.data.events);
    if (lockedEvent) {
      return c.json(
        {
          error: 'period_locked',
          message: 'Cette dépense appartient à une période clôturée. Rouvrez la période pour la modifier.',
          eventId: lockedEvent.id,
        },
        409,
      );
    }

    const subscriptionRecord = await subscriptionStore.find(groupId);
    const gated = findGatedIncomingEvent(parsedBody.data.events, toSubscription(subscriptionRecord), new Date());
    if (gated) {
      return c.json(
        { error: 'feature_locked', message: gated.lock.reason, eventId: gated.event.id },
        403,
      );
    }

    const device = c.get('device');
    const results = await eventStore.append(groupId, parsedBody.data.events, {
      deviceId: device.sub,
    });
    return c.json({ results });
  });

  app.get('/v1/groups/:id/events', async (c) => {
    const groupId = c.req.param('id');

    const parsedSince = sinceQuerySchema.safeParse(c.req.query('since') ?? '0');
    if (!parsedSince.success) {
      return c.json({ error: 'invalid_since', message: 'Curseur de synchronisation invalide.' }, 400);
    }

    const events = await eventStore.listSince(groupId, parsedSince.data);
    return c.json({ events });
  });

  app.get('/v1/groups/:id/snapshot', async (c) => {
    const groupId = c.req.param('id');

    const stored = await eventStore.listAll(groupId);
    const projections = computeProjections(stored.map(toDomainEvent));
    const seq = stored.reduce((max, event) => Math.max(max, event.seq), 0);

    return c.json({ seq, projections: projectionsToJSON(projections) });
  });

  app.post('/v1/groups/:id/invites', async (c) => {
    const groupId = c.req.param('id');

    const { token, tokenHash } = issueInviteToken();
    const expiresAt = new Date(Date.now() + INVITE_TTL_MS).toISOString();
    await inviteStore.create({ tokenHash, groupId, expiresAt });

    return c.json({ token, expiresAt });
  });

  app.delete('/v1/groups/:id/invites/:token', async (c) => {
    const groupId = c.req.param('id');
    const tokenHash = hashInviteToken(c.req.param('token'));

    const invite = await inviteStore.find(tokenHash);
    if (invite && invite.groupId === groupId) {
      await inviteStore.revoke(tokenHash);
    }

    return c.body(null, 204);
  });

  // Public: no device token exists yet — the invite token IS the credential.
  app.get('/v1/invites/:token', async (c) => {
    const tokenHash = hashInviteToken(c.req.param('token'));
    const invite = await inviteStore.find(tokenHash);
    if (!invite) return c.json({ error: 'invite_not_found', message: "Ce lien d'invitation n'existe pas." }, 404);
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
      return c.json({ error: 'invite_expired', message: "Ce lien d'invitation a expiré." }, 410);
    }

    const projections = await loadGroupProjections(eventStore, invite.groupId);
    const group = projections.groups.get(invite.groupId);

    return c.json({
      groupId: invite.groupId,
      groupName: group?.name ?? null,
      members: [...projections.members.values()].filter((member) => !member.removed),
    });
  });

  app.post('/v1/invites/:token/redeem', async (c) => {
    const tokenHash = hashInviteToken(c.req.param('token'));
    const invite = await inviteStore.find(tokenHash);
    if (!invite) return c.json({ error: 'invite_not_found', message: "Ce lien d'invitation n'existe pas." }, 404);
    if (new Date(invite.expiresAt).getTime() < Date.now()) {
      return c.json({ error: 'invite_expired', message: "Ce lien d'invitation a expiré." }, 410);
    }

    const body: unknown = await c.req.json().catch(() => null);
    const parsedBody = redeemBodySchema.safeParse(body);
    if (!parsedBody.success) {
      return c.json(
        { error: 'invalid_body', message: 'Membre invalide.', details: parsedBody.error.flatten() },
        400,
      );
    }

    const projections = await loadGroupProjections(eventStore, invite.groupId);
    const member = projections.members.get(parsedBody.data.memberId);
    if (!member || member.removed) {
      return c.json({ error: 'member_not_found', message: 'Ce membre est introuvable dans le groupe.' }, 404);
    }

    const deviceId = randomUUID();
    const linkEvent: WireEvent = {
      id: generateEventId(),
      type: 'device.linked',
      clientTs: new Date().toISOString(),
      payload: { v: 1, deviceId, memberId: member.memberId },
    };
    await eventStore.append(invite.groupId, [linkEvent], { deviceId });

    const deviceToken = await signDeviceToken(
      { sub: deviceId, groupId: invite.groupId, memberId: member.memberId },
      deviceTokenSecret,
    );

    return c.json({ deviceToken, groupId: invite.groupId, memberId: member.memberId, deviceId });
  });

  app.post('/v1/groups/:id/attachments', async (c) => {
    const groupId = c.req.param('id');

    const body = await c.req.parseBody().catch(() => null);
    const file = body?.['file'];
    const expenseId = body?.['expenseId'];
    if (!(file instanceof File) || typeof expenseId !== 'string' || expenseId.length === 0) {
      return c.json({ error: 'invalid_body', message: 'Fichier ou identifiant de dépense manquant.' }, 400);
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return c.json({ error: 'file_too_large', message: 'Le fichier est trop volumineux.' }, 413);
    }

    const projections = await loadGroupProjections(eventStore, groupId);
    if (projections.attachments.size >= MAX_ATTACHMENTS_PER_GROUP) {
      return c.json(
        { error: 'quota_exceeded', message: 'Ce groupe a atteint son quota de justificatifs.' },
        403,
      );
    }

    const subscriptionRecord = await subscriptionStore.find(groupId);
    const attachmentLock = gateAttachmentUpload(
      toSubscription(subscriptionRecord),
      projections.attachments.size,
      new Date(),
    );
    if (attachmentLock.locked) {
      return c.json({ error: 'feature_locked', message: attachmentLock.reason }, 403);
    }

    const attachmentId = randomUUID();
    const storageKey = `${groupId}/${attachmentId}.webp`;
    const data = new Uint8Array(await file.arrayBuffer());
    await storage.put(storageKey, { data, contentType: file.type || 'image/webp' });

    return c.json({ attachmentId, storageKey });
  });

  app.get('/v1/groups/:id/attachments/:attachmentId', async (c) => {
    const groupId = c.req.param('id');
    const attachmentId = c.req.param('attachmentId');

    const projections = await loadGroupProjections(eventStore, groupId);
    const attachment = projections.attachments.get(attachmentId);
    if (!attachment) return c.json({ error: 'attachment_not_found', message: 'Justificatif introuvable.' }, 404);

    const file = await storage.get(attachment.storageKey);
    if (!file) return c.json({ error: 'attachment_not_found', message: 'Justificatif introuvable.' }, 404);

    // Uint8Array's type param is technically ArrayBufferLike (which includes
    // SharedArrayBuffer); ours always comes from readFile/arrayBuffer(),
    // which never produce one, so this narrowing to Hono's stricter type is safe.
    return c.body(file.data as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': file.contentType });
  });

  app.delete('/v1/groups/:id/attachments/:attachmentId', async (c) => {
    const groupId = c.req.param('id');
    const attachmentId = c.req.param('attachmentId');

    const projections = await loadGroupProjections(eventStore, groupId);
    const attachment = projections.attachments.get(attachmentId);
    if (attachment) {
      await storage.delete(attachment.storageKey);
    }

    return c.body(null, 204);
  });

  // GDPR erasure (section 10: "suppression réelle"), not a soft delete —
  // wipes the group's journal, attachments, invites and subscription
  // record outright. The client is expected to have already offered the
  // member a full JSON export before calling this.
  app.delete('/v1/groups/:id', async (c) => {
    const groupId = c.req.param('id');

    const projections = await loadGroupProjections(eventStore, groupId);
    for (const attachment of projections.attachments.values()) {
      await storage.delete(attachment.storageKey);
    }

    const subscriptionRecord = await subscriptionStore.find(groupId);
    if (paymentProvider && subscriptionRecord?.stripeSubscriptionId) {
      try {
        await paymentProvider.cancelSubscription(subscriptionRecord.stripeSubscriptionId);
      } catch (err) {
        // The erasure right takes priority over Stripe being reachable —
        // an orphaned subscription left behind here has to be caught and
        // canceled by hand, but the group's data must still be wiped.
        captureError(err);
      }
    }
    await subscriptionStore.delete(groupId);
    await inviteStore.revokeAllForGroup(groupId);
    await eventStore.deleteGroup(groupId);

    return c.body(null, 204);
  });

  app.get('/v1/groups/:id/subscription', async (c) => {
    const groupId = c.req.param('id');
    const record = await subscriptionStore.find(groupId);
    const subscription = toSubscription(record);
    return c.json({
      status: subscription.status,
      currentPeriodEnd: subscription.currentPeriodEnd,
      entitled: isEntitled(subscription, new Date()),
      plan: record?.plan ?? null,
    });
  });

  app.post('/v1/groups/:id/checkout', async (c) => {
    const groupId = c.req.param('id');
    if (!paymentProvider) {
      return c.json(
        { error: 'payments_not_configured', message: "Les paiements ne sont pas encore configurés." },
        501,
      );
    }

    const body: unknown = await c.req.json().catch(() => null);
    const parsedBody = checkoutBodySchema.safeParse(body);
    if (!parsedBody.success) {
      return c.json(
        { error: 'invalid_body', message: 'Offre ou URL de retour invalide.', details: parsedBody.error.flatten() },
        400,
      );
    }

    const existing = await subscriptionStore.find(groupId);
    const { url } = await paymentProvider.createCheckoutSession({
      groupId,
      plan: parsedBody.data.plan,
      existingStripeCustomerId: existing?.stripeCustomerId ?? null,
      successUrl: parsedBody.data.successUrl,
      cancelUrl: parsedBody.data.cancelUrl,
    });
    return c.json({ url });
  });

  // L215-1-1 : résiliation en trois clics, directement dans l'appli — jamais besoin d'appeler ou d'écrire.
  app.post('/v1/groups/:id/subscription/cancel', async (c) => {
    const groupId = c.req.param('id');
    if (!paymentProvider) {
      return c.json(
        { error: 'payments_not_configured', message: 'Les paiements ne sont pas encore configurés.' },
        501,
      );
    }

    const record = await subscriptionStore.find(groupId);
    if (!record || !record.stripeSubscriptionId) {
      return c.json(
        { error: 'no_active_subscription', message: "Ce groupe n'a pas d'abonnement actif à résilier." },
        404,
      );
    }

    await paymentProvider.cancelSubscription(record.stripeSubscriptionId);
    return c.body(null, 204);
  });

  // Public: Stripe calls this directly — no device token exists for it.
  app.post('/v1/stripe/webhook', async (c) => {
    if (!paymentProvider) {
      return c.json(
        { error: 'payments_not_configured', message: 'Les paiements ne sont pas encore configurés.' },
        501,
      );
    }

    const rawBody = await c.req.text();
    const signature = c.req.header('stripe-signature');

    try {
      const event = await paymentProvider.parseWebhookEvent(rawBody, signature);
      if (!event) return c.body(null, 200);

      switch (event.type) {
        case 'checkout.completed':
          await subscriptionStore.upsert({
            groupId: event.groupId,
            stripeCustomerId: event.stripeCustomerId,
            stripeSubscriptionId: event.stripeSubscriptionId,
            status: event.plan === 'lifetime' ? 'lifetime' : 'active',
            currentPeriodEnd: event.currentPeriodEnd,
            plan: event.plan,
          });
          break;
        case 'subscription.updated': {
          const existing = await subscriptionStore.find(event.groupId);
          // Shouldn't happen: `checkout.completed` always creates the row first.
          if (!existing) break;
          await subscriptionStore.upsert({
            ...existing,
            stripeSubscriptionId: event.stripeSubscriptionId,
            status: event.status,
            currentPeriodEnd: event.currentPeriodEnd,
          });
          break;
        }
        case 'subscription.deleted': {
          const existing = await subscriptionStore.find(event.groupId);
          if (existing) {
            await subscriptionStore.upsert({ ...existing, status: 'canceled' });
          }
          break;
        }
      }

      return c.body(null, 200);
    } catch (err) {
      if (err instanceof WebhookSignatureError) {
        return c.json({ error: 'invalid_signature', message: 'Signature de webhook invalide.' }, 400);
      }
      throw err;
    }
  });

  return app;
}
