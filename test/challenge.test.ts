/**
 * Unit tests for the randomized-challenge state machine (protocol v2).
 *
 * Covers: parsing the SERVER challenge string into the ordered action list,
 * sequencing through the 5-action pool in order, direction-specific detection
 * (a wrong-direction gesture does not advance), per-step series recording for
 * the v2 upload, backward-compat with the legacy "blink,turn" string, and the
 * timeout failure path.
 */

import { describe, it, expect } from 'vitest';
import {
  ChallengeMachine,
  parseChallenge,
  type ChallengeStep,
  type FrameSignal,
} from '../src/core/challenge.js';

/** Neutral frame (no gesture) at time t. */
function neutral(t: number): FrameSignal {
  return { ear: 0.3, yaw: 0, pitch: 0, t };
}

/** Feed a list of frames and return the final state. */
function drive(machine: ChallengeMachine, frames: FrameSignal[]) {
  let state = machine.state();
  for (const f of frames) state = machine.feed(f);
  return state;
}

describe('parseChallenge', () => {
  it('parses a comma-joined server challenge into the ordered action list', () => {
    expect(parseChallenge('turn_left,blink,nod_up')).toEqual<ChallengeStep[]>([
      'turn_left',
      'blink',
      'nod_up',
    ]);
  });

  it('trims whitespace and ignores empty segments', () => {
    expect(parseChallenge(' blink , turn_right ')).toEqual([
      'blink',
      'turn_right',
    ]);
    expect(parseChallenge(' blink , turn , ')).toEqual(['blink', 'turn']);
  });

  it('accepts every action in the pool', () => {
    expect(
      parseChallenge('blink,turn_left,turn_right,nod_up,nod_down'),
    ).toHaveLength(5);
  });

  it('tolerates the LEGACY "blink,turn" string (backward-compat, no throw)', () => {
    // Old/pre-v2 challenge strings the SDK might still receive must parse — the
    // legacy `turn` maps to any-direction turn detection, not a throw.
    expect(parseChallenge('blink,turn')).toEqual(['blink', 'turn']);
  });

  it('throws on an unknown action (fail-closed) and on empty', () => {
    expect(() => parseChallenge('blink,wiggle')).toThrow(/Unknown challenge step/);
    expect(() => parseChallenge('')).toThrow(/empty/);
  });
});

describe('legacy turn (any-direction) backward-compat', () => {
  it('advances on a turn in EITHER direction', () => {
    const left = new ChallengeMachine('turn');
    expect(
      drive(left, [neutral(0), { ear: 0.3, yaw: -25, pitch: 0, t: 100 }]).completed,
    ).toBe(true);

    const right = new ChallengeMachine('turn');
    expect(
      drive(right, [neutral(0), { ear: 0.3, yaw: 25, pitch: 0, t: 100 }]).completed,
    ).toBe(true);
  });

  it('drives the full legacy "blink,turn" happy path to complete', () => {
    const m = new ChallengeMachine('blink,turn');
    expect(m.state().currentStep).toBe('blink');

    // blink — EAR dips then recovers.
    let s = drive(m, [
      { ear: 0.3, yaw: 0, pitch: 0, t: 0 },
      { ear: 0.12, yaw: 0, pitch: 0, t: 100 },
      { ear: 0.3, yaw: 0, pitch: 0, t: 200 },
    ]);
    expect(s.satisfied).toEqual(['blink']);
    expect(s.currentStep).toBe('turn');

    // turn — any-direction.
    s = drive(m, [
      { ear: 0.3, yaw: 0, pitch: 0, t: 300 },
      { ear: 0.3, yaw: 30, pitch: 0, t: 400 },
    ]);
    expect(s.completed).toBe(true);
    expect(s.currentStep).toBeNull();
    expect(s.progress).toBe(1);
  });
});

describe('ChallengeMachine sequencing', () => {
  it('starts at the first step, not complete', () => {
    const m = new ChallengeMachine('turn_left,blink,nod_up');
    const s = m.state();
    expect(s.currentStep).toBe('turn_left');
    expect(s.completed).toBe(false);
    expect(s.satisfied).toEqual([]);
    expect(s.progress).toBe(0);
  });

  it('drives steps IN ORDER from the parsed challenge string', () => {
    const m = new ChallengeMachine('turn_left,blink,nod_up');
    expect(m.state().currentStep).toBe('turn_left');

    // Step 1: turn_left — yaw goes negative past -20.
    let s = drive(m, [neutral(0), { ear: 0.3, yaw: -25, pitch: 0, t: 100 }]);
    expect(s.satisfied).toEqual(['turn_left']);
    expect(s.currentStep).toBe('blink');

    // Step 2: blink — EAR dips then recovers.
    s = drive(m, [
      { ear: 0.3, yaw: 0, pitch: 0, t: 200 },
      { ear: 0.1, yaw: 0, pitch: 0, t: 260 },
      { ear: 0.3, yaw: 0, pitch: 0, t: 320 },
    ]);
    expect(s.satisfied).toEqual(['turn_left', 'blink']);
    expect(s.currentStep).toBe('nod_up');

    // Step 3: nod_up — pitch rises past +15.
    s = drive(m, [
      { ear: 0.3, yaw: 0, pitch: 0, t: 400 },
      { ear: 0.3, yaw: 0, pitch: 18, t: 460 },
    ]);
    expect(s.completed).toBe(true);
    expect(s.currentStep).toBeNull();
    expect(s.progress).toBe(1);
  });

  it('does NOT advance turn_left on a RIGHT turn (wrong direction)', () => {
    const m = new ChallengeMachine('turn_left,blink');
    const s = drive(m, [
      neutral(0),
      { ear: 0.3, yaw: 25, pitch: 0, t: 100 }, // right turn — must not satisfy
      { ear: 0.3, yaw: 30, pitch: 0, t: 200 },
    ]);
    expect(s.satisfied).toEqual([]);
    expect(s.currentStep).toBe('turn_left');
  });

  it('does NOT advance nod_up on a DOWN nod (wrong direction)', () => {
    const m = new ChallengeMachine('nod_up');
    const s = drive(m, [neutral(0), { ear: 0.3, yaw: 0, pitch: -25, t: 100 }]);
    expect(s.completed).toBe(false);
    expect(s.currentStep).toBe('nod_up');
  });

  it('does not complete out of order — a later gesture early does not satisfy an earlier step', () => {
    const m = new ChallengeMachine('blink,turn_right');
    // Perform the RIGHT turn first while the current step is blink.
    drive(m, [neutral(0), { ear: 0.3, yaw: 30, pitch: 0, t: 100 }]);
    const s = m.state();
    expect(s.satisfied).toEqual([]);
    expect(s.currentStep).toBe('blink');
    expect(s.completed).toBe(false);
  });

  it('records the per-step series for the v2 upload, in challenge order', () => {
    const m = new ChallengeMachine('turn_right,nod_down');
    drive(m, [
      { ear: 0.3, yaw: 0, pitch: 0, t: 0 },
      { ear: 0.3, yaw: 26, pitch: 0, t: 100 }, // completes turn_right
    ]);
    drive(m, [
      { ear: 0.3, yaw: 0, pitch: 0, t: 200 },
      { ear: 0.3, yaw: 0, pitch: -20, t: 300 }, // completes nod_down
    ]);

    const steps = m.stepSeries();
    expect(steps.map((s) => s.action)).toEqual(['turn_right', 'nod_down']);
    // Step 1 recorded its yaw movement; step 2 recorded its pitch movement.
    expect(steps[0]!.yawSeries).toEqual([0, 26]);
    expect(steps[1]!.pitchSeries).toEqual([0, -20]);
    // Every step carries all three series (even if flat) for the wire shape.
    for (const step of steps) {
      expect(step.earSeries.length).toBe(2);
      expect(step.yawSeries.length).toBe(2);
      expect(step.pitchSeries.length).toBe(2);
    }
  });

  it('fails the current step on timeout', () => {
    const m = new ChallengeMachine('blink', { stepTimeoutMs: 500 });
    const s = drive(m, [neutral(0), neutral(200), neutral(600)]);
    expect(s.failed).toBe(true);
    expect(s.failureReason).toBe('timeout');
    expect(s.completed).toBe(false);
  });

  it('does not time out if the step is satisfied before the deadline', () => {
    const m = new ChallengeMachine('turn_left,blink', { stepTimeoutMs: 5000 });
    const s = drive(m, [neutral(0), { ear: 0.3, yaw: -25, pitch: 0, t: 100 }]);
    expect(s.failed).toBe(false);
    expect(s.satisfied).toEqual(['turn_left']);
  });

  it('ignores frames once failed (terminal state)', () => {
    const m = new ChallengeMachine('blink', { stepTimeoutMs: 1000 });
    m.feed(neutral(0));
    m.feed(neutral(2000)); // times out
    expect(m.state().failed).toBe(true);
    // A late blink must not resurrect it.
    drive(m, [
      { ear: 0.3, yaw: 0, pitch: 0, t: 3000 },
      { ear: 0.12, yaw: 0, pitch: 0, t: 3100 },
      { ear: 0.3, yaw: 0, pitch: 0, t: 3200 },
    ]);
    expect(m.state().completed).toBe(false);
    expect(m.state().failed).toBe(true);
  });

  it('supports a single-step challenge', () => {
    const m = new ChallengeMachine('blink');
    expect(m.state().currentStep).toBe('blink');
    drive(m, [
      { ear: 0.3, yaw: 0, pitch: 0, t: 0 },
      { ear: 0.12, yaw: 0, pitch: 0, t: 100 },
      { ear: 0.3, yaw: 0, pitch: 0, t: 200 },
    ]);
    const s = m.state();
    expect(s.completed).toBe(true);
    expect(s.currentStep).toBeNull();
  });

  it('reset() returns the machine to the initial state', () => {
    const m = new ChallengeMachine('turn_left,blink');
    drive(m, [neutral(0), { ear: 0.3, yaw: -25, pitch: 0, t: 100 }]);
    m.reset();
    const s = m.state();
    expect(s.satisfied).toEqual([]);
    expect(s.currentStep).toBe('turn_left');
    expect(s.failed).toBe(false);
    expect(s.completed).toBe(false);
    expect(m.stepSeries()).toEqual([]);
  });
});
