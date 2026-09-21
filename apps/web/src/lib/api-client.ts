import type { MemberRole, PricingPlan } from '@zero/core';
import { PUBLIC_API_BASE_URL } from '$env/static/public';

export interface CreateGroupResult {
  readonly groupId: string;
  readonly memberId: string;
  readonly deviceId: string;
  readonly deviceToken: string;
}

export interface InvitePreview {
  readonly groupId: string;
  readonly groupName: string | null;
  readonly members: readonly { memberId: string; name: string; removed: boolean }[];
}

export interface RedeemInviteResult {
  readonly groupId: string;
  readonly memberId: string;
  readonly deviceId: string;
  readonly deviceToken: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string | undefined,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${PUBLIC_API_BASE_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!response.ok) {
    const body: { error?: string; message?: string } = await response.json().catch(() => ({}));
    throw new ApiError(response.status, body.error, body.message ?? `Request to ${path} failed`);
  }
  if (response.status === 204) {
    return undefined as T;
  }
  return (await response.json()) as T;
}

export function createGroup(input: {
  name: string;
  currency: string;
  founderName: string;
  /** Étiquette de type (coloc, vacances…). N'influence aucun comportement. */
  kind?: string;
  /** Les autres membres, nommés dès la création — sans compte ni appareil. */
  memberNames?: readonly string[];
}): Promise<CreateGroupResult> {
  return request('/v1/groups', { method: 'POST', body: JSON.stringify(input) });
}

export function fetchInvitePreview(token: string): Promise<InvitePreview> {
  return request(`/v1/invites/${encodeURIComponent(token)}`);
}

export function redeemInvite(token: string, memberId: string): Promise<RedeemInviteResult> {
  return request(`/v1/invites/${encodeURIComponent(token)}/redeem`, {
    method: 'POST',
    body: JSON.stringify({ memberId }),
  });
}

/**
 * Crée un lien d'invitation, éventuellement porteur d'un rôle (V2, lot B5).
 *
 * Régler le rôle sur le lien plutôt qu'après coup supprime la fenêtre pendant
 * laquelle le nouveau venu a tous les droits et où personne n'a encore pensé à
 * les lui retirer.
 */
export function createInvite(
  groupId: string,
  deviceToken: string,
  role?: MemberRole,
): Promise<{ token: string; expiresAt: string; role: MemberRole | null }> {
  return request(`/v1/groups/${groupId}/invites`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${deviceToken}` },
    body: JSON.stringify(role ? { role } : {}),
  });
}

export function revokeInvite(groupId: string, deviceToken: string, token: string): Promise<void> {
  return request(`/v1/groups/${groupId}/invites/${encodeURIComponent(token)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

export interface UploadAttachmentResult {
  readonly attachmentId: string;
  readonly storageKey: string;
}

/** Not routed through `request()`: a `FormData` body needs the browser to set its own Content-Type boundary. */
export async function uploadAttachment(
  groupId: string,
  deviceToken: string,
  expenseId: string,
  file: Blob,
): Promise<UploadAttachmentResult> {
  const form = new FormData();
  form.append('expenseId', expenseId);
  form.append('file', file, 'attachment.webp');

  const response = await fetch(`${PUBLIC_API_BASE_URL}/v1/groups/${groupId}/attachments`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${deviceToken}` },
    body: form,
  });
  if (!response.ok) {
    const body: { error?: string; message?: string } = await response.json().catch(() => ({}));
    throw new ApiError(response.status, body.error, body.message ?? 'Attachment upload failed');
  }
  return response.json();
}

/** Returns an object URL — the caller owns it and must `URL.revokeObjectURL` it when done. */
export async function fetchAttachmentUrl(
  groupId: string,
  deviceToken: string,
  attachmentId: string,
): Promise<string> {
  const response = await fetch(`${PUBLIC_API_BASE_URL}/v1/groups/${groupId}/attachments/${attachmentId}`, {
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
  if (!response.ok) {
    throw new ApiError(response.status, undefined, 'Failed to fetch attachment');
  }
  return URL.createObjectURL(await response.blob());
}

export function deleteAttachment(
  groupId: string,
  deviceToken: string,
  attachmentId: string,
): Promise<void> {
  return request(`/v1/groups/${groupId}/attachments/${attachmentId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

export interface SubscriptionInfo {
  readonly status: 'none' | 'trialing' | 'active' | 'past_due' | 'unpaid' | 'canceled' | 'lifetime';
  readonly currentPeriodEnd: string | null;
  readonly entitled: boolean;
  readonly plan: PricingPlan | null;
}

export function fetchSubscription(groupId: string, deviceToken: string): Promise<SubscriptionInfo> {
  return request(`/v1/groups/${groupId}/subscription`, {
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

export function startCheckout(
  groupId: string,
  deviceToken: string,
  plan: PricingPlan,
  successUrl: string,
  cancelUrl: string,
): Promise<{ url: string }> {
  return request(`/v1/groups/${groupId}/checkout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${deviceToken}` },
    body: JSON.stringify({ plan, successUrl, cancelUrl }),
  });
}

/** L215-1-1: the whole cancellation, done — no phone call, no letter. */
export function cancelSubscription(groupId: string, deviceToken: string): Promise<void> {
  return request(`/v1/groups/${groupId}/subscription/cancel`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

/** GDPR erasure, real and permanent — no soft delete on the server side. */
export function deleteGroup(groupId: string, deviceToken: string): Promise<void> {
  return request(`/v1/groups/${groupId}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

/**
 * Récapitulatif par email (V1.1, lot C).
 *
 * L'adresse ne passe **jamais** par le journal d'événements : elle vit dans une
 * table mutable côté serveur, seule façon d'honorer les droits de rectification
 * et d'effacement. Ces appels sont donc des requêtes HTTP ordinaires, pas des
 * commandes locales-d'abord comme le reste de l'application.
 */
export function fetchMemberEmail(
  groupId: string,
  deviceToken: string,
  memberId: string,
): Promise<{ email: string | null }> {
  return request(`/v1/groups/${groupId}/members/${memberId}/email`, {
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

export function linkMemberEmail(
  groupId: string,
  deviceToken: string,
  memberId: string,
  email: string,
): Promise<void> {
  return request(`/v1/groups/${groupId}/members/${memberId}/email`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${deviceToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email }),
  });
}

export function unlinkMemberEmail(
  groupId: string,
  deviceToken: string,
  memberId: string,
): Promise<void> {
  return request(`/v1/groups/${groupId}/members/${memberId}/email`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

export interface PublicRecap {
  readonly groupName: string;
  readonly currency: string;
  readonly email: string;
  readonly recap: {
    readonly memberName: string;
    readonly month: string;
    readonly balance: number;
    readonly paid: number;
    readonly owed: number;
    readonly groupTotal: number;
    readonly lines: readonly {
      readonly label: string;
      readonly date: string;
      readonly amount: number;
      readonly share: number;
      readonly paidByMe: boolean;
    }[];
  };
}

/** Consultation en lecture seule : aucun jeton d'appareil, juste le lien reçu. */
export function fetchPublicRecap(token: string, month?: string): Promise<PublicRecap> {
  const query = month ? `?mois=${encodeURIComponent(month)}` : '';
  return request(`/v1/recap/${encodeURIComponent(token)}${query}`);
}

export function unsubscribeFromRecap(token: string): Promise<void> {
  return request(`/v1/recap/${encodeURIComponent(token)}/unsubscribe`, { method: 'POST' });
}

/**
 * IBAN synchronisé (V1.1, lot A). Le serveur le range chiffré ; il ne transite
 * en clair que sur la connexion TLS, comme tout le reste.
 */
export function fetchMemberIban(
  groupId: string,
  deviceToken: string,
  memberId: string,
): Promise<{ iban: string | null }> {
  return request(`/v1/groups/${groupId}/members/${memberId}/iban`, {
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

export function linkMemberIban(
  groupId: string,
  deviceToken: string,
  memberId: string,
  iban: string,
): Promise<void> {
  return request(`/v1/groups/${groupId}/members/${memberId}/iban`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${deviceToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ iban }),
  });
}

export function unlinkMemberIban(
  groupId: string,
  deviceToken: string,
  memberId: string,
): Promise<void> {
  return request(`/v1/groups/${groupId}/members/${memberId}/iban`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

// --- Notifications du téléphone -------------------------------------------

/** La clé publique VAPID du serveur. Vide : aucune notification n'est possible. */
export function fetchVapidPublicKey(): Promise<{ publicKey: string }> {
  return request('/v1/push/vapid-public-key');
}

export function savePushSubscription(
  groupId: string,
  deviceToken: string,
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
): Promise<{ ok: true }> {
  return request(`/v1/groups/${groupId}/push-subscription`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' },
    body: JSON.stringify(subscription),
  });
}

export function deletePushSubscription(
  groupId: string,
  deviceToken: string,
  endpoint: string,
): Promise<{ ok: true }> {
  return request(`/v1/groups/${groupId}/push-subscription`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ endpoint }),
  });
}

/**
 * Second transport, pour l'application Android (Capacitor) — voir
 * `$lib/push-fcm.js`. Une WebView n'expose pas l'API Push du navigateur, donc
 * ce jeton remplace l'abonnement Web Push ci-dessus, uniquement dans l'APK.
 */
export function saveFcmToken(
  groupId: string,
  deviceToken: string,
  token: string,
): Promise<{ ok: true }> {
  return request(`/v1/groups/${groupId}/fcm-token`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  });
}

export function deleteFcmToken(
  groupId: string,
  deviceToken: string,
  token: string,
): Promise<{ ok: true }> {
  return request(`/v1/groups/${groupId}/fcm-token`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${deviceToken}`, 'content-type': 'application/json' },
    body: JSON.stringify({ token }),
  });
}

/**
 * La clé de secours : un jeton personnel, valable des années, qui rouvre
 * l'accès au groupe depuis n'importe quel appareil. Réservée à son
 * propriétaire — elle ne fait entrer sous aucune autre identité.
 */
export function createRecoveryKey(
  groupId: string,
  deviceToken: string,
): Promise<{ token: string; expiresAt: string }> {
  return request(`/v1/groups/${groupId}/recovery-key`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}

/** Envoie une notification de test à ses propres appareils, et dit combien ont été touchés. */
export function sendTestPush(groupId: string, deviceToken: string): Promise<{ delivered: number }> {
  return request(`/v1/groups/${groupId}/push-test`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${deviceToken}` },
  });
}
