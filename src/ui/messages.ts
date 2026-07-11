/**
 * Human-readable copy for quality hints and challenge prompts.
 *
 * PURE mapping — framework-agnostic, so both the vanilla overlay and the React
 * binding render identical wording. Each entry carries a short title ("k") and
 * a supporting subtitle ("s") to feed the overlay's glass instruction chip, plus
 * an icon key so the chip shows the right animated glyph.
 */

import type { QualityHint } from '../core/quality.js';
import type { ChallengeStep } from '../core/challenge.js';

/** Icon glyphs the instruction chip can show (see overlay chip SVG set). */
export type ChipIcon = 'face' | 'hold' | 'eye' | 'turn' | 'nod';

/** Title + subtitle + icon for one instruction chip state. */
export interface ChipCopy {
  /** Title line (the primary instruction). */
  title: string;
  /** Subtitle line (supporting detail). */
  subtitle: string;
  /** Which chip icon to display. */
  icon: ChipIcon;
}

export const QUALITY_MESSAGES: Record<QualityHint, string> = {
  no_face: 'Position your face in the oval',
  multiple_faces: 'Only one face should be visible',
  too_far: 'Move closer',
  too_close: 'Move back a little',
  off_center: 'Center your face',
  too_dark: 'Find better lighting — too dark',
  too_bright: 'Too bright — reduce the light',
  too_blurry: 'Hold still — keep your face sharp',
};

export const CHALLENGE_PROMPTS: Record<ChallengeStep, string> = {
  blink: 'Blink slowly',
  turn_left: 'Turn your head left',
  turn_right: 'Turn your head right',
  nod_up: 'Look up',
  nod_down: 'Look down',
  turn: 'Slowly turn your head', // legacy any-direction
};

/**
 * Chip copy per quality hint — title/subtitle/icon for the instruction chip.
 * `no_face` uses the "face" glyph (frame your face); every other hint is a
 * "hold still / adjust" case and uses the "hold" glyph.
 */
export const QUALITY_CHIP: Record<QualityHint, ChipCopy> = {
  no_face: {
    title: 'Center your face',
    subtitle: 'Fit your face inside the frame',
    icon: 'face',
  },
  multiple_faces: {
    title: 'One face only',
    subtitle: 'Make sure just you are in view',
    icon: 'hold',
  },
  too_far: {
    title: 'Move closer',
    subtitle: 'Fill the oval with your face',
    icon: 'hold',
  },
  too_close: {
    title: 'Move back a little',
    subtitle: 'Give your face some room',
    icon: 'hold',
  },
  off_center: {
    title: 'Center your face',
    subtitle: 'Line up inside the frame',
    icon: 'hold',
  },
  too_dark: {
    title: 'Find brighter light',
    subtitle: 'It is a little too dark',
    icon: 'hold',
  },
  too_bright: {
    title: 'Reduce the light',
    subtitle: 'It is a little too bright',
    icon: 'hold',
  },
  too_blurry: {
    title: 'Hold still',
    subtitle: 'Keep steady so your face is sharp',
    icon: 'hold',
  },
};

/** Chip copy per challenge step — title/subtitle/icon for the active prompt. */
export const CHALLENGE_CHIP: Record<ChallengeStep, ChipCopy> = {
  blink: {
    title: 'Blink slowly',
    subtitle: 'A gentle, natural blink',
    icon: 'eye',
  },
  turn_left: {
    title: 'Turn your head left',
    subtitle: 'Slowly, to your left',
    icon: 'turn',
  },
  turn_right: {
    title: 'Turn your head right',
    subtitle: 'Slowly, to your right',
    icon: 'turn',
  },
  nod_up: {
    title: 'Look up',
    subtitle: 'Gently lift your chin',
    icon: 'nod',
  },
  nod_down: {
    title: 'Look down',
    subtitle: 'Gently lower your chin',
    icon: 'nod',
  },
  turn: {
    // Legacy any-direction turn (backward-compat with old challenge strings).
    title: 'Turn your head',
    subtitle: 'Slowly, side to side',
    icon: 'turn',
  },
};

export function qualityMessage(hint: QualityHint | null): string | null {
  return hint ? QUALITY_MESSAGES[hint] : null;
}

export function challengePrompt(step: ChallengeStep | null): string | null {
  return step ? CHALLENGE_PROMPTS[step] : null;
}

/** Chip copy for a quality hint (defaults to `no_face` framing when null). */
export function qualityChip(hint: QualityHint | null): ChipCopy {
  return QUALITY_CHIP[hint ?? 'no_face'];
}

/** Chip copy for a challenge step (defaults to `blink` when null). */
export function challengeChip(step: ChallengeStep | null): ChipCopy {
  return CHALLENGE_CHIP[step ?? 'blink'];
}
