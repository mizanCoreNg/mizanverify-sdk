/**
 * Human-readable copy for quality hints and challenge prompts.
 *
 * PURE mapping — framework-agnostic, so both the vanilla overlay and the React
 * binding render identical wording.
 */

import type { QualityHint } from '../core/quality.js';
import type { ChallengeStep } from '../core/challenge.js';

export const QUALITY_MESSAGES: Record<QualityHint, string> = {
  no_face: 'Position your face in the oval',
  multiple_faces: 'Only one face should be visible',
  too_far: 'Move closer',
  too_close: 'Move back a little',
  off_center: 'Center your face',
  too_dark: 'Find better lighting — too dark',
  too_bright: 'Too bright — reduce the light',
};

export const CHALLENGE_PROMPTS: Record<ChallengeStep, string> = {
  blink: 'Blink slowly',
  turn: 'Slowly turn your head',
};

export function qualityMessage(hint: QualityHint | null): string | null {
  return hint ? QUALITY_MESSAGES[hint] : null;
}

export function challengePrompt(step: ChallengeStep | null): string | null {
  return step ? CHALLENGE_PROMPTS[step] : null;
}
