import { describe, it, expect } from 'vitest';
import {
  assessFrameQuality,
  DEFAULT_QUALITY_CONFIG,
  type FrameQualityInput,
} from '../src/core/quality.js';

// A face bbox is normalised to the [0,1] frame; the guide oval is centered.
function baseInput(overrides: Partial<FrameQualityInput> = {}): FrameQualityInput {
  return {
    faceCount: 1,
    // Centered, ~45% of frame width/height -> inside the oval band.
    faceBox: { x: 0.275, y: 0.2, width: 0.45, height: 0.55 },
    brightness: 0.5,
    frameWidth: 1,
    frameHeight: 1,
    ...overrides,
  };
}

describe('assessFrameQuality', () => {
  it('passes a well-framed, well-lit single face', () => {
    const r = assessFrameQuality(baseInput(), DEFAULT_QUALITY_CONFIG);
    expect(r.ok).toBe(true);
    expect(r.hint).toBeNull();
  });

  it('flags no face', () => {
    const r = assessFrameQuality(baseInput({ faceCount: 0 }), DEFAULT_QUALITY_CONFIG);
    expect(r.ok).toBe(false);
    expect(r.hint).toBe('no_face');
  });

  it('flags multiple faces', () => {
    const r = assessFrameQuality(baseInput({ faceCount: 2 }), DEFAULT_QUALITY_CONFIG);
    expect(r.ok).toBe(false);
    expect(r.hint).toBe('multiple_faces');
  });

  it('flags a face that is too small (move closer)', () => {
    const r = assessFrameQuality(
      baseInput({ faceBox: { x: 0.45, y: 0.45, width: 0.1, height: 0.12 } }),
      DEFAULT_QUALITY_CONFIG,
    );
    expect(r.ok).toBe(false);
    expect(r.hint).toBe('too_far');
  });

  it('flags a face that is too large (move back)', () => {
    const r = assessFrameQuality(
      baseInput({ faceBox: { x: 0.02, y: 0.02, width: 0.96, height: 0.96 } }),
      DEFAULT_QUALITY_CONFIG,
    );
    expect(r.ok).toBe(false);
    expect(r.hint).toBe('too_close');
  });

  it('flags an off-center face (center your face)', () => {
    const r = assessFrameQuality(
      baseInput({ faceBox: { x: 0.6, y: 0.2, width: 0.45, height: 0.55 } }),
      DEFAULT_QUALITY_CONFIG,
    );
    expect(r.ok).toBe(false);
    expect(r.hint).toBe('off_center');
  });

  it('flags a dark frame', () => {
    const r = assessFrameQuality(baseInput({ brightness: 0.05 }), DEFAULT_QUALITY_CONFIG);
    expect(r.ok).toBe(false);
    expect(r.hint).toBe('too_dark');
  });

  it('flags a blown-out frame', () => {
    const r = assessFrameQuality(baseInput({ brightness: 0.98 }), DEFAULT_QUALITY_CONFIG);
    expect(r.ok).toBe(false);
    expect(r.hint).toBe('too_bright');
  });

  it('prioritises presence hints over framing hints', () => {
    // No face AND a dark frame -> presence wins.
    const r = assessFrameQuality(
      baseInput({ faceCount: 0, brightness: 0.02 }),
      DEFAULT_QUALITY_CONFIG,
    );
    expect(r.hint).toBe('no_face');
  });
});
