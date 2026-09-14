import { describe, expect, it } from 'vitest';
import { generateEventId } from '../src/id.js';

const UUID_V7_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('generateEventId', () => {
  it('produces a well-formed UUID v7', () => {
    expect(generateEventId()).toMatch(UUID_V7_PATTERN);
  });

  it('never repeats across many calls', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => generateEventId()));
    expect(ids.size).toBe(1000);
  });

  it('sorts in generation order — the whole point of using v7 for event ids', () => {
    const first = generateEventId();
    const second = generateEventId();
    expect(first < second || first === second).toBe(true);
  });
});
