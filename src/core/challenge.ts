/**
 * Active-liveness challenge state machine.
 *
 * Given a challenge string (e.g. "blink,turn") and a stream of per-frame
 * signals (EAR + yaw + timestamp), it tracks which challenge steps have been
 * satisfied, IN ORDER, and reports progress, completion, and timeout failure.
 *
 * This is the UX heart of the SDK: the UI reads `state()` every frame to drive
 * the prompt ("Blink", "Turn your head"), the progress ring, and the
 * success/failure overlay. The liveness DECISION is NOT made here — the server
 * re-derives it from the uploaded ear/yaw series and frames (ISO 30107-3 PAD).
 * Client-side completion only means "the guided capture finished".
 *
 * Sequential ordering matters: the machine only evaluates the CURRENT step
 * against the recent signal window, so performing a later gesture early (e.g.
 * turning before the blink prompt) does not satisfy the earlier step.
 */

import { detectedBlink, DEFAULT_BLINK_THRESHOLD } from './blink.js';
import { detectedTurn, DEFAULT_TURN_DEGREES } from './turn.js';

export type ChallengeStep = 'blink' | 'turn';

const VALID_STEPS: readonly ChallengeStep[] = ['blink', 'turn'];

export interface FrameSignal {
  /** Averaged Eye Aspect Ratio for the frame. */
  ear: number;
  /** Head yaw in degrees (left/right rotation) for the frame. */
  yaw: number;
  /** Monotonic timestamp in milliseconds (e.g. performance.now()). */
  t: number;
}

export interface ChallengeConfig {
  blinkThreshold: number;
  turnDegrees: number;
  /** Max time allowed to satisfy the CURRENT step before failing. */
  stepTimeoutMs: number;
  /** How many recent samples to retain per step for gesture evaluation. */
  windowSize: number;
}

export const DEFAULT_CHALLENGE_CONFIG: ChallengeConfig = {
  blinkThreshold: DEFAULT_BLINK_THRESHOLD,
  turnDegrees: DEFAULT_TURN_DEGREES,
  stepTimeoutMs: 10_000,
  windowSize: 60,
};

export type ChallengeFailureReason = 'timeout';

export interface ChallengeState {
  /** The step the user is currently being asked to perform, or null if done/failed. */
  currentStep: ChallengeStep | null;
  /** Steps completed so far, in order. */
  satisfied: ChallengeStep[];
  /** All steps satisfied. */
  completed: boolean;
  /** Terminal failure (e.g. timed out). */
  failed: boolean;
  failureReason: ChallengeFailureReason | null;
  /** 0..1 fraction of steps satisfied. */
  progress: number;
}

export function parseChallenge(challenge: string): ChallengeStep[] {
  const steps = challenge
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (steps.length === 0) {
    throw new Error('Challenge string is empty — expected e.g. "blink,turn"');
  }
  for (const s of steps) {
    if (!VALID_STEPS.includes(s as ChallengeStep)) {
      throw new Error(
        `Unknown challenge step "${s}" — valid steps: ${VALID_STEPS.join(', ')}`,
      );
    }
  }
  return steps as ChallengeStep[];
}

export class ChallengeMachine {
  private readonly steps: ChallengeStep[];
  private readonly config: ChallengeConfig;

  private index = 0;
  private failed = false;
  private failureReason: ChallengeFailureReason | null = null;

  /** Rolling signal window for the CURRENT step (cleared on each advance). */
  private ears: number[] = [];
  private yaws: number[] = [];
  /** Timestamp the current step became active (set on its first frame). */
  private stepStartedAt: number | null = null;

  constructor(challenge: string, config: Partial<ChallengeConfig> = {}) {
    this.steps = parseChallenge(challenge);
    this.config = { ...DEFAULT_CHALLENGE_CONFIG, ...config };
  }

  /** Feed one frame's signals. Returns the resulting state for convenience. */
  feed(signal: FrameSignal): ChallengeState {
    if (this.failed || this.index >= this.steps.length) {
      // Terminal — ignore further input.
      return this.state();
    }

    if (this.stepStartedAt === null) {
      this.stepStartedAt = signal.t;
    }

    this.ears.push(signal.ear);
    this.yaws.push(signal.yaw);
    // Bound the window so long sessions don't grow unbounded.
    if (this.ears.length > this.config.windowSize) {
      this.ears.shift();
      this.yaws.shift();
    }

    const step = this.steps[this.index] as ChallengeStep;
    const satisfied =
      step === 'blink'
        ? detectedBlink(this.ears, this.config.blinkThreshold)
        : detectedTurn(this.yaws, this.config.turnDegrees);

    if (satisfied) {
      this.advance();
      return this.state();
    }

    // Timeout check for the current step.
    if (
      this.stepStartedAt !== null &&
      signal.t - this.stepStartedAt >= this.config.stepTimeoutMs
    ) {
      this.failed = true;
      this.failureReason = 'timeout';
    }

    return this.state();
  }

  state(): ChallengeState {
    const completed = !this.failed && this.index >= this.steps.length;
    const currentStep =
      this.failed || completed ? null : (this.steps[this.index] as ChallengeStep);
    return {
      currentStep,
      satisfied: this.steps.slice(0, this.index),
      completed,
      failed: this.failed,
      failureReason: this.failureReason,
      progress: this.steps.length === 0 ? 1 : this.index / this.steps.length,
    };
  }

  reset(): void {
    this.index = 0;
    this.failed = false;
    this.failureReason = null;
    this.ears = [];
    this.yaws = [];
    this.stepStartedAt = null;
  }

  private advance(): void {
    this.index += 1;
    this.ears = [];
    this.yaws = [];
    // Reset the timeout clock for the next step; it starts on its first frame.
    this.stepStartedAt = null;
  }
}
