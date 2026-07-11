/**
 * Active-liveness challenge state machine (protocol v2 — randomized sequence).
 *
 * Given a challenge string (e.g. "turn_left,blink,nod_up") — supplied by the
 * SERVER at session creation — and a stream of per-frame signals (EAR + signed
 * yaw + signed pitch + timestamp), it tracks which challenge steps have been
 * satisfied, IN ORDER, and reports progress, completion, and timeout failure.
 * It also records the per-step ear/yaw/pitch series so the controller can
 * upload them as the v2 `steps` array.
 *
 * This is the UX heart of the SDK: the UI reads `state()` every frame to drive
 * the per-action prompt ("Blink", "Turn your head left", "Look up"), the
 * progress ring, and the success/failure overlay. The liveness DECISION is NOT
 * made here — the server re-derives it from the uploaded per-step series and
 * frames (ISO 30107-3 PAD), validating each step's SERIES against its OWN
 * expected action (never the client's label). Client-side completion only means
 * "the guided capture finished".
 *
 * Sequential ordering matters: the machine only evaluates the CURRENT step
 * against that step's own signal series, so performing a later gesture early
 * does not satisfy an earlier step.
 *
 * Sign conventions (shared server↔client — MUST match MizanVerify
 * `engine/liveness_active.py`):
 *   yaw   : NEGATIVE = user's LEFT, POSITIVE = RIGHT.
 *   pitch : POSITIVE = looking UP, NEGATIVE = looking DOWN.
 */

import { detectedBlink, DEFAULT_BLINK_THRESHOLD } from './blink.js';
import {
  detectedTurn,
  detectedTurnLeft,
  detectedTurnRight,
  DEFAULT_TURN_DEGREES,
} from './turn.js';
import { detectedNodUp, detectedNodDown, DEFAULT_NOD_DEGREES } from './nod.js';

/**
 * The randomized-challenge action pool (protocol v2), plus the LEGACY `turn`
 * token. The server issues one of the 5 directional/pool actions per step; the
 * legacy `turn` (turn in ANY direction) is retained ONLY so an older/pre-v2
 * challenge string ("blink,turn") the SDK might still receive parses and drives
 * the oval exactly as before — it is never emitted by a v2 server.
 */
export type ChallengeStep =
  | 'blink'
  | 'turn_left'
  | 'turn_right'
  | 'nod_up'
  | 'nod_down'
  | 'turn';

const VALID_STEPS: readonly ChallengeStep[] = [
  'blink',
  'turn_left',
  'turn_right',
  'nod_up',
  'nod_down',
  'turn', // legacy any-direction turn (backward-compat only)
];

export interface FrameSignal {
  /** Averaged Eye Aspect Ratio for the frame. */
  ear: number;
  /** Signed head yaw in degrees (NEGATIVE = user's LEFT, POSITIVE = RIGHT). */
  yaw: number;
  /** Signed head pitch in degrees (POSITIVE = UP, NEGATIVE = DOWN). */
  pitch: number;
  /** Monotonic timestamp in milliseconds (e.g. performance.now()). */
  t: number;
}

/** The per-step series recorded while the user performed that step. */
export interface ChallengeStepSeries {
  action: ChallengeStep;
  earSeries: number[];
  yawSeries: number[];
  pitchSeries: number[];
}

export interface ChallengeConfig {
  blinkThreshold: number;
  /** Yaw degrees for a turn_left / turn_right to fire (baseline-relative). */
  turnDegrees: number;
  /** Pitch degrees for a nod_up / nod_down to fire (baseline-relative). */
  nodDegrees: number;
  /** Max time allowed to satisfy the CURRENT step before failing. */
  stepTimeoutMs: number;
  /** How many recent samples to retain per step for gesture evaluation. */
  windowSize: number;
}

export const DEFAULT_CHALLENGE_CONFIG: ChallengeConfig = {
  blinkThreshold: DEFAULT_BLINK_THRESHOLD,
  turnDegrees: DEFAULT_TURN_DEGREES,
  nodDegrees: DEFAULT_NOD_DEGREES,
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
    throw new Error(
      'Challenge string is empty — expected e.g. "turn_left,blink,nod_up"',
    );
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

/**
 * Evaluate whether a step's recorded series exhibits its action. Uses the SAME
 * baseline-relative signed rules + thresholds as the server so the client
 * advances exactly when the server would accept the step.
 */
function detectedStep(
  step: ChallengeStep,
  series: { ears: number[]; yaws: number[]; pitches: number[] },
  config: ChallengeConfig,
): boolean {
  switch (step) {
    case 'blink':
      return detectedBlink(series.ears, config.blinkThreshold);
    case 'turn_left':
      return detectedTurnLeft(series.yaws, config.turnDegrees);
    case 'turn_right':
      return detectedTurnRight(series.yaws, config.turnDegrees);
    case 'nod_up':
      return detectedNodUp(series.pitches, config.nodDegrees);
    case 'nod_down':
      return detectedNodDown(series.pitches, config.nodDegrees);
    case 'turn':
      // Legacy any-direction turn (backward-compat with old challenge strings).
      return detectedTurn(series.yaws, config.turnDegrees);
    default:
      return false;
  }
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
  private pitches: number[] = [];
  /** Timestamp the current step became active (set on its first frame). */
  private stepStartedAt: number | null = null;

  /**
   * The full (un-windowed) per-step series, appended as each step completes, so
   * the controller can upload the v2 `steps` array. The CURRENT (in-progress)
   * step's series is accumulated in `currentEars`/`currentYaws`/`currentPitches`
   * and flushed here on advance.
   */
  private readonly completedSeries: ChallengeStepSeries[] = [];
  private currentEars: number[] = [];
  private currentYaws: number[] = [];
  private currentPitches: number[] = [];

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

    // Full per-step accumulation (uploaded verbatim to the server).
    this.currentEars.push(signal.ear);
    this.currentYaws.push(signal.yaw);
    this.currentPitches.push(signal.pitch);

    // Bounded rolling window for gesture evaluation.
    this.ears.push(signal.ear);
    this.yaws.push(signal.yaw);
    this.pitches.push(signal.pitch);
    if (this.ears.length > this.config.windowSize) {
      this.ears.shift();
      this.yaws.shift();
      this.pitches.shift();
    }

    const step = this.steps[this.index] as ChallengeStep;
    const satisfied = detectedStep(
      step,
      { ears: this.ears, yaws: this.yaws, pitches: this.pitches },
      this.config,
    );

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

  /**
   * The per-step series recorded for every COMPLETED step, in order — the
   * payload for the v2 `steps` upload. Only complete once the machine reports
   * `completed`; a partial capture returns only the steps finished so far.
   */
  stepSeries(): ChallengeStepSeries[] {
    return this.completedSeries.map((s) => ({
      action: s.action,
      earSeries: [...s.earSeries],
      yawSeries: [...s.yawSeries],
      pitchSeries: [...s.pitchSeries],
    }));
  }

  reset(): void {
    this.index = 0;
    this.failed = false;
    this.failureReason = null;
    this.ears = [];
    this.yaws = [];
    this.pitches = [];
    this.stepStartedAt = null;
    this.completedSeries.length = 0;
    this.currentEars = [];
    this.currentYaws = [];
    this.currentPitches = [];
  }

  private advance(): void {
    // Flush the completed step's full series for upload.
    this.completedSeries.push({
      action: this.steps[this.index] as ChallengeStep,
      earSeries: this.currentEars,
      yawSeries: this.currentYaws,
      pitchSeries: this.currentPitches,
    });
    this.currentEars = [];
    this.currentYaws = [];
    this.currentPitches = [];

    this.index += 1;
    this.ears = [];
    this.yaws = [];
    this.pitches = [];
    // Reset the timeout clock for the next step; it starts on its first frame.
    this.stepStartedAt = null;
  }
}
