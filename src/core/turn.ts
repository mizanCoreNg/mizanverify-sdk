/**
 * Head-turn detection over a series of yaw (left/right head rotation) samples
 * in DEGREES.
 *
 * All detectors here are BASELINE-RELATIVE: they measure the head movement from
 * the series' first sample (its baseline), so a user whose neutral pose is
 * off-axis still has to actively turn to pass, and a static frame held at any
 * fixed angle never satisfies them.
 *
 * Sign convention (shared server↔client — MUST match MizanVerify
 * `engine/liveness_active.py`): yaw NEGATIVE = head turned to the user's own
 * LEFT, POSITIVE = RIGHT. A mismatch means the oval completes an action the
 * server then rejects (the prior turn-detection false-rejection bug).
 */

export const DEFAULT_TURN_DEGREES = 20;

/**
 * Turn in ANY direction (legacy v1 detector): max absolute deviation of yaw
 * from the baseline reaches `degrees`. Kept for the legacy blink+turn challenge
 * and direction-agnostic callers; the randomized-challenge machine uses the
 * signed {@link detectedTurnLeft} / {@link detectedTurnRight} below.
 */
export function detectedTurn(
  yawSeries: readonly number[],
  degrees: number = DEFAULT_TURN_DEGREES,
): boolean {
  if (yawSeries.length < 2) {
    return false;
  }
  const baseline = yawSeries[0] as number;
  let maxDeviation = 0;
  for (const yaw of yawSeries) {
    const deviation = Math.abs(yaw - baseline);
    if (deviation > maxDeviation) {
      maxDeviation = deviation;
    }
  }
  return maxDeviation >= degrees;
}

/**
 * Head turned to the user's LEFT: min(yaw[i] - yaw[0]) <= -degrees.
 * Mirrors server `detected_turn_left`.
 */
export function detectedTurnLeft(
  yawSeries: readonly number[],
  degrees: number = DEFAULT_TURN_DEGREES,
): boolean {
  if (yawSeries.length < 2) {
    return false;
  }
  const baseline = yawSeries[0] as number;
  let minDeviation = 0;
  for (const yaw of yawSeries) {
    const deviation = yaw - baseline;
    if (deviation < minDeviation) {
      minDeviation = deviation;
    }
  }
  return minDeviation <= -degrees;
}

/**
 * Head turned to the user's RIGHT: max(yaw[i] - yaw[0]) >= +degrees.
 * Mirrors server `detected_turn_right`.
 */
export function detectedTurnRight(
  yawSeries: readonly number[],
  degrees: number = DEFAULT_TURN_DEGREES,
): boolean {
  if (yawSeries.length < 2) {
    return false;
  }
  const baseline = yawSeries[0] as number;
  let maxDeviation = 0;
  for (const yaw of yawSeries) {
    const deviation = yaw - baseline;
    if (deviation > maxDeviation) {
      maxDeviation = deviation;
    }
  }
  return maxDeviation >= degrees;
}
