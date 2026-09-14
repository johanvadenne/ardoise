const RAND_A_BITS = 12n;
const RAND_B_BITS = 62n;
const COUNTER_BITS = RAND_A_BITS + RAND_B_BITS; // 74
const COUNTER_LIMIT = 1n << COUNTER_BITS;
const RAND_B_MASK = (1n << RAND_B_BITS) - 1n;

let lastTimestampMs = -1;
let lastCounter = 0n;

function randomBigInt(bits: number): bigint {
  const byteLength = Math.ceil(bits / 8);
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value >> BigInt(byteLength * 8 - bits);
}

function toUuidString(value: bigint): string {
  const hex = value.toString(16).padStart(32, '0');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/**
 * A UUID v7, generated client-side per the sync model (section 11 of the
 * product doc): time-ordered so ids sort roughly by creation time, unlike
 * v4. Ordering within the journal is still `seq`, assigned by the server —
 * this is only what makes an offline-created id look sane before that.
 *
 * Monotonic within a millisecond (RFC 9562 §6.2 method 2): two ids minted
 * in the same tick still compare in generation order, by incrementing a
 * 74-bit counter instead of drawing fresh randomness each time.
 */
export function generateEventId(): string {
  const now = Date.now();
  let counter: bigint;

  if (now > lastTimestampMs) {
    lastTimestampMs = now;
    counter = randomBigInt(Number(COUNTER_BITS));
  } else {
    counter = lastCounter + 1n;
    if (counter >= COUNTER_LIMIT) {
      // 74 bits exhausted inside one millisecond: essentially unreachable,
      // but roll into the next tick rather than wrap and lose ordering.
      lastTimestampMs += 1;
      counter = randomBigInt(Number(COUNTER_BITS));
    }
  }
  lastCounter = counter;

  const randA = counter >> RAND_B_BITS;
  const randB = counter & RAND_B_MASK;

  const value =
    (BigInt(lastTimestampMs) << 80n) |
    (0x7n << 76n) |
    (randA << 64n) |
    (0b10n << 62n) |
    randB;

  return toUuidString(value);
}
