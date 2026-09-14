import { createHash } from 'node:crypto';

/**
 * A stable, name-derived UUID (v5-shaped: version and variant bits set the
 * same way, though this hashes the seed directly rather than following the
 * RFC 4122 namespace-prefix convention — no cross-system interop is needed
 * here). Used to make the daily recurring-expense job naturally idempotent:
 * running it twice for the same (recurringId, month) produces the exact
 * same event id, which `EventStore.append` already dedupes on.
 */
export function deterministicEventId(seed: string): string {
  const hash = createHash('sha256').update(seed).digest();
  const bytes = hash.subarray(0, 16);

  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;

  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
