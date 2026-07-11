import { describe, it, expect } from 'vitest';
import {
  detectedTurn,
  detectedTurnLeft,
  detectedTurnRight,
  DEFAULT_TURN_DEGREES,
} from '../src/core/turn.js';

describe('detectedTurn (legacy any-direction)', () => {
  it('detects a turn when yaw moves beyond the threshold', () => {
    expect(detectedTurn([0, 25], 20)).toBe(true);
  });

  it('does not detect a turn below the threshold', () => {
    expect(detectedTurn([0, 10], 20)).toBe(false);
  });

  it('detects a turn to either side (absolute deviation from start)', () => {
    expect(detectedTurn([0, -25], 20)).toBe(true);
    expect(detectedTurn([0, 25], 20)).toBe(true);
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

  it('does not fire below threshold when swinging both directions', () => {
    expect(detectedTurn([0, 10, -15])).toBe(false);
  });
});

/**
 * Signed, baseline-relative directional detectors.
 *
 * Sign convention under test (shared server↔client): yaw NEGATIVE = user's
 * LEFT, POSITIVE = RIGHT. Each direction detector must fire on its OWN
 * direction and NOT on the opposite one (a mismatch = the oval completes an
 * action the server then rejects).
 */
describe('detectedTurnLeft (yaw goes NEGATIVE)', () => {
  it('fires when yaw drops at least turnDegrees below the baseline', () => {
    // Baseline 0 → -25 crosses the -20 threshold.
    expect(detectedTurnLeft([0, -5, -12, -25, -18])).toBe(true);
  });

  it('is baseline-relative — an off-axis start still needs a real left turn', () => {
    // Neutral pose already at -10; must reach -30 (i.e. -20 from baseline).
    expect(detectedTurnLeft([-10, -18, -31])).toBe(true);
    expect(detectedTurnLeft([-10, -18, -25])).toBe(false); // only -15 from base
  });

  it('does NOT fire on a right turn (positive yaw)', () => {
    expect(detectedTurnLeft([0, 10, 25, 30])).toBe(false);
  });

  it('does NOT fire below threshold or with <2 samples', () => {
    expect(detectedTurnLeft([0, -5, -19])).toBe(false);
    expect(detectedTurnLeft([-30])).toBe(false);
    expect(detectedTurnLeft([])).toBe(false);
  });

  it('fires exactly at the threshold boundary', () => {
    expect(detectedTurnLeft([0, -DEFAULT_TURN_DEGREES])).toBe(true);
  });
});

describe('detectedTurnRight (yaw goes POSITIVE)', () => {
  it('fires when yaw rises at least turnDegrees above the baseline', () => {
    expect(detectedTurnRight([0, 6, 14, 25, 18])).toBe(true);
  });

  it('is baseline-relative', () => {
    expect(detectedTurnRight([10, 18, 31])).toBe(true);
    expect(detectedTurnRight([10, 18, 25])).toBe(false);
  });

  it('does NOT fire on a left turn (negative yaw)', () => {
    expect(detectedTurnRight([0, -10, -25, -30])).toBe(false);
  });

  it('does NOT fire below threshold or with <2 samples', () => {
    expect(detectedTurnRight([0, 5, 19])).toBe(false);
    expect(detectedTurnRight([30])).toBe(false);
  });

  it('fires exactly at the threshold boundary', () => {
    expect(detectedTurnRight([0, DEFAULT_TURN_DEGREES])).toBe(true);
  });
});
