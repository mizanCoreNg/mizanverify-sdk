/**
 * Head-nod detection over a series of pitch (up/down head rotation) samples in
 * DEGREES.
 *
 * Baseline-relative like the turn detectors: the movement is measured from the
 * series' first sample, so a user whose neutral pitch is off-axis still has to
 * actively nod, and a static frame at any fixed angle never passes.
 *
 * Sign convention (shared server↔client — MUST match MizanVerify
 * `engine/liveness_active.py`): pitch POSITIVE = looking UP (chin up),
 * NEGATIVE = looking DOWN. A mismatch means the oval completes a nod the server
 * then rejects.
 */

export const DEFAULT_NOD_DEGREES = 15;

/**
 * Chin UP (looking up): max(pitch[i] - pitch[0]) >= +degrees.
 * Mirrors server `detected_nod_up`.
 */
export function detectedNodUp(
  pitchSeries: readonly number[],
  degrees: number = DEFAULT_NOD_DEGREES,
): boolean {
  if (pitchSeries.length < 2) {
    return false;
  }
  const baseline = pitchSeries[0] as number;
  let maxDeviation = 0;
  for (const pitch of pitchSeries) {
    const deviation = pitch - baseline;
    if (deviation > maxDeviation) {
      maxDeviation = deviation;
    }
  }
  return maxDeviation >= degrees;
}

/**
 * Chin DOWN (looking down): min(pitch[i] - pitch[0]) <= -degrees.
 * Mirrors server `detected_nod_down`.
 */
export function detectedNodDown(
  pitchSeries: readonly number[],
  degrees: number = DEFAULT_NOD_DEGREES,
): boolean {
  if (pitchSeries.length < 2) {
    return false;
  }
  const baseline = pitchSeries[0] as number;
  let minDeviation = 0;
  for (const pitch of pitchSeries) {
    const deviation = pitch - baseline;
    if (deviation < minDeviation) {
      minDeviation = deviation;
    }
  }
  return minDeviation <= -degrees;
}
