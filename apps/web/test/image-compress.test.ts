import { describe, expect, it } from 'vitest';
import { computeTargetDimensions } from '../src/lib/image-compress.js';

describe('computeTargetDimensions', () => {
  it('leaves a smaller-than-max image untouched', () => {
    expect(computeTargetDimensions(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });

  it('scales down a landscape image so the width caps at max', () => {
    expect(computeTargetDimensions(3200, 1600, 1600)).toEqual({ width: 1600, height: 800 });
  });

  it('scales down a portrait image so the height caps at max', () => {
    expect(computeTargetDimensions(1600, 3200, 1600)).toEqual({ width: 800, height: 1600 });
  });

  it('leaves a square image exactly at the max untouched', () => {
    expect(computeTargetDimensions(1600, 1600, 1600)).toEqual({ width: 1600, height: 1600 });
  });

  it('rounds to whole pixels', () => {
    expect(computeTargetDimensions(3333, 1000, 1600)).toEqual({ width: 1600, height: 480 });
  });
});
