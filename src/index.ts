/**
 * @mizancore/mizanverify-capture — public API.
 *
 * Browser active-liveness capture client for the MizanVerify service. Captures
 * guided challenge frames (blink, head-turn) and streams them to the server,
 * which owns the liveness/match decision (ISO 30107-3 PAD). The SDK NEVER
 * reports a pass — client-side completion only means the guided capture ran and
 * the frames uploaded.
 */

// Primary entry point.
export {
  createLivenessCapture,
  resolveAssetPaths,
  type LivenessCaptureConfig,
  type LivenessCaptureController,
  type ResolvedAssetPaths,
} from './controller.js';

// Pure core (framework-agnostic, unit tested) — exported for advanced/custom use.
export { eyeAspectRatio, type Point2D } from './core/eyeAspectRatio.js';
export { detectedBlink, DEFAULT_BLINK_THRESHOLD } from './core/blink.js';
export {
  detectedTurn,
  detectedTurnLeft,
  detectedTurnRight,
  DEFAULT_TURN_DEGREES,
} from './core/turn.js';
export { detectedNodUp, detectedNodDown, DEFAULT_NOD_DEGREES } from './core/nod.js';
export {
  ChallengeMachine,
  parseChallenge,
  DEFAULT_CHALLENGE_CONFIG,
  type ChallengeStep,
  type ChallengeState,
  type ChallengeStepSeries,
  type ChallengeConfig,
  type FrameSignal,
  type ChallengeFailureReason,
} from './core/challenge.js';
export {
  assessFrameQuality,
  laplacianVarianceSharpness,
  hasStableQuality,
  DEFAULT_QUALITY_CONFIG,
  DEFAULT_MIN_STABLE_FRAMES,
  type QualityHint,
  type QualityResult,
  type QualityConfig,
  type FaceBox,
  type FrameQualityInput,
} from './core/quality.js';

// Service client.
export {
  uploadFrames,
  UploadFramesError,
  type UploadStep,
  type UploadFramesInput,
  type UploadFramesOptions,
  type UploadFramesResponse,
} from './client/apiClient.js';

// Browser adapters (integration layers — require a DOM/camera).
export { Camera, type CameraOptions } from './capture/camera.js';
export {
  FaceMeshExtractor,
  type FaceSignals,
  type FaceMeshOptions,
} from './capture/mediapipe.js';
export { FrameEncoder, type EncodeOptions } from './capture/frameEncoder.js';

// UI.
export { Overlay, type OverlayViewModel } from './ui/overlay.js';
export {
  QUALITY_MESSAGES,
  CHALLENGE_PROMPTS,
  QUALITY_CHIP,
  CHALLENGE_CHIP,
  qualityMessage,
  challengePrompt,
  qualityChip,
  challengeChip,
  type ChipCopy,
  type ChipIcon,
} from './ui/messages.js';
