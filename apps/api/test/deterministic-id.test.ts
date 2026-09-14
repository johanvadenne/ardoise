import { describe, expect, it } from 'vitest';
import { deterministicEventId } from '../src/deterministic-id.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('deterministicEventId', () => {
  it('produces a well-formed UUID', () => {
    expect(deterministicEventId('recurring-1:2026-09')).toMatch(UUID_PATTERN);
  });

  it('is stable for the same seed', () => {
    expect(deterministicEventId('r1:2026-09')).toBe(deterministicEventId('r1:2026-09'));
  });

  it('differs for a different seed', () => {
    expect(deterministicEventId('r1:2026-09')).not.toBe(deterministicEventId('r1:2026-10'));
  });
});
