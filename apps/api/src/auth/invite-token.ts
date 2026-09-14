import { createHash, randomBytes } from 'node:crypto';

export interface IssuedInvite {
  /** Goes in the invite link. Never stored — only its hash is. */
  readonly token: string;
  readonly tokenHash: string;
}

export function issueInviteToken(): IssuedInvite {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashInviteToken(token) };
}

export function hashInviteToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
