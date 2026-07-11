/**
 * Frame quality gate — pure functions over face-detection outputs.
 *
 * Runs BEFORE frames are worth capturing/streaming: exactly one face present,
 * face sized to fill the guide oval (not too far, not too close), reasonably
 * centered, adequate brightness, and sharp (not motion-blurred / out of focus).
 * Returns a single actionable hint so the UI can show one clear instruction at
 * a time ("move closer", "too dark", "hold still", …).
 *
 * All geometry is expressed in the normalised frame space where the face box
 * coordinates and frame dimensions share the same units (typically [0,1]).
 * Poor-quality frames should not be uploaded — the server's PAD accuracy
 * depends on well-framed, well-lit, sharp captures.
 */

export type QualityHint =
  | 'no_face'
  | 'multiple_faces'
  | 'too_far'
  | 'too_close'
  | 'off_center'
  | 'too_dark'
  | 'too_bright'
  | 'too_blurry';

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
  /**
   * Focus measure — variance of the Laplacian over the grayscale frame,
   * computed on luminance normalised to 0..1 (so the metric is independent of
   * capture resolution/bit-depth). Higher = sharper; a blurry/out-of-focus
   * frame trends toward 0. See {@link laplacianVarianceSharpness}.
   *
   * Optional so callers that cannot cheaply measure focus (or legacy callers)
   * simply skip the blur gate rather than fail-closed on a missing signal.
   *
   * `| undefined` is explicit so callers may pass a computed-but-absent focus
   * value (e.g. `sampler(video)` returning `undefined`) directly under the
   * SDK's `exactOptionalPropertyTypes` — both an omitted key and an explicit
   * `undefined` skip the blur gate.
   */
  sharpness?: number | undefined;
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
  /**
   * Minimum focus measure (variance of the Laplacian over 0..1 luminance)
   * before a frame is considered sharp enough to capture. Frames below this
   * floor produce the `too_blurry` hint and never reach the challenge machine
   * / upload. Only enforced when the input supplies a `sharpness` value.
   *
   * Expressed on the 0..1-luminance scale: multiply by 255² (≈65025) to relate
   * it to the classic OpenCV raw-grayscale threshold (values ~50–130). The
   * default 0.0009 ≈ a raw-grayscale variance of ~58, a conservative floor that
   * clears in-focus selfies while rejecting motion/out-of-focus blur. Tunable.
   */
  minSharpness: number;
}

export const DEFAULT_QUALITY_CONFIG: QualityConfig = {
  // Bumped 0.35 → 0.40 so the face sits closer/larger in-frame, giving the
  // server's antispoof (PAD) + face-match models more usable detail.
  minFaceRatio: 0.4,
  maxFaceRatio: 0.9,
  maxCenterOffset: 0.15,
  minBrightness: 0.2,
  maxBrightness: 0.9,
  minSharpness: 0.0009,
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

  // 5. Focus / sharpness — a well-lit, well-framed but BLURRY frame (motion
  //    blur or out-of-focus) is a top cause of borderline antispoof/face-match
  //    failures server-side. Only gate when a sharpness signal is supplied.
  if (input.sharpness !== undefined && input.sharpness < config.minSharpness) {
    return fail('too_blurry');
  }

  return { ok: true, hint: null };
}

function fail(hint: QualityHint): QualityResult {
  return { ok: false, hint };
}

/**
 * Variance-of-Laplacian focus measure over a grayscale image.
 *
 * The classic OpenCV blur metric (Pech-Pacheco et al. 2000): convolve the
 * grayscale image with the 3×3 Laplacian kernel and take the variance of the
 * response. Low variance ⇒ few sharp edges ⇒ blurry; high variance ⇒ crisp
 * edges ⇒ in focus.
 *
 * `gray` MUST be normalised luminance in 0..1 (so the returned metric is
 * independent of bit-depth/resolution and comparable to `minSharpness`). Border
 * pixels are skipped. Returns 0 for images too small to have an interior.
 *
 * Pure + cheap enough to run per frame on a downscaled canvas.
 */
export function laplacianVarianceSharpness(
  gray: ArrayLike<number>,
  width: number,
  height: number,
): number {
  if (width < 3 || height < 3) return 0;

  let sum = 0;
  let sumSq = 0;
  let n = 0;

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      // 4-neighbour Laplacian: 4*center - (up + down + left + right). The
      // interior-only loop bounds guarantee every index is valid; `?? 0`
      // satisfies noUncheckedIndexedAccess without changing the arithmetic.
      const lap =
        4 * (gray[i] ?? 0) -
        (gray[i - 1] ?? 0) -
        (gray[i + 1] ?? 0) -
        (gray[i - width] ?? 0) -
        (gray[i + width] ?? 0);
      sum += lap;
      sumSq += lap * lap;
      n++;
    }
  }

  if (n === 0) return 0;
  const mean = sum / n;
  const variance = sumSq / n - mean * mean;
  // Clamp tiny negatives from floating-point error.
  return variance > 0 ? variance : 0;
}

/**
 * Stable-capture gate — true iff the last `minConsecutive` quality results are
 * ALL ok. Prevents a single fleeting good frame amid bad ones from completing
 * the capture. Pure so it is unit-testable.
 *
 * `history` is the running sequence of per-frame `quality.ok` booleans (most
 * recent last). Returns false until at least `minConsecutive` entries exist and
 * every one of the trailing `minConsecutive` is true.
 */
export function hasStableQuality(
  history: readonly boolean[],
  minConsecutive: number,
): boolean {
  if (minConsecutive <= 0) return true;
  if (history.length < minConsecutive) return false;
  for (let i = history.length - minConsecutive; i < history.length; i++) {
    if (!history[i]) return false;
  }
  return true;
}

/**
 * Default number of consecutive quality-ok frames required before the capture
 * may complete/upload. At the default 5fps capture cadence this is ~0.8s of
 * sustained good framing.
 */
export const DEFAULT_MIN_STABLE_FRAMES = 4;
