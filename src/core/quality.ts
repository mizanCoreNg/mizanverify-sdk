/**
 * Frame quality gate — pure functions over face-detection outputs.
 *
 * Runs BEFORE frames are worth capturing/streaming: exactly one face present,
 * face sized to fill the guide oval (not too far, not too close), reasonably
 * centered, and adequate brightness. Returns a single actionable hint so the
 * UI can show one clear instruction at a time ("move closer", "too dark", …).
 *
 * All geometry is expressed in the normalised frame space where the face box
 * coordinates and frame dimensions share the same units (typically [0,1]).
 * Poor-quality frames should not be uploaded — the server's PAD accuracy
 * depends on well-framed, well-lit captures.
 */

export type QualityHint =
  | 'no_face'
  | 'multiple_faces'
  | 'too_far'
  | 'too_close'
  | 'off_center'
  | 'too_dark'
  | 'too_bright';

export interface FaceBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FrameQualityInput {
  faceCount: number;
  faceBox: FaceBox | null;
  /** Mean luminance normalised to 0..1. */
  brightness: number;
  frameWidth: number;
  frameHeight: number;
}

export interface QualityConfig {
  /** Face box must fill at least this fraction of the frame's smaller side. */
  minFaceRatio: number;
  /** Face box must fill at most this fraction of the frame's smaller side. */
  maxFaceRatio: number;
  /** Max allowed offset of the face center from the frame center (fraction). */
  maxCenterOffset: number;
  minBrightness: number;
  maxBrightness: number;
}

export const DEFAULT_QUALITY_CONFIG: QualityConfig = {
  minFaceRatio: 0.35,
  maxFaceRatio: 0.9,
  maxCenterOffset: 0.15,
  minBrightness: 0.2,
  maxBrightness: 0.9,
};

export interface QualityResult {
  ok: boolean;
  hint: QualityHint | null;
}

export function assessFrameQuality(
  input: FrameQualityInput,
  config: QualityConfig = DEFAULT_QUALITY_CONFIG,
): QualityResult {
  // 1. Presence — highest priority; nothing else matters without a face.
  if (input.faceCount === 0 || input.faceBox === null) {
    return fail('no_face');
  }
  if (input.faceCount > 1) {
    return fail('multiple_faces');
  }

  const { faceBox, frameWidth, frameHeight } = input;

  // 2. Size — face should fill the guide oval.
  const faceRatio = Math.max(
    faceBox.width / frameWidth,
    faceBox.height / frameHeight,
  );
  if (faceRatio < config.minFaceRatio) {
    return fail('too_far');
  }
  if (faceRatio > config.maxFaceRatio) {
    return fail('too_close');
  }

  // 3. Centering.
  const faceCenterX = (faceBox.x + faceBox.width / 2) / frameWidth;
  const faceCenterY = (faceBox.y + faceBox.height / 2) / frameHeight;
  const offset = Math.max(
    Math.abs(faceCenterX - 0.5),
    Math.abs(faceCenterY - 0.5),
  );
  if (offset > config.maxCenterOffset) {
    return fail('off_center');
  }

  // 4. Lighting.
  if (input.brightness < config.minBrightness) {
    return fail('too_dark');
  }
  if (input.brightness > config.maxBrightness) {
    return fail('too_bright');
  }

  return { ok: true, hint: null };
}

function fail(hint: QualityHint): QualityResult {
  return { ok: false, hint };
}
