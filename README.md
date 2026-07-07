# @mizancore/mizanverify-capture

Browser **active-liveness face-capture SDK** for the [MizanVerify](https://github.com/mizanCoreNg) biometric verification service.

It opens the camera, guides the user through an **active-liveness challenge**
(blink → turn your head) with on-device face-mesh framing and quality hints,
captures frames, and **streams them to the MizanVerify service**. The
liveness/match **decision is made server-side** — the SDK never reports a pass.
Client-side "complete" only means the guided capture ran and the frames
uploaded.

> **Certification target:** the server-side PAD engine targets **ISO/IEC
> 30107-3** Presentation Attack Detection. A browser SDK cannot itself be a PAD
> boundary — trusting a client-side result is the classic liveness bypass. The
> SDK is a *capture + guidance* client only.

---

## Why this shape

The design mirrors the industry-standard "server-decides" split used by
Vouched, IDEMIA's WebCapture SDK, Microsoft Azure Face liveness, and the Didit
JS SDK: the browser does camera + landmark guidance + challenge UX, the backend
does the anti-spoof decision.

- **Camera** via `getUserMedia`.
- **On-device face guidance** via **MediaPipe FaceMesh**
  (`@mediapipe/tasks-vision`) — framing oval + quality checks (single face,
  face size, brightness).
- **Active-liveness challenge** — a sequential state machine (blink, then head
  turn) driven by the **Eye Aspect Ratio (EAR)** and a **yaw** estimate.
- **Stream frames** to the service, which owns the ISO 30107-3 decision.

### Sources / prior art

- T. Soukupová & J. Čech, *Real-Time Eye Blink Detection using Facial
  Landmarks*, CVWW 2016 — the EAR formula. <https://vision.fe.uni-lj.si/cvww2016/proceedings/papers/05.pdf>
- MediaPipe FaceMesh landmark topology (468/478 points). <https://www.sanderdesnaijer.com/blog/mediapipe-face-mesh-landmarks>
- ISO/IEC 30107-3 Presentation Attack Detection test methodology (iBeta). <https://www.ibeta.com/iso-30107-3-presentation-attack-detection-confirmation-letters/>
- Microsoft Azure Face liveness (server-decided, challenge-response). <https://learn.microsoft.com/en-us/azure/ai-services/face/concept-face-liveness-detection>
- IDEMIA WebCapture SDK — browser capture, server proofing. <https://experience.idemia.com/identity-proofing/develop/capture-sdk/web/3_9/>

---

## Install

```bash
npm install @mizancore/mizanverify-capture @mediapipe/tasks-vision
# React binding also needs React >= 18 (peer dependency)
```

You must host (or CDN-serve) the MediaPipe **tasks-vision WASM bundle** and a
**FaceLandmarker `.task` model** and pass their URLs as `wasmBasePath` and
`modelAssetPath`.

---

## Backend flow (MizanCore ↔ MizanVerify)

```
1. MizanCore  startBiometricSession()
        → creates a MizanVerify session, returns to the frontend:
          { base_url, session_id, session_token, challenge: "blink,turn" }

2. Frontend   createLivenessCapture({ baseUrl, sessionId, sessionToken, challenge, ... })
        → camera on, guides blink + turn, captures frames

3. SDK        POST {base_url}/v1/sessions/{session_id}/frames
                body: { session_token, ear_series, yaw_series, frames_b64 }

4. MizanVerify runs the ISO 30107-3 PAD + face-match engine (SERVER-SIDE)
        → decides pass/fail, then notifies MizanCore via a SIGNED WEBHOOK

5. MizanCore  updates the customer's KYC/liveness state from the webhook
```

The SDK's `onComplete` fires when the frames are **accepted for processing** —
**not** when liveness passes. The authoritative result reaches MizanCore only
via the signed webhook. **Never gate onboarding on the SDK callback.**

---

## Usage — vanilla

```ts
import { createLivenessCapture } from '@mizancore/mizanverify-capture';

// These four come from MizanCore's startBiometricSession response.
const controller = createLivenessCapture({
  baseUrl: 'https://verify.mizancore.ng',
  sessionId: 'sess_abc123',
  sessionToken: 'tok_...',
  challenge: 'blink,turn',

  // Host these assets yourself (self-hosted or CDN).
  wasmBasePath: '/mediapipe/wasm',
  modelAssetPath: '/mediapipe/face_landmarker.task',

  onProgress: (state) => console.log(state.currentStep, state.progress),
  onComplete: (res) => console.log('frames accepted', res), // NOT a pass
  onError: (err) => console.error(err),
});

controller.mount(document.getElementById('liveness')!);
await controller.start();
// controller.stop() to tear down the camera.
```

## Usage — React

```tsx
import { LivenessCapture } from '@mizancore/mizanverify-capture/react';

function KycStep({ session }) {
  return (
    <div style={{ width: 360, height: 480 }}>
      <LivenessCapture
        baseUrl={session.base_url}
        sessionId={session.session_id}
        sessionToken={session.session_token}
        challenge={session.challenge}      // "blink,turn"
        wasmBasePath="/mediapipe/wasm"
        modelAssetPath="/mediapipe/face_landmarker.task"
        onProgress={(s) => setStep(s.currentStep)}
        onComplete={() => setStatus('submitted — verifying')}
        onError={(e) => setError(e.message)}
      />
    </div>
  );
}
```

---

## Architecture

| Path | What | Tested |
| --- | --- | --- |
| `src/core/eyeAspectRatio.ts` | 6-point EAR | ✅ unit |
| `src/core/blink.ts` | dip-below-then-recover blink detection | ✅ unit |
| `src/core/turn.ts` | yaw-deviation head-turn detection | ✅ unit |
| `src/core/challenge.ts` | sequential challenge **state machine** (+ timeout) | ✅ unit |
| `src/core/quality.ts` | frame quality gate (face/size/center/brightness) | ✅ unit |
| `src/client/apiClient.ts` | `uploadFrames` → service `FramesPayload` | ✅ unit (fetch mock) |
| `src/capture/camera.ts` | `getUserMedia` wrapper | 🌐 integration |
| `src/capture/mediapipe.ts` | FaceMesh → EAR/yaw/box | 🌐 integration |
| `src/capture/frameEncoder.ts` | canvas → base64 JPEG | 🌐 integration |
| `src/ui/overlay.ts` | oval + hints + progress ring | 🌐 integration |
| `src/react/LivenessCapture.tsx` | React binding | 🌐 integration |
| `src/controller.ts` | orchestrator wiring it all together | 🌐 integration |

**Pure logic is TDD'd** (Node + vitest, no DOM). The **browser adapters**
(`src/capture/*`, `src/ui/*`, `src/react/*`, `src/controller.ts`) are
integration layers — they need a real DOM, camera, and MediaPipe WASM, so they
are **not** unit tested here; verify them in a browser / e2e harness. They are
type-checked (`tsc --noEmit`) and reuse the unit-tested core for all maths.

The service wire contract the client targets:

```
POST {base_url}/v1/sessions/{session_id}/frames
{
  "session_token": string,
  "ear_series":    number[],
  "yaw_series":    number[],
  "frames_b64":    string[]   // base64 JPEG frames
}
```

---

## Development

```bash
npm install
npm test          # vitest — pure core + client (45 tests)
npm run typecheck # tsc --noEmit
npm run build     # tsup → dist/ (ESM + .d.ts)
```

## Security notes

- The **decision is server-side** (ISO 30107-3). The SDK is untrusted.
- Frames are downscaled JPEGs; nothing is persisted client-side beyond the
  in-memory capture buffer, which is dropped on `stop()`/completion.
- The `session_token` is short-lived and single-session — mint it per capture
  via MizanCore's `startBiometricSession`.
