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
 *                   corners (33 = smaller x / image-left, 263 = larger x /
 *                   image-right), mapped to ~±90deg.
 *   Pitch estimate: nose tip (1) vertical position relative to the eye line,
 *                   normalised by face height, mapped to ~±90deg.
 *
 * SIGN CONVENTION (shared server↔client — MUST match MizanVerify
 * `engine/liveness_active.py`; a mismatch = the oval completes an action the
 * server then rejects):
 *   yaw   : NEGATIVE = head turned to the user's own LEFT, POSITIVE = RIGHT.
 *   pitch : POSITIVE = looking UP (chin up),  NEGATIVE = looking DOWN.
 *
 * Deriving the yaw sign geometrically (the camera is user-facing; MediaPipe
 * runs on the RAW, un-mirrored frame even though the overlay displays it
 * mirrored via CSS scaleX(-1)): image x increases left→right, so landmark 33
 * has the smaller x and 263 the larger x. Because the user faces the camera,
 * their own LEFT side appears on the IMAGE-RIGHT (larger x); as the user turns
 * to their LEFT the nose swings toward larger x, so the raw nose-offset is
 * POSITIVE for a user-left turn — we NEGATE it so user-left maps to NEGATIVE
 * yaw as the protocol requires. Likewise a chin-up tilt moves the nose UP
 * (smaller y), so we NEGATE the raw vertical offset so up maps to POSITIVE.
 *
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
// Image-left / image-right outer eye corners (33 = smaller x, 263 = larger x
// in the raw un-mirrored frame). Naming is by IMAGE side, not anatomy.
const IMG_LEFT_EYE_OUTER = 33;
const IMG_RIGHT_EYE_OUTER = 263;

export interface FaceSignals {
  faceCount: number;
  /** Averaged EAR of both eyes, or null when no face. */
  ear: number | null;
  /** Signed yaw in degrees (NEGATIVE = user's LEFT, POSITIVE = RIGHT), or null. */
  yaw: number | null;
  /** Signed pitch in degrees (POSITIVE = UP, NEGATIVE = DOWN), or null. */
  pitch: number | null;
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
      return { faceCount: 0, ear: null, yaw: null, pitch: null, faceBox: null };
    }

    const landmarks = result.faceLandmarks[0]!;
    const leftEar = eyeAspectRatio(pick(landmarks, LEFT_EYE));
    const rightEar = eyeAspectRatio(pick(landmarks, RIGHT_EYE));
    const ear = (leftEar + rightEar) / 2;
    const yaw = estimateYaw(landmarks);
    const pitch = estimatePitch(landmarks);
    const faceBox = boundingBox(landmarks);

    return { faceCount, ear, yaw, pitch, faceBox };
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
 * Estimate signed yaw from the nose tip's horizontal position relative to the
 * two outer eye corners. When the nose sits mid-way between the eyes the head
 * faces forward (0deg); as the head turns the nose shifts toward one eye.
 * Mapped to roughly ±90deg.
 *
 * Sign: the raw offset is POSITIVE when the nose moves toward larger x
 * (image-right), which — because the user faces the camera — is a turn to the
 * user's own LEFT. We NEGATE so user-LEFT → NEGATIVE, user-RIGHT → POSITIVE,
 * matching the shared protocol + server. Lightweight monocular proxy — good
 * enough to drive the challenge UX; the server owns the authoritative decision.
 */
function estimateYaw(landmarks: readonly NormalizedLandmark[]): number {
  const nose = landmarks[NOSE_TIP]!;
  const imgLeft = landmarks[IMG_LEFT_EYE_OUTER]!;
  const imgRight = landmarks[IMG_RIGHT_EYE_OUTER]!;
  const eyeSpan = imgRight.x - imgLeft.x;
  if (eyeSpan === 0) return 0;
  const mid = (imgLeft.x + imgRight.x) / 2;
  // +ve raw fraction = nose toward image-right = user's own LEFT.
  const fraction = (nose.x - mid) / (eyeSpan / 2);
  const clamped = Math.max(-1, Math.min(1, fraction));
  // Negate: user-LEFT → negative, user-RIGHT → positive (protocol convention).
  return -clamped * 90;
}

/**
 * Estimate signed pitch from the nose tip's vertical offset below the eye line,
 * normalised by the interocular span (a scale-invariant proxy for face size).
 * At a neutral forward pose the nose sits a roughly fixed distance below the
 * eyes; tilting the chin UP moves it toward smaller y (up in the image),
 * tilting DOWN moves it toward larger y. Mapped to roughly ±90deg.
 *
 * Sign: image y increases downward, so a chin-up tilt DECREASES the raw
 * offset; we NEGATE so UP → POSITIVE, DOWN → NEGATIVE per the shared protocol.
 * Because the detector is baseline-relative (deviation from the step's first
 * sample), the absolute neutral offset cancels out — only the movement matters.
 */
function estimatePitch(landmarks: readonly NormalizedLandmark[]): number {
  const nose = landmarks[NOSE_TIP]!;
  const imgLeft = landmarks[IMG_LEFT_EYE_OUTER]!;
  const imgRight = landmarks[IMG_RIGHT_EYE_OUTER]!;
  const eyeSpan = Math.hypot(imgRight.x - imgLeft.x, imgRight.y - imgLeft.y);
  if (eyeSpan === 0) return 0;
  const eyeLineY = (imgLeft.y + imgRight.y) / 2;
  // Raw offset: +ve = nose BELOW the eye line (chin down). Normalise by span.
  const fraction = (nose.y - eyeLineY) / eyeSpan;
  const clamped = Math.max(-1, Math.min(1, fraction));
  // Negate: UP → positive, DOWN → negative (protocol convention).
  return -clamped * 90;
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
