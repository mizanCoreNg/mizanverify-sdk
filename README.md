# @mizancore/mizanverify-capture

> Browser **active-liveness face-capture SDK** for the **MizanVerify** biometric verification service.

Opens the camera, guides the user through a **server-issued randomized liveness challenge** with on-device face-mesh framing, captures the per-step signals + frames, and **streams them to MizanVerify**. The liveness / face-match **decision is made server-side** — the SDK never reports a pass. A client-side "complete" only means *the capture ran and the frames uploaded*.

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
        challenge={session.challenge}                 // e.g. "turn_left,blink,nod_up" — server-issued
        // MediaPipe assets are served by MizanVerify by default (relative to
        // baseUrl) — nothing to host. See "Self-hosting the model (optional)".
        onProgress={(s) => console.log(s.currentStep, s.progress)}
        onComplete={() => console.log('submitted — verifying server-side')}
        onError={(e) => console.error(e.message)}
      />
    </div>
  );
}
```

That's it — the SDK handles the camera, the on-screen oval + guidance, frame capture, and the upload. **Pass the `challenge` string through verbatim from your backend** — the server issues a fresh randomized sequence per session, and the SDK drives the on-screen prompts from it.

The MediaPipe WASM bundle and FaceLandmarker model are **served by MizanVerify by default**, relative to `baseUrl` — so a turnkey integration passes only the four session values. To self-host the assets instead, see [Self-hosting the model (optional)](#self-hosting-the-model-optional).

---

## The challenge (randomized, server-issued)

Every session gets a **fresh, random multi-action sequence** minted by the server — this is what makes the liveness *active* (a replayed recording of one fixed gesture won't satisfy a different sequence). The `challenge` string is a comma-joined list drawn from a five-action pool:

| Action token | The user is asked to… | On-screen prompt |
| --- | --- | --- |
| `blink` | blink slowly | "Blink slowly" |
| `turn_left` | turn their head to **their own** left | "Turn your head left" |
| `turn_right` | turn their head to **their own** right | "Turn your head right" |
| `nod_up` | lift their chin (look up) | "Look up" |
| `nod_down` | lower their chin (look down) | "Look down" |

A challenge is e.g. `"turn_left,blink,nod_up"`. The SDK guides each step **in order**, only advancing when the current gesture is detected (a wrong-direction gesture does **not** advance), and it records the per-step signal series so the server can re-validate every step against its **own** expected action.

**Backward compatibility:** the legacy v1 string `"blink,turn"` (with the direction-agnostic `turn` token) still parses and drives the oval exactly as before — the SDK is tolerant of it and never throws on a valid pool token or the legacy `turn`. A v2 server never emits `turn`; it's retained only so a pre-v2 session the SDK might still receive keeps working.

> **Sign conventions are load-bearing and shared with the server** (`engine/liveness_active.py`): `yaw` NEGATIVE = user's LEFT / POSITIVE = RIGHT; `pitch` POSITIVE = UP / NEGATIVE = DOWN. The client uses the identical baseline-relative thresholds, so the oval advances exactly when the server would accept the step.

---

## How it fits together

```
1. YOUR BACKEND  →  MizanVerify: startBiometricSession()
                    returns { base_url, session_id, session_token, challenge }
                    (challenge = a fresh RANDOM sequence, e.g. "turn_left,blink,nod_up")
                    ...and hands those 4 values to your frontend.

2. FRONTEND      →  <LivenessCapture .../>  (or createLivenessCapture)
                    camera on → guides the challenge in order → captures per-step signals + frames

3. SDK           →  POST {base_url}/v1/sessions/{session_id}/frames
                    the SDK uploads the per-step signal series + frames

4. MizanVerify   →  runs the ISO 30107-3 PAD + face-match engine (SERVER-SIDE),
                    re-validating each step's series against its OWN expected action
                    → decides pass/fail → notifies YOUR BACKEND via a SIGNED WEBHOOK

5. YOUR BACKEND  →  updates the customer's KYC state from the webhook (the source of truth)
```

`onComplete` fires at step 3 (frames accepted for processing) — **not** at step 4 (the decision).

**Capture-quality gate.** Before a frame is captured/uploaded the SDK checks single-face presence, oval fill (`minFaceRatio` 0.40), centering, brightness, and **sharpness** — a blurry/out-of-focus frame yields a `too_blurry` hint ("Hold still") via a variance-of-Laplacian focus measure. The challenge only completes once the last N frames were consistently good (a **stable-capture window**, default 4), so a single fleeting good frame can't finish the capture. Both the sharpness sampler and the stable-frame count are configurable/injectable.

---

## Vanilla (no React)

```ts
import { createLivenessCapture } from '@mizancore/mizanverify-capture';

const controller = createLivenessCapture({
  // From your backend's startBiometricSession response:
  baseUrl: 'https://verifyapi.mizancore.ng',
  sessionId: 'sess_abc123',
  sessionToken: 'tok_…',
  challenge: 'turn_left,blink,nod_up', // server-issued randomized sequence

  // MediaPipe assets default to the MizanVerify service (turnkey), resolved as
  // `{baseUrl}/assets/mediapipe/wasm` + `{baseUrl}/assets/mediapipe/face_landmarker.task`.
  // Pass `wasmBasePath` / `modelAssetPath` only to self-host — see below.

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
| `challenge` | `string` | Comma-joined randomized challenge the server issued (e.g. `"turn_left,blink,nod_up"`). Also tolerates the legacy `"blink,turn"`. |
| `wasmBasePath?` | `string` | URL directory of the MediaPipe `tasks-vision` WASM bundle. **Optional** — defaults to `{baseUrl}/assets/mediapipe/wasm` (MizanVerify-served). Set only to self-host. |
| `modelAssetPath?` | `string` | URL of the FaceLandmarker `.task` model. **Optional** — defaults to `{baseUrl}/assets/mediapipe/face_landmarker.task` (MizanVerify-served). Set only to self-host. |
| `onProgress?` | `(state) => void` | Fires each frame with the live challenge state (`currentStep`, `progress`, `satisfied`, `completed`). |
| `onComplete?` | `(res) => void` | Fires when frames are **accepted for processing** — not a pass. |
| `onError?` | `(err: Error) => void` | Fatal errors: camera denied, upload failed, challenge timeout. |
| `challengeConfig?` | `Partial<ChallengeConfig>` | Override blink threshold + turn/nod degrees + per-step timeout. |
| `frameIntervalMs?` | `number` | Frame-capture cadence. |

Returned **controller**: `mount(el)`, `start(): Promise<void>`, `stop()`. Use a fresh controller per capture. Calling `stop()` cancels pending startup and aborts an in-flight request. A request already received by the server cannot be recalled.

### `<LivenessCapture />` (React)

Same fields as props, plus `onComplete` / `onError` / `onProgress`. Give the wrapping element an explicit size (e.g. `360×480`).

### Pure detectors (advanced)

The framework-agnostic, unit-tested primitives are exported for custom pipelines: `detectedBlink`, `detectedTurn` (legacy any-direction), `detectedTurnLeft`, `detectedTurnRight`, `detectedNodUp`, `detectedNodDown`, and the `ChallengeMachine` (`parseChallenge`, `feed`, `state`, `stepSeries`).

---

## Self-hosting the model (optional)

By default the SDK loads the MediaPipe assets from the **MizanVerify service**, resolved relative to `baseUrl` — you host nothing:

| Asset | Default URL (MizanVerify-served) | Size |
| --- | --- | --- |
| MediaPipe `tasks-vision` WASM bundle | `{baseUrl}/assets/mediapipe/wasm` | ~11 MB |
| FaceLandmarker model | `{baseUrl}/assets/mediapipe/face_landmarker.task` | ~3.6 MB |

MizanVerify serves both with `Content-Type: application/wasm`, permissive CORS, and a long cache. **If you leave `wasmBasePath` / `modelAssetPath` unset, there is nothing to configure.**

To self-host instead (air-gapped deployments, a custom CDN, or a pinned model version), **host the two assets on your own origin and pass their URLs** — an explicit `wasmBasePath` / `modelAssetPath` overrides the default verbatim:

**Serve the `.wasm` as `Content-Type: application/wasm`** (required for Firefox's `WebAssembly.instantiateStreaming`) and with a **long cache** (e.g. `Cache-Control: public, max-age=2592000`) — never `no-store`, or the ~15 MB re-downloads on every attempt and a flaky network surfaces as a bare "NetworkError". Do **not** gzip the `.wasm`.

Copy the assets at build time, e.g.:

```bash
cp -r node_modules/@mediapipe/tasks-vision/wasm  public/mediapipe/wasm
curl -L -o public/mediapipe/face_landmarker.task \
  https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
```

```ts
createLivenessCapture({
  // …session values…
  wasmBasePath: '/mediapipe/wasm',                    // your origin — overrides the default
  modelAssetPath: '/mediapipe/face_landmarker.task',
});
```

---

## Wire contract

The client posts the per-step signal series to MizanVerify:

```
POST {base_url}/v1/sessions/{session_id}/frames
{
  "session_token": string,
  "steps": [
    {
      "action":       string,     // e.g. "turn_left" (server re-validates the series, never trusting this label)
      "ear_series":   number[],   // eye-aspect-ratio per frame, for THIS step
      "yaw_series":   number[],   // signed head-yaw per frame, for THIS step
      "pitch_series": number[]    // signed head-pitch per frame, for THIS step
    }
    // …one entry per challenge action, in challenge order
  ],
  "frames_b64":       string[]    // base64 JPEG frames across the WHOLE capture
}
```

The server re-derives each step's gesture from its **series** and checks it against the action **it** issued for that position — both the actions and their order are bound server-side, so the `action` labels the client sends are advisory only. `frames_b64` drive the passive PAD + face-match. The server owns the decision and reports it to your backend via a **signed webhook** — the SDK response is never authoritative.

---

## Security

- **The decision is server-side** (ISO/IEC 30107-3). The SDK is untrusted; never trust its callback.
- **The challenge is randomized per session** and re-validated server-side against the issued sequence — a replayed recording of a single fixed gesture won't satisfy a different sequence.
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
| `src/core/turn.ts` | signed head-turn detection (`detectedTurnLeft` / `detectedTurnRight` + legacy `detectedTurn`) |
| `src/core/nod.ts` | signed head-nod detection (`detectedNodUp` / `detectedNodDown`) |
| `src/core/challenge.ts` | randomized sequential challenge state machine (+ per-step series + timeout) |
| `src/core/quality.ts` | frame quality gate (single face / size / center / brightness / sharpness) + stable-capture window |
| `src/client/apiClient.ts` | `uploadFrames` → service v2 per-step `FramesPayload` |
| `src/capture/*` | camera, MediaPipe FaceMesh (EAR + signed yaw/pitch), JPEG encoder |
| `src/ui/overlay.ts` | oval + per-action hints + progress ring |
| `src/controller.ts` | orchestrator wiring it together |
| `src/react/LivenessCapture.tsx` | React binding |

---

## Prior art

The server-decides split mirrors Azure Face liveness, IDEMIA WebCapture, and Vouched. EAR from Soukupová & Čech, *Real-Time Eye Blink Detection using Facial Landmarks* (CVWW 2016). MediaPipe FaceMesh 468/478-point landmark topology. ISO/IEC 30107-3 PAD test methodology (iBeta).
