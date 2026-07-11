/**
 * Unit tests for the frame-quality gate (pure functions in ../src/core/quality).
 *
 * Covers: face presence/count, framing (too_far/too_close/off_center),
 * lighting (too_dark/too_bright), the sharpness/blur gate (too_blurry) and its
 * Laplacian-variance focus measure, and the stable-capture window helper.
 */

import { describe, it, expect } from 'vitest';
import {
  assessFrameQuality,
  laplacianVarianceSharpness,
  hasStableQuality,
  DEFAULT_QUALITY_CONFIG,
  DEFAULT_MIN_STABLE_FRAMES,
  type FaceBox,
  type FrameQualityInput,
} from '../src/core/quality.js';

/** A well-framed, well-lit, sharp face centered in a normalised [0,1] frame. */
function goodFace(overrides: Partial<FrameQualityInput> = {}): FrameQualityInput {
  const box: FaceBox = { x: 0.28, y: 0.28, width: 0.44, height: 0.44 };
  return {
    faceCount: 1,
    faceBox: box,
    brightness: 0.5,
    sharpness: 0.01, // well above the 0.0009 floor
    frameWidth: 1,
    frameHeight: 1,
    ...overrides,
  };
}

describe('assessFrameQuality — presence', () => {
  it('fails no_face when no face detected', () => {
    expect(assessFrameQuality(goodFace({ faceCount: 0, faceBox: null }))).toEqual({
      ok: false,
      hint: 'no_face',
    });
  });

  it('fails multiple_faces when more than one face', () => {
    expect(assessFrameQuality(goodFace({ faceCount: 2 }))).toEqual({
      ok: false,
      hint: 'multiple_faces',
    });
  });
});

describe('assessFrameQuality — framing', () => {
  it('fails too_far when the face is smaller than minFaceRatio', () => {
    const box: FaceBox = { x: 0.45, y: 0.45, width: 0.1, height: 0.1 };
    expect(assessFrameQuality(goodFace({ faceBox: box })).hint).toBe('too_far');
  });

  it('fails too_close when the face exceeds maxFaceRatio', () => {
    const box: FaceBox = { x: 0.02, y: 0.02, width: 0.96, height: 0.96 };
    expect(assessFrameQuality(goodFace({ faceBox: box })).hint).toBe('too_close');
  });

  it('fails off_center when the face is offset beyond maxCenterOffset', () => {
    // width 0.44 clears the 0.40 minFaceRatio; pushed to the right edge.
    const box: FaceBox = { x: 0.55, y: 0.28, width: 0.44, height: 0.44 };
    expect(assessFrameQuality(goodFace({ faceBox: box })).hint).toBe('off_center');
  });

  it('enforces the tightened minFaceRatio (0.40) — a 0.37 face is too_far', () => {
    // Would have PASSED under the old 0.35 floor; must now fail.
    const box: FaceBox = { x: 0.315, y: 0.315, width: 0.37, height: 0.37 };
    const res = assessFrameQuality(goodFace({ faceBox: box }));
    expect(DEFAULT_QUALITY_CONFIG.minFaceRatio).toBe(0.4);
    expect(res.hint).toBe('too_far');
  });
});

describe('assessFrameQuality — lighting', () => {
  it('fails too_dark below minBrightness', () => {
    expect(assessFrameQuality(goodFace({ brightness: 0.1 })).hint).toBe('too_dark');
  });

  it('fails too_bright above maxBrightness', () => {
    expect(assessFrameQuality(goodFace({ brightness: 0.95 })).hint).toBe('too_bright');
  });
});

describe('assessFrameQuality — sharpness / blur gate', () => {
  it('passes a sharp, well-framed, well-lit face', () => {
    expect(assessFrameQuality(goodFace())).toEqual({ ok: true, hint: null });
  });

  it('fails too_blurry when sharpness is below minSharpness', () => {
    const res = assessFrameQuality(goodFace({ sharpness: 0.0001 }));
    expect(res).toEqual({ ok: false, hint: 'too_blurry' });
  });

  it('respects the sharpness floor exactly at the boundary', () => {
    const floor = DEFAULT_QUALITY_CONFIG.minSharpness;
    // Just below the floor fails; at/above the floor passes.
    expect(assessFrameQuality(goodFace({ sharpness: floor - 1e-6 })).hint).toBe(
      'too_blurry',
    );
    expect(assessFrameQuality(goodFace({ sharpness: floor })).ok).toBe(true);
  });

  it('honours a custom minSharpness config', () => {
    const cfg = { ...DEFAULT_QUALITY_CONFIG, minSharpness: 0.05 };
    // 0.01 cleared the default 0.0009 floor but not a 0.05 floor.
    expect(assessFrameQuality(goodFace({ sharpness: 0.01 }), cfg).hint).toBe(
      'too_blurry',
    );
  });

  it('skips the blur gate when no sharpness signal is supplied', () => {
    const input = goodFace();
    delete (input as { sharpness?: number }).sharpness;
    expect(assessFrameQuality(input)).toEqual({ ok: true, hint: null });
  });

  it('prioritises framing/lighting over blur (blur is the last check)', () => {
    // A no_face frame that is also blurry reports no_face, not too_blurry.
    expect(
      assessFrameQuality(
        goodFace({ faceCount: 0, faceBox: null, sharpness: 0.00001 }),
      ).hint,
    ).toBe('no_face');
  });
});

describe('laplacianVarianceSharpness', () => {
  const W = 8;
  const H = 8;

  it('returns ~0 for a flat (uniform) image — no edges, maximally blurry', () => {
    const flat = new Float32Array(W * H).fill(0.5);
    expect(laplacianVarianceSharpness(flat, W, H)).toBeCloseTo(0, 6);
  });

  it('returns a high value for a sharp edge (checkerboard)', () => {
    const checker = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        checker[y * W + x] = (x + y) % 2 === 0 ? 1 : 0;
      }
    }
    // A hard checkerboard has strong high-frequency energy.
    expect(laplacianVarianceSharpness(checker, W, H)).toBeGreaterThan(1);
  });

  it('ranks a sharp edge above a soft (blurred) gradient', () => {
    const sharp = new Float32Array(W * H);
    const soft = new Float32Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        sharp[y * W + x] = x < W / 2 ? 0 : 1; // hard vertical edge
        soft[y * W + x] = x / (W - 1); // smooth ramp
      }
    }
    expect(laplacianVarianceSharpness(sharp, W, H)).toBeGreaterThan(
      laplacianVarianceSharpness(soft, W, H),
    );
  });

  it('returns 0 for images too small to have an interior', () => {
    expect(laplacianVarianceSharpness(new Float32Array(4), 2, 2)).toBe(0);
  });
});

describe('hasStableQuality', () => {
  it('is false until at least N frames exist', () => {
    expect(hasStableQuality([true, true], 4)).toBe(false);
  });

  it('is true when the trailing N frames are all ok', () => {
    expect(hasStableQuality([false, true, true, true, true], 4)).toBe(true);
  });

  it('is false when any of the trailing N frames is bad', () => {
    expect(hasStableQuality([true, true, false, true, true], 4)).toBe(false);
    // A single fleeting good frame among bad ones must not qualify.
    expect(hasStableQuality([false, false, false, true], 4)).toBe(false);
  });

  it('treats minConsecutive <= 0 as always stable', () => {
    expect(hasStableQuality([], 0)).toBe(true);
  });

  it('exposes a sane default window', () => {
    expect(DEFAULT_MIN_STABLE_FRAMES).toBeGreaterThanOrEqual(2);
  });
});
