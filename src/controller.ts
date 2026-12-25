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
  hasStableQuality,
  laplacianVarianceSharpness,
  DEFAULT_QUALITY_CONFIG,
  DEFAULT_MIN_STABLE_FRAMES,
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

  /**
   * URL/path to the FaceLandmarker `.task` model asset. OPTIONAL — when
   * omitted it defaults to `{baseUrl}/assets/mediapipe/face_landmarker.task`,
   * which the MizanVerify service serves turnkey. Provide it only to self-host
   * / air-gap / point at a custom CDN.
   */
  modelAssetPath?: string;
  /**
   * Base path/URL hosting the tasks-vision WASM bundle. OPTIONAL — when omitted
   * it defaults to `{baseUrl}/assets/mediapipe/wasm`, which the MizanVerify
   * service serves turnkey. Provide it only to self-host / air-gap / point at a
   * custom CDN.
   */
  wasmBasePath?: string;

  /** Fired after frames upload successfully. Receives the service response. */
  onComplete?: (response: Record<string, unknown>) => void;
  /** Fired on any fatal error (camera denied, upload failed, challenge failed). */
  onError?: (error: Error) => void;
  /** Fired every frame with the latest challenge state (for host UIs). */
  onProgress?: (state: ChallengeState) => void;

  brightnessSampler?: (video: HTMLVideoElement) => number;
  /**
   * Focus-measure sampler — returns the variance-of-Laplacian sharpness over
   * 0..1 luminance for the current video frame (see
   * `laplacianVarianceSharpness`). Injectable for testability; defaults to a
   * cheap offscreen-canvas sampler. Return `undefined` to skip the blur gate.
   */
  sharpnessSampler?: (video: HTMLVideoElement) => number | undefined;
  challengeConfig?: Partial<ChallengeConfig>;
  qualityConfig?: Partial<QualityConfig>;
  /** Capture at most one frame per this many ms. Default 200 (5fps). */
  frameIntervalMs?: number;
  /**
   * Consecutive quality-ok frames required before the completed challenge is
   * allowed to upload. Guards against a single fleeting good frame completing
   * the capture. Default {@link DEFAULT_MIN_STABLE_FRAMES}.
   */
  minStableFrames?: number;
}

export interface LivenessCaptureController {
  mount(element: HTMLElement): void;
  start(): Promise<void>;
  stop(): void;
}

/** Resolved (non-optional) MediaPipe asset locations. */
export interface ResolvedAssetPaths {
  wasmBasePath: string;
  modelAssetPath: string;
}

/**
 * Resolve the MediaPipe asset paths for a capture config. Pure — no DOM.
 *
 * When `wasmBasePath` / `modelAssetPath` are omitted they default to the
 * MizanVerify service, which serves them turnkey relative to `baseUrl`:
 *   - WASM bundle : `{baseUrl}/assets/mediapipe/wasm`
 *   - Model asset : `{baseUrl}/assets/mediapipe/face_landmarker.task`
 * Explicit values are honored verbatim (self-host / air-gap / custom CDN). A
 * trailing slash on `baseUrl` is trimmed so the defaults never double-slash.
 */
export function resolveAssetPaths(
  config: Pick<LivenessCaptureConfig, 'baseUrl' | 'wasmBasePath' | 'modelAssetPath'>,
): ResolvedAssetPaths {
  const base = trimTrailingSlash(config.baseUrl);
  return {
    wasmBasePath: config.wasmBasePath ?? `${base}/assets/mediapipe/wasm`,
    modelAssetPath:
      config.modelAssetPath ?? `${base}/assets/mediapipe/face_landmarker.task`,
  };
}

/** Strip a single trailing slash so `{base}/x` never becomes `{base}//x`. */
function trimTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}

export function createLivenessCapture(
  config: LivenessCaptureConfig,
): LivenessCaptureController {
  const camera = new Camera();
  // Default the MediaPipe asset locations to the MizanVerify service (turnkey)
  // when the consumer didn't override them for self-hosting.
  const { wasmBasePath, modelAssetPath } = resolveAssetPaths(config);
  const extractor = new FaceMeshExtractor({
    modelAssetPath,
    wasmBasePath,
  });
  const encoder = new FrameEncoder();
  const overlay = new Overlay();
  const machine = new ChallengeMachine(config.challenge, config.challengeConfig ?? {});

  // Frames span the WHOLE capture (all steps) — the server uses them for
  // passive PAD + face-match. The per-step ear/yaw/pitch series are owned by
  // the machine and read back via machine.stepSeries() at upload time.
  const framesB64: string[] = [];

  const qualityConfig: QualityConfig = {
    ...DEFAULT_QUALITY_CONFIG,
    ...(config.qualityConfig ?? {}),
  };
  const minStableFrames = config.minStableFrames ?? DEFAULT_MIN_STABLE_FRAMES;
  // Rolling window of recent per-frame quality.ok booleans (bounded length).
  const qualityHistory: boolean[] = [];
  const sampleSharpness =
    config.sharpnessSampler ?? defaultSharpnessSampler();

  let raf = 0;
  let mounted: HTMLElement | null = null;
  const cancellation = new AbortController();
  const { signal } = cancellation;
  let started = false;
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
      if (signal.aborted || started) return;
      started = true;
      await camera.start({}, signal);
      if (signal.aborted) return cleanup();
      await extractor.init();
      if (signal.aborted) return cleanup();
      running = true;
      loop();
    } catch (err) {
      fail(err);
    }
  }

  function loop(): void {
    if (!running || signal.aborted) return;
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
    if (running && !signal.aborted) raf = requestAnimationFrame(loop);
  }

  function tick(now: number): void {
    if (signal.aborted) return;
    const signals = extractor.extract(camera.video, now);
    const brightness = config.brightnessSampler
      ? config.brightnessSampler(camera.video)
      : 0.5;
    const sharpness = sampleSharpness(camera.video);
    if (signal.aborted) return;

    const quality = assessFrameQuality(
      {
        faceCount: signals.faceCount,
        faceBox: signals.faceBox,
        brightness,
        sharpness,
        frameWidth: 1,
        frameHeight: 1,
      },
      qualityConfig,
    );

    // Track a bounded rolling window of recent quality so a single fleeting
    // good frame amid bad ones cannot complete the capture.
    qualityHistory.push(quality.ok);
    if (qualityHistory.length > minStableFrames) qualityHistory.shift();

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
    if (signal.aborted) return;

    if (challenge.failed) {
      running = false;
      cleanup();
      config.onError?.(new Error(`liveness challenge failed: ${challenge.failureReason}`));
      return;
    }
    // Complete only when the challenge is done AND recent frames were
    // consistently good quality — otherwise keep running and keep prompting.
    if (challenge.completed && hasStableQuality(qualityHistory, minStableFrames)) {
      running = false;
      void finish();
    }
  }

  async function finish(): Promise<void> {
    try {
      if (signal.aborted) return;
      const response = await uploadFrames(config.baseUrl, config.sessionId, {
        sessionToken: config.sessionToken,
        steps: machine.stepSeries().map((s) => ({
          action: s.action,
          earSeries: s.earSeries,
          yawSeries: s.yawSeries,
          pitchSeries: s.pitchSeries,
        })),
        framesB64,
      }, { signal });
      if (!signal.aborted) config.onComplete?.(response);
    } catch (err) {
      fail(err);
    } finally {
      cleanup();
    }
  }

  function fail(err: unknown): void {
    running = false;
    if (signal.aborted) return cleanup();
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
    cancellation.abort();
    running = false;
    cleanup();
  }

  function cleanup(): void {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    framesB64.length = 0;
    camera.stop();
    extractor.close();
  }

  return { mount, start, stop };
}

function now_(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Default focus-measure sampler: draws the video onto a small offscreen canvas
 * (longer side ~160px — cheap, runs per frame), converts to 0..1 grayscale
 * luminance, and returns the variance-of-Laplacian sharpness. Mirrors how
 * `brightnessSampler` samples the frame; injectable/overridable for tests.
 *
 * Returns `undefined` when the environment lacks canvas or the video has no
 * dimensions yet, which skips the blur gate rather than fail-closed.
 */
function defaultSharpnessSampler(): (video: HTMLVideoElement) => number | undefined {
  let canvas: HTMLCanvasElement | null = null;
  const maxSide = 160;

  return (video: HTMLVideoElement): number | undefined => {
    if (typeof document === 'undefined') return undefined;
    const vw = video.videoWidth || video.width;
    const vh = video.videoHeight || video.height;
    if (!vw || !vh) return undefined;

    const scale = Math.min(1, maxSide / Math.max(vw, vh));
    const w = Math.max(3, Math.round(vw * scale));
    const h = Math.max(3, Math.round(vh * scale));

    if (!canvas) canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;

    ctx.drawImage(video, 0, 0, w, h);
    let data: Uint8ClampedArray;
    try {
      data = ctx.getImageData(0, 0, w, h).data;
    } catch {
      // Tainted canvas or unsupported — skip the gate rather than fail-closed.
      return undefined;
    }

    // Rec. 601 luma, normalised to 0..1.
    const gray = new Float32Array(w * h);
    for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
      const r = data[p] ?? 0;
      const g = data[p + 1] ?? 0;
      const b = data[p + 2] ?? 0;
      gray[i] = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    }
    return laplacianVarianceSharpness(gray, w, h);
  };
}
