/**
 * MediaPipe FaceMesh adapter — extracts per-frame EAR, yaw, face box and face
 * count from a video frame, feeding the pure core (eyeAspectRatio / challenge /
 * quality).
 *
 * INTEGRATION LAYER (browser-only): loads the @mediapipe/tasks-vision
 * FaceLandmarker WASM and runs inference against a live <video>. Not unit
 * tested here; the landmark→signal maths below reuses the unit-tested core.
 * See README for browser/e2e testing notes.
 *
 * Landmark indices (MediaPipe FaceMesh, 468/478-point topology):
 *   Left eye  EAR : [33, 160, 158, 133, 153, 144]
 *   Right eye EAR : [263, 387, 385, 362, 380, 373]
 *   Yaw estimate  : nose tip (1) horizontal position between the outer eye
 *                   corners (33 left, 263 right), mapped to ~±90deg.
 * References:
 *   https://www.sanderdesnaijer.com/blog/mediapipe-face-mesh-landmarks
 *   https://github.com/google-ai-edge/mediapipe/issues/1615
 */

import {
  FaceLandmarker,
  FilesetResolver,
  type FaceLandmarkerResult,
} from '@mediapipe/tasks-vision';
import { eyeAspectRatio, type Point2D } from '../core/eyeAspectRatio.js';
import type { FaceBox } from '../core/quality.js';

// EAR landmark rings, ordered [outer, upper1, upper2, inner, lower2, lower1].
const LEFT_EYE = [33, 160, 158, 133, 153, 144] as const;
const RIGHT_EYE = [263, 387, 385, 362, 380, 373] as const;
const NOSE_TIP = 1;
const LEFT_EYE_OUTER = 33;
const RIGHT_EYE_OUTER = 263;

export interface FaceSignals {
  faceCount: number;
  /** Averaged EAR of both eyes, or null when no face. */
  ear: number | null;
  /** Estimated yaw in degrees, or null when no face. */
  yaw: number | null;
  /** Normalised face box in [0,1] frame space, or null when no face. */
  faceBox: FaceBox | null;
}

export interface FaceMeshOptions {
  /** URL/path to the FaceLandmarker .task model asset. */
  modelAssetPath: string;
  /** Base path/URL that hosts the tasks-vision WASM bundle. */
  wasmBasePath: string;
}

export class FaceMeshExtractor {
  private landmarker: FaceLandmarker | null = null;
  private readonly options: FaceMeshOptions;

  constructor(options: FaceMeshOptions) {
    this.options = options;
  }

  async init(): Promise<void> {
    const fileset = await FilesetResolver.forVisionTasks(
      this.options.wasmBasePath,
    );
    this.landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: this.options.modelAssetPath },
      runningMode: 'VIDEO',
      numFaces: 2, // detect >1 face so the quality gate can flag it.
    });
  }

  /** Run inference for one video frame and reduce it to core signals. */
  extract(video: HTMLVideoElement, timestampMs: number): FaceSignals {
    if (!this.landmarker) {
      throw new Error('FaceMeshExtractor.init() must be awaited before extract()');
    }
    const result: FaceLandmarkerResult = this.landmarker.detectForVideo(
      video,
      timestampMs,
    );
    const faceCount = result.faceLandmarks.length;
    if (faceCount === 0) {
      return { faceCount: 0, ear: null, yaw: null, faceBox: null };
    }

    const landmarks = result.faceLandmarks[0]!;
    const leftEar = eyeAspectRatio(pick(landmarks, LEFT_EYE));
    const rightEar = eyeAspectRatio(pick(landmarks, RIGHT_EYE));
    const ear = (leftEar + rightEar) / 2;
    const yaw = estimateYaw(landmarks);
    const faceBox = boundingBox(landmarks);

    return { faceCount, ear, yaw, faceBox };
  }

  close(): void {
    this.landmarker?.close();
    this.landmarker = null;
  }
}

type NormalizedLandmark = { x: number; y: number; z?: number };

function pick(
  landmarks: readonly NormalizedLandmark[],
  indices: readonly number[],
): Point2D[] {
  return indices.map((i) => {
    const p = landmarks[i]!;
    return [p.x, p.y] as Point2D;
  });
}

/**
 * Estimate yaw from the nose tip's horizontal position relative to the two
 * outer eye corners. When the nose sits mid-way between the eyes the head faces
 * forward (0deg); as the head turns the nose shifts toward one eye. Mapped to
 * roughly ±90deg. This is a lightweight monocular proxy — good enough to drive
 * the "turn your head" challenge; the server owns the authoritative decision.
 */
function estimateYaw(landmarks: readonly NormalizedLandmark[]): number {
  const nose = landmarks[NOSE_TIP]!;
  const left = landmarks[LEFT_EYE_OUTER]!;
  const right = landmarks[RIGHT_EYE_OUTER]!;
  const eyeSpan = right.x - left.x;
  if (eyeSpan === 0) return 0;
  const mid = (left.x + right.x) / 2;
  // Signed fraction of half the eye-span; +ve = nose toward the right eye.
  const fraction = (nose.x - mid) / (eyeSpan / 2);
  const clamped = Math.max(-1, Math.min(1, fraction));
  return clamped * 90;
}

function boundingBox(landmarks: readonly NormalizedLandmark[]): FaceBox {
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const p of landmarks) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}
