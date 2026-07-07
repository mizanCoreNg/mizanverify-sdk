/**
 * Eye Aspect Ratio (EAR).
 *
 * Mirrors the server-side reference implementation (engine/liveness_active.py).
 *
 * EAR = (||p2 - p6|| + ||p3 - p5||) / (2 * ||p1 - p4||)
 *
 * where the 6 eye landmarks are ordered:
 *   [ p1 (outer corner), p2 (upper-1), p3 (upper-2),
 *     p4 (inner corner), p5 (lower-2),  p6 (lower-1) ]
 *
 * The ratio is high for an open eye and near zero for a closed eye, is
 * invariant to uniform scaling and in-plane rotation, and varies little
 * across individuals — which is why it is the standard signal for blink-based
 * active liveness.
 *
 * Reference: T. Soukupová & J. Čech, "Real-Time Eye Blink Detection using
 * Facial Landmarks", 21st Computer Vision Winter Workshop, 2016.
 * https://vision.fe.uni-lj.si/cvww2016/proceedings/papers/05.pdf
 */

export type Point2D = readonly [number, number];

function distance(a: Point2D, b: Point2D): number {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return Math.sqrt(dx * dx + dy * dy);
}

export function eyeAspectRatio(points: readonly Point2D[]): number {
  if (points.length !== 6) {
    throw new Error(
      `eyeAspectRatio expects exactly 6 landmark points, received ${points.length}`,
    );
  }
  const [p1, p2, p3, p4, p5, p6] = points as [
    Point2D,
    Point2D,
    Point2D,
    Point2D,
    Point2D,
    Point2D,
  ];

  const vertical = distance(p2, p6) + distance(p3, p5);
  const horizontal = distance(p1, p4);

  if (horizontal === 0) {
    // Degenerate landmarks — treat as no signal rather than dividing by zero.
    return 0;
  }
  return vertical / (2 * horizontal);
}
