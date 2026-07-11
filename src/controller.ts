/**
 * LivenessCapture controller — the public orchestrator.
 *
 * Wires together: Camera (getUserMedia) → FaceMeshExtractor (per-frame EAR/yaw/
 * pitch/box) → ChallengeMachine (sequential gesture progress + per-step series)
 * + quality gate → Overlay (guidance UX) → FrameEncoder + apiClient (stream
 * frames to the service). On challenge completion it uploads the collected
 * per-step ear/yaw/pitch series (the v2 `steps` array) and the whole-capture
 * frames, then invokes `onComplete`. The server decides liveness — this
 * controller only reports that the guided capture finished and was uploaded.
 *
 * INTEGRATION LAYER (browser-only): needs the DOM + a camera + MediaPipe WASM.
 * The pure logic it composes (core/*) and the API client are unit tested; this
 * glue is documented for browser/e2e verification. See README.
 */

import { Camera } from './capture/camera.js';
import { FaceMeshExtractor } from './capture/mediapipe.js';
import { FrameEncoder } from './capture/frameEncoder.js';
import {
  ChallengeMachine,
  type ChallengeConfig,
  type ChallengeState,
} from './core/challenge.js';
import {
  assessFrameQuality,
  DEFAULT_QUALITY_CONFIG,
  type QualityConfig,
} from './core/quality.js';
import { uploadFrames } from './client/apiClient.js';
import { Overlay } from './ui/overlay.js';

export interface LivenessCaptureConfig {
  /** MizanVerify service base URL (from startBiometricSession). */
  baseUrl: string;
  sessionId: string;
  sessionToken: string;
  /** Server-issued challenge string, e.g. "turn_left,blink,nod_up". */
  challenge: string;

  /** URL/path to the FaceLandmarker .task model asset. */
  modelAssetPath: string;
  /** Base path/URL hosting the tasks-vision WASM bundle. */
  wasmBasePath: string;

  /** Fired after frames upload successfully. Receives the service response. */
  onComplete?: (response: Record<string, unknown>) => void;
  /** Fired on any fatal error (camera denied, upload failed, challenge failed). */
  onError?: (error: Error) => void;
  /** Fired every frame with the latest challenge state (for host UIs). */
  onProgress?: (state: ChallengeState) => void;

  brightnessSampler?: (video: HTMLVideoElement) => number;
  challengeConfig?: Partial<ChallengeConfig>;
  qualityConfig?: Partial<QualityConfig>;
  /** Capture at most one frame per this many ms. Default 200 (5fps). */
  frameIntervalMs?: number;
}

export interface LivenessCaptureController {
  mount(element: HTMLElement): void;
  start(): Promise<void>;
  stop(): void;
}

export function createLivenessCapture(
  config: LivenessCaptureConfig,
): LivenessCaptureController {
  const camera = new Camera();
  const extractor = new FaceMeshExtractor({
    modelAssetPath: config.modelAssetPath,
    wasmBasePath: config.wasmBasePath,
  });
  const encoder = new FrameEncoder();
  const overlay = new Overlay();
  const machine = new ChallengeMachine(config.challenge, config.challengeConfig ?? {});

  // Frames span the WHOLE capture (all steps) — the server uses them for
  // passive PAD + face-match. The per-step ear/yaw/pitch series are owned by
  // the machine and read back via machine.stepSeries() at upload time.
  const framesB64: string[] = [];

  let raf = 0;
  let mounted: HTMLElement | null = null;
  let running = false;
  let lastCaptureAt = 0;
  const frameIntervalMs = config.frameIntervalMs ?? 200;

  function mount(element: HTMLElement): void {
    mounted = element;
    overlay.mount(element, camera.video);
  }

  async function start(): Promise<void> {
    if (!mounted) throw new Error('mount(element) must be called before start()');
    try {
      await camera.start();
      await extractor.init();
      running = true;
      loop();
    } catch (err) {
      fail(err);
    }
  }

  function loop(): void {
    if (!running) return;
    const now = now_();
    try {
      if (now - lastCaptureAt >= frameIntervalMs) {
        lastCaptureAt = now;
        tick(now);
      }
    } catch (err) {
      fail(err);
      return;
    }
    raf = requestAnimationFrame(loop);
  }

  function tick(now: number): void {
    const signals = extractor.extract(camera.video, now);
    const brightness = config.brightnessSampler
      ? config.brightnessSampler(camera.video)
      : 0.5;

    const quality = assessFrameQuality(
      {
        faceCount: signals.faceCount,
        faceBox: signals.faceBox,
        brightness,
        frameWidth: 1,
        frameHeight: 1,
      },
      { ...DEFAULT_QUALITY_CONFIG, ...(config.qualityConfig ?? {}) },
    );

    let challenge = machine.state();
    if (
      quality.ok &&
      signals.ear !== null &&
      signals.yaw !== null &&
      signals.pitch !== null
    ) {
      framesB64.push(encoder.encode(camera.video));
      challenge = machine.feed({
        ear: signals.ear,
        yaw: signals.yaw,
        pitch: signals.pitch,
        t: now,
      });
    }

    overlay.render({ quality, challenge });
    config.onProgress?.(challenge);

    if (challenge.failed) {
      running = false;
      config.onError?.(new Error(`liveness challenge failed: ${challenge.failureReason}`));
      return;
    }
    if (challenge.completed) {
      running = false;
      void finish();
    }
  }

  async function finish(): Promise<void> {
    try {
      const response = await uploadFrames(config.baseUrl, config.sessionId, {
        sessionToken: config.sessionToken,
        steps: machine.stepSeries().map((s) => ({
          action: s.action,
          earSeries: s.earSeries,
          yawSeries: s.yawSeries,
          pitchSeries: s.pitchSeries,
        })),
        framesB64,
      });
      config.onComplete?.(response);
    } catch (err) {
      fail(err);
    } finally {
      cleanup();
    }
  }

  function fail(err: unknown): void {
    running = false;
    const error = err instanceof Error ? err : new Error(String(err));
    overlay.render({
      quality: { ok: false, hint: null },
      challenge: machine.state(),
      error: error.message,
    });
    config.onError?.(error);
    cleanup();
  }

  function stop(): void {
    running = false;
    cleanup();
  }

  function cleanup(): void {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    camera.stop();
    extractor.close();
  }

  return { mount, start, stop };
}

function now_(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
