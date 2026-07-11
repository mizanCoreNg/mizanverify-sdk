/**
 * Unit tests for the signed, baseline-relative head-nod detectors.
 *
 * Sign convention under test (shared server↔client): pitch POSITIVE = looking
 * UP (chin up), NEGATIVE = looking DOWN. Each detector must fire on its OWN
 * direction and NOT on the opposite one.
 */

import { describe, it, expect } from 'vitest';
import { detectedNodUp, detectedNodDown, DEFAULT_NOD_DEGREES } from '../src/core/nod.js';

describe('detectedNodUp (pitch goes POSITIVE)', () => {
  it('fires when pitch rises at least nodDegrees above the baseline', () => {
    expect(detectedNodUp([0, 5, 10, 18, 12])).toBe(true);
  });

  it('is baseline-relative — an off-axis start still needs a real up nod', () => {
    expect(detectedNodUp([8, 15, 24])).toBe(true); // +16 from baseline
    expect(detectedNodUp([8, 15, 22])).toBe(false); // only +14 from baseline
  });

  it('does NOT fire on a downward nod (negative pitch)', () => {
    expect(detectedNodUp([0, -8, -16, -20])).toBe(false);
  });

  it('does NOT fire below threshold or with <2 samples', () => {
    expect(detectedNodUp([0, 5, 14])).toBe(false);
    expect(detectedNodUp([20])).toBe(false);
    expect(detectedNodUp([])).toBe(false);
  });

  it('fires exactly at the threshold boundary', () => {
    expect(detectedNodUp([0, DEFAULT_NOD_DEGREES])).toBe(true);
  });
});

describe('detectedNodDown (pitch goes NEGATIVE)', () => {
  it('fires when pitch drops at least nodDegrees below the baseline', () => {
    expect(detectedNodDown([0, -5, -10, -18, -12])).toBe(true);
  });

  it('is baseline-relative', () => {
    expect(detectedNodDown([-8, -15, -24])).toBe(true);
    expect(detectedNodDown([-8, -15, -22])).toBe(false);
  });

  it('does NOT fire on an upward nod (positive pitch)', () => {
    expect(detectedNodDown([0, 8, 16, 20])).toBe(false);
  });

  it('does NOT fire below threshold or with <2 samples', () => {
    expect(detectedNodDown([0, -5, -14])).toBe(false);
    expect(detectedNodDown([-20])).toBe(false);
  });

  it('fires exactly at the threshold boundary', () => {
    expect(detectedNodDown([0, -DEFAULT_NOD_DEGREES])).toBe(true);
  });
});
