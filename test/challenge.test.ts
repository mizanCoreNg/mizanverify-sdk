import { describe, it, expect } from 'vitest';
import {
  ChallengeMachine,
  parseChallenge,
  type ChallengeStep,
} from '../src/core/challenge.js';

describe('parseChallenge', () => {
  it('parses a comma-separated challenge string into steps', () => {
    expect(parseChallenge('blink,turn')).toEqual<ChallengeStep[]>(['blink', 'turn']);
  });

  it('trims whitespace and ignores empties', () => {
    expect(parseChallenge(' blink , turn , ')).toEqual(['blink', 'turn']);
  });

  it('throws on an unknown step', () => {
    expect(() => parseChallenge('blink,wiggle')).toThrow();
  });

  it('throws on an empty challenge', () => {
    expect(() => parseChallenge('')).toThrow();
  });
});

describe('ChallengeMachine', () => {
  const openEar = 0.30;
  const closedEar = 0.12;

  function feedBlink(m: ChallengeMachine, t: number): number {
    // open -> closed -> open, all at a stable yaw.
    m.feed({ ear: openEar, yaw: 0, t });
    m.feed({ ear: closedEar, yaw: 0, t: t + 100 });
    m.feed({ ear: openEar, yaw: 0, t: t + 200 });
    return t + 200;
  }

  function feedTurn(m: ChallengeMachine, t: number): number {
    m.feed({ ear: openEar, yaw: 0, t });
    m.feed({ ear: openEar, yaw: 30, t: t + 100 });
    return t + 100;
  }

  it('starts at the first step, not complete', () => {
    const m = new ChallengeMachine('blink,turn');
    const s = m.state();
    expect(s.currentStep).toBe('blink');
    expect(s.completed).toBe(false);
    expect(s.satisfied).toEqual([]);
    expect(s.progress).toBe(0);
  });

  it('advances through the full blink,turn happy path to complete', () => {
    const m = new ChallengeMachine('blink,turn');
    let t = feedBlink(m, 0);
    let s = m.state();
    expect(s.satisfied).toEqual(['blink']);
    expect(s.currentStep).toBe('turn');
    expect(s.completed).toBe(false);
    expect(s.progress).toBeCloseTo(0.5);

    feedTurn(m, t + 100);
    s = m.state();
    expect(s.satisfied).toEqual(['blink', 'turn']);
    expect(s.completed).toBe(true);
    expect(s.currentStep).toBeNull();
    expect(s.progress).toBe(1);
  });

  it('does not complete out of order — a turn before the blink does not satisfy blink', () => {
    const m = new ChallengeMachine('blink,turn');
    // Perform the TURN first while the current step is blink.
    feedTurn(m, 0);
    const s = m.state();
    // The turn must not advance the blink step.
    expect(s.satisfied).toEqual([]);
    expect(s.currentStep).toBe('blink');
    expect(s.completed).toBe(false);
  });

  it('does not complete on a partial challenge (blink only)', () => {
    const m = new ChallengeMachine('blink,turn');
    feedBlink(m, 0);
    const s = m.state();
    expect(s.completed).toBe(false);
    expect(s.currentStep).toBe('turn');
  });

  it('fails on timeout when the active step is not satisfied in time', () => {
    const m = new ChallengeMachine('blink,turn', { stepTimeoutMs: 5000 });
    // First frame establishes t0.
    m.feed({ ear: openEar, yaw: 0, t: 0 });
    // Jump past the timeout with no blink.
    m.feed({ ear: openEar, yaw: 0, t: 6000 });
    const s = m.state();
    expect(s.failed).toBe(true);
    expect(s.failureReason).toBe('timeout');
    expect(s.completed).toBe(false);
  });

  it('does not time out if the step is satisfied before the deadline', () => {
    const m = new ChallengeMachine('blink,turn', { stepTimeoutMs: 5000 });
    feedBlink(m, 0); // completes well under 5s
    const s = m.state();
    expect(s.failed).toBe(false);
    expect(s.satisfied).toEqual(['blink']);
  });

  it('ignores frames once failed (terminal state)', () => {
    const m = new ChallengeMachine('blink', { stepTimeoutMs: 1000 });
    m.feed({ ear: openEar, yaw: 0, t: 0 });
    m.feed({ ear: openEar, yaw: 0, t: 2000 }); // times out
    expect(m.state().failed).toBe(true);
    // A late blink must not resurrect it.
    feedBlink(m, 3000);
    expect(m.state().completed).toBe(false);
    expect(m.state().failed).toBe(true);
  });

  it('supports a single-step challenge', () => {
    const m = new ChallengeMachine('blink');
    expect(m.state().currentStep).toBe('blink');
    feedBlink(m, 0);
    const s = m.state();
    expect(s.completed).toBe(true);
    expect(s.currentStep).toBeNull();
  });

  it('reset() returns the machine to the initial state', () => {
    const m = new ChallengeMachine('blink,turn');
    feedBlink(m, 0);
    m.reset();
    const s = m.state();
    expect(s.satisfied).toEqual([]);
    expect(s.currentStep).toBe('blink');
    expect(s.failed).toBe(false);
    expect(s.completed).toBe(false);
  });
});
