# @mizancore/mizanverify-capture

> Browser **active-liveness face-capture SDK** for the **MizanVerify** biometric verification service.

Opens the camera, guides the user through an on-screen liveness challenge with on-device face-mesh framing, captures frames, and **streams them to MizanVerify**. The liveness / face-match **decision is made server-side** — the SDK never reports a pass. A client-side "complete" only means *the capture ran and the frames uploaded*.

> ⚠️ **Never gate onboarding on the SDK callback.** Trusting a client result is the classic liveness bypass. The authoritative result reaches your backend only via MizanVerify's signed webhook. This SDK is a *capture + guidance* client only (the server-side PAD engine targets ISO/IEC 30107-3).

---

## Quickstart (React)

```bash
npm install @mizancore/mizanverify-capture @mediapipe/tasks-vision
# React binding needs React >= 18 (peer dependency)
```

```tsx
import { LivenessCapture } from '@mizancore/mizanverify-capture/react';

// `session` is your backend's response from MizanVerify startBiometricSession.
function LivenessStep({ session }) {
  return (
    <div style={{ width: 360, height: 480 }}>
      <LivenessCapture
        baseUrl={session.base_url}
        sessionId={session.session_id}
        sessionToken={session.session_token}
        challenge={session.challenge}                 // e.g. "blink,turn"
        wasmBasePath="/mediapipe/wasm"                 // you host these — see below
        modelAssetPath="/mediapipe/face_landmarker.task"
        onProgress={(s) => console.log(s.currentStep, s.progress)}
        onComplete={() => console.log('submitted — verifying server-side')}
        onError={(e) => console.error(e.message)}
      />
    </div>
  );
}
```

That's it — the SDK handles the camera, the on-screen oval + guidance, frame capture, and the upload.

---

## How it fits together

```
1. YOUR BACKEND  →  MizanVerify: startBiometricSession()
                    returns { base_url, session_id, session_token, challenge }
                    ...and hands those 4 values to your frontend.

2. FRONTEND      →  <LivenessCapture .../>  (or createLivenessCapture)
                    camera on → guides the challenge → captures frames

3. SDK           →  POST {base_url}/v1/sessions/{session_id}/frames
                    the SDK uploads the captured signals + frames

4. MizanVerify   →  runs the ISO 30107-3 PAD + face-match engine (SERVER-SIDE)
                    → decides pass/fail → notifies YOUR BACKEND via a SIGNED WEBHOOK

5. YOUR BACKEND  →  updates the customer's KYC state from the webhook (the source of truth)
```

`onComplete` fires at step 3 (frames accepted for processing) — **not** at step 4 (the decision).

---

## Vanilla (no React)

```ts
import { createLivenessCapture } from '@mizancore/mizanverify-capture';

const controller = createLivenessCapture({
  // From your backend's startBiometricSession response:
  baseUrl: 'https://verifyapi.mizancore.ng',
  sessionId: 'sess_abc123',
  sessionToken: 'tok_…',
  challenge: 'blink,turn',

  // MediaPipe assets you host yourself (see "Hosting the model" below):
  wasmBasePath: '/mediapipe/wasm',
  modelAssetPath: '/mediapipe/face_landmarker.task',

  onProgress: (s) => console.log(s.currentStep, s.progress),
  onComplete: (res) => console.log('frames accepted', res), // NOT a pass
  onError: (err) => console.error(err),
});

controller.mount(document.getElementById('liveness')!);
await controller.start();
// controller.stop();  // tear down the camera when you're done
```

---

## API reference

### `createLivenessCapture(config)` → controller

| Field | Type | Description |
| --- | --- | --- |
| `baseUrl` | `string` | MizanVerify public capture URL (from `startBiometricSession`). |
| `sessionId` | `string` | The MizanVerify session id. |
| `sessionToken` | `string` | Short-lived, single-session token. Mint per capture. |
| `challenge` | `string` | Comma-joined challenge the server issued (e.g. `"blink,turn"`). |
| `wasmBasePath` | `string` | URL directory of the MediaPipe `tasks-vision` WASM bundle. |
| `modelAssetPath` | `string` | URL of the FaceLandmarker `.task` model. |
| `onProgress?` | `(state) => void` | Fires each frame with the live challenge state (`currentStep`, `progress`, `satisfied`, `done`). |
| `onComplete?` | `(res) => void` | Fires when frames are **accepted for processing** — not a pass. |
| `onError?` | `(err: Error) => void` | Fatal errors: camera denied, upload failed, challenge timeout. |
| `challengeConfig?` | `Partial<ChallengeConfig>` | Override blink/turn thresholds + per-step timeout. |
| `frameIntervalMs?` | `number` | Frame-capture cadence. |

Returned **controller**: `mount(el)`, `start(): Promise<void>`, `stop()`.

### `<LivenessCapture />` (React)

Same fields as props, plus `onComplete` / `onError` / `onProgress`. Give the wrapping element an explicit size (e.g. `360×480`).

---

## Hosting the model (required)

The SDK never fetches from Google's CDN at runtime — **you host the assets on your own origin** and pass their URLs. Two files:

| Asset | Serve at (example) | Size |
| --- | --- | --- |
| MediaPipe `tasks-vision` WASM bundle | `/mediapipe/wasm/` | ~11 MB |
| FaceLandmarker model | `/mediapipe/face_landmarker.task` | ~3.6 MB |

**Serve the `.wasm` as `Content-Type: application/wasm`** (required for Firefox's `WebAssembly.instantiateStreaming`) and with a **long cache** (e.g. `Cache-Control: public, max-age=2592000`) — never `no-store`, or the ~15 MB re-downloads on every attempt and a flaky network surfaces as a bare "NetworkError". Do **not** gzip the `.wasm`.

Copy the assets at build time, e.g.:

```bash
cp -r node_modules/@mediapipe/tasks-vision/wasm  public/mediapipe/wasm
curl -L -o public/mediapipe/face_landmarker.task \
  https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
```

---

## Wire contract

The client posts to MizanVerify:

```
POST {base_url}/v1/sessions/{session_id}/frames
{
  "session_token": string,
  "ear_series":    number[],   // eye-aspect-ratio per frame
  "yaw_series":    number[],   // head-yaw estimate per frame
  "frames_b64":    string[]    // base64 JPEG frames
}
```

The server owns the decision and reports it to your backend via a **signed webhook** — the SDK response is never authoritative.

---

## Version note

This package (`v0.1.0`) implements the **v1 challenge**: a fixed two-step `blink,turn` sequence, uploaded as flat `ear_series` / `yaw_series`. The production MizanVerify service also supports a **randomized multi-action challenge** (`blink`, `turn_left`, `turn_right`, `nod_up`, `nod_down`) with a per-step upload shape, gated per session by `capture_version`. **This SDK does not yet implement that** — it only understands `blink` / `turn` and will reject other challenge tokens. Use it only against sessions issued with the v1 challenge; a randomized-challenge update is planned.

---

## Security

- **The decision is server-side** (ISO/IEC 30107-3). The SDK is untrusted; never trust its callback.
- Frames are downscaled JPEGs held only in memory and dropped on `stop()` / completion — nothing is persisted client-side.
- `session_token` is short-lived and single-session — mint it per capture via your backend's `startBiometricSession`.

---

## Development

```bash
npm install
npm test          # vitest — pure core + client (framework-agnostic, no DOM)
npm run typecheck # tsc --noEmit
npm run build     # tsup → dist/ (ESM + .d.ts)
```

**Pure logic** (`src/core/*`, `src/client/*`) is unit-tested. **Browser adapters** (`src/capture/*`, `src/ui/*`, `src/react/*`, `src/controller.ts`) need a real DOM + camera + MediaPipe WASM, so they're type-checked and verified in a browser / e2e harness rather than unit-tested here.

### Layout

| Path | What |
| --- | --- |
| `src/core/eyeAspectRatio.ts` | 6-point EAR metric |
| `src/core/blink.ts` | dip-below-then-recover blink detection |
| `src/core/turn.ts` | yaw-deviation head-turn detection |
| `src/core/challenge.ts` | sequential challenge state machine (+ timeout) |
| `src/core/quality.ts` | frame quality gate (single face / size / center / brightness) |
| `src/client/apiClient.ts` | `uploadFrames` → service `FramesPayload` |
| `src/capture/*` | camera, MediaPipe FaceMesh, JPEG encoder |
| `src/ui/overlay.ts` | oval + hints + progress ring |
| `src/controller.ts` | orchestrator wiring it together |
| `src/react/LivenessCapture.tsx` | React binding |

---

## Prior art

The server-decides split mirrors Azure Face liveness, IDEMIA WebCapture, and Vouched. EAR from Soukupová & Čech, *Real-Time Eye Blink Detection using Facial Landmarks* (CVWW 2016). MediaPipe FaceMesh 468/478-point landmark topology. ISO/IEC 30107-3 PAD test methodology (iBeta).
