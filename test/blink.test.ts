import { describe, it, expect } from 'vitest';
import { detectedBlink, DEFAULT_BLINK_THRESHOLD } from '../src/core/blink.js';

describe('detectedBlink', () => {
  it('detects a dip-below-then-recover as a blink', () => {
    // From the prompt: closes (0.15 < 0.21) then recovers (0.31 > 0.21).
    expect(detectedBlink([0.3, 0.15, 0.31], DEFAULT_BLINK_THRESHOLD)).toBe(true);
  });

  it('does not flag a steady open eye as a blink', () => {
    expect(detectedBlink([0.3, 0.29, 0.3], DEFAULT_BLINK_THRESHOLD)).toBe(false);
  });

  it('requires a recovery after the dip (a dip that stays closed is not a blink)', () => {
    // Falls below and never comes back up — not a completed blink.
    expect(detectedBlink([0.3, 0.15, 0.14], DEFAULT_BLINK_THRESHOLD)).toBe(false);
  });

  it('requires the dip to actually cross below the threshold', () => {
    expect(detectedBlink([0.3, 0.25, 0.3], DEFAULT_BLINK_THRESHOLD)).toBe(false);
  });

  it('detects a blink in the middle of a longer series', () => {
    expect(
      detectedBlink([0.3, 0.29, 0.28, 0.12, 0.13, 0.3, 0.31], DEFAULT_BLINK_THRESHOLD),
    ).toBe(true);
  });

  it('honours a custom threshold', () => {
    // With a high threshold everything counts as "closed", so no clean open->closed->open.
    expect(detectedBlink([0.3, 0.15, 0.31], 0.1)).toBe(false);
  });

  it('returns false for an empty or too-short series', () => {
    expect(detectedBlink([], DEFAULT_BLINK_THRESHOLD)).toBe(false);
    expect(detectedBlink([0.15], DEFAULT_BLINK_THRESHOLD)).toBe(false);
  });
});
