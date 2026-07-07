import { describe, it, expect } from 'vitest';
import { eyeAspectRatio, type Point2D } from '../src/core/eyeAspectRatio.js';

// EAR = (||p2-p6|| + ||p3-p5||) / (2 * ||p1-p4||)
// Landmark order (0-indexed): [p1 outer, p2 top-1, p3 top-2, p4 inner, p5 bottom-2, p6 bottom-1]
// Reference: Soukupová & Čech, "Real-Time Eye Blink Detection using Facial Landmarks" (2016).

describe('eyeAspectRatio', () => {
  // Open eye — tall: from the prompt.
  const openEye: Point2D[] = [
    [0, 0],
    [1, 2],
    [2, 2],
    [3, 0],
    [2, -2],
    [1, -2],
  ];

  // Closed eye — flattened vertically (eyelids together).
  const closedEye: Point2D[] = [
    [0, 0],
    [1, 0.1],
    [2, 0.1],
    [3, 0],
    [2, -0.1],
    [1, -0.1],
  ];

  it('returns a higher ratio for an open eye than a closed eye', () => {
    expect(eyeAspectRatio(openEye)).toBeGreaterThan(eyeAspectRatio(closedEye));
  });

  it('computes the documented open-eye value', () => {
    // vertical: |p2-p6| = 4, |p3-p5| = 4 -> sum 8; horizontal |p1-p4| = 3
    // EAR = 8 / (2*3) = 1.3333...
    expect(eyeAspectRatio(openEye)).toBeCloseTo(8 / 6, 5);
  });

  it('approaches zero for a fully closed eye', () => {
    const fullyClosed: Point2D[] = [
      [0, 0],
      [1, 0],
      [2, 0],
      [3, 0],
      [2, 0],
      [1, 0],
    ];
    expect(eyeAspectRatio(fullyClosed)).toBe(0);
  });

  it('is invariant to uniform scaling (ratio property)', () => {
    const scaled = openEye.map(([x, y]) => [x * 10, y * 10] as Point2D);
    expect(eyeAspectRatio(scaled)).toBeCloseTo(eyeAspectRatio(openEye), 6);
  });

  it('throws when not given exactly 6 points', () => {
    expect(() => eyeAspectRatio(openEye.slice(0, 5))).toThrow();
  });

  it('returns 0 when the horizontal distance is degenerate (avoids div-by-zero)', () => {
    const degenerate: Point2D[] = [
      [1, 0],
      [1, 2],
      [1, 2],
      [1, 0],
      [1, -2],
      [1, -2],
    ];
    expect(eyeAspectRatio(degenerate)).toBe(0);
  });
});
