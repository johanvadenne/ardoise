import type { PricingPlan } from '@zero/core';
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

export function createInvite(
  groupId: string,
  deviceToken: string,
): Promise<{ token: string; expiresAt: string }> {
  return request(`/v1/groups/${groupId}/invites`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${deviceToken}` },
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
