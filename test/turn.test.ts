import { describe, it, expect } from 'vitest';
import { detectedTurn, DEFAULT_TURN_DEGREES } from '../src/core/turn.js';

describe('detectedTurn', () => {
  it('detects a turn when yaw moves beyond the threshold', () => {
    expect(detectedTurn([0, 25], 20)).toBe(true);
  });

  it('does not detect a turn below the threshold', () => {
    expect(detectedTurn([0, 10], 20)).toBe(false);
  });

  it('detects a turn to either side (absolute deviation from start)', () => {
    expect(detectedTurn([0, -25], 20)).toBe(true);
  });

  it('measures deviation from the series baseline, not from zero', () => {
    // Baseline is 5deg; peak 28deg -> deviation 23 > 20.
    expect(detectedTurn([5, 10, 28], 20)).toBe(true);
    // Baseline 30deg, peak 40 -> deviation 10 < 20 (small movement while already turned).
    expect(detectedTurn([30, 35, 40], 20)).toBe(false);
  });

  it('uses the default threshold when none is passed', () => {
    expect(detectedTurn([0, DEFAULT_TURN_DEGREES + 1])).toBe(true);
    expect(detectedTurn([0, DEFAULT_TURN_DEGREES - 1])).toBe(false);
  });

  it('returns false for empty or single-sample series', () => {
    expect(detectedTurn([], 20)).toBe(false);
    expect(detectedTurn([25], 20)).toBe(false);
  });
});
