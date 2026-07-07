/**
 * Blink detection over a series of Eye Aspect Ratio (EAR) samples.
 *
 * A blink is a transient dip: the EAR crosses BELOW the threshold (eyelids
 * close) and then recovers ABOVE it (eyelids reopen). A dip that never
 * recovers is not a completed blink, and a steady-open series never dips —
 * both must return false so that a static photo (no dip) or a covered lens
 * (stuck closed) cannot satisfy the challenge.
 *
 * A typical fully-open EAR sits around 0.25–0.35 and a closed eye approaches
 * zero, so a threshold around 0.21 cleanly separates the two states.
 *
 * Reference: Soukupová & Čech (2016) — the same EAR threshold-crossing signal.
 */

export const DEFAULT_BLINK_THRESHOLD = 0.21;

export function detectedBlink(
  earSeries: readonly number[],
  threshold: number = DEFAULT_BLINK_THRESHOLD,
): boolean {
  if (earSeries.length < 3) {
    return false;
  }

  let sawClose = false;
  for (const ear of earSeries) {
    if (!sawClose) {
      // Waiting for the eyelids to close (EAR drops below threshold).
      if (ear < threshold) {
        sawClose = true;
      }
    } else {
      // Already closed — a recovery above threshold completes the blink.
      if (ear >= threshold) {
        return true;
      }
    }
  }
  return false;
}
