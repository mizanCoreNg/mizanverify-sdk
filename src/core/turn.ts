/**
 * Head-turn detection over a series of yaw (left/right head rotation) samples
 * in DEGREES.
 *
 * The turn is measured as the maximum absolute deviation of yaw from the
 * series baseline (the first sample), so it detects a movement of at least
 * `degrees` regardless of the starting head pose or which direction the user
 * turns. Measuring relative to the baseline (rather than to an absolute zero)
 * means a user who is already slightly off-axis still has to actively turn to
 * pass — a static frame at a fixed angle never satisfies it.
 */

export const DEFAULT_TURN_DEGREES = 20;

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
