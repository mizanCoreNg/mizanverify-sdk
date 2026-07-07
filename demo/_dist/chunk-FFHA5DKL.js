import { FilesetResolver, FaceLandmarker } from '@mediapipe/tasks-vision';

// src/capture/camera.ts
var Camera = class {
  constructor(video) {
    this.stream = null;
    this.video = video ?? document.createElement("video");
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.setAttribute("playsinline", "true");
  }
  async start(options = {}) {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("getUserMedia is not available in this environment");
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        width: { ideal: options.width ?? 640 },
        height: { ideal: options.height ?? 480 },
        facingMode: options.facingMode ?? "user"
      }
    });
    this.video.srcObject = this.stream;
    await this.video.play();
    return this.video;
  }
  stop() {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
  }
  get isRunning() {
    return this.stream !== null;
  }
};

// src/core/eyeAspectRatio.ts
function distance(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  return Math.sqrt(dx * dx + dy * dy);
}
function eyeAspectRatio(points) {
  if (points.length !== 6) {
    throw new Error(
      `eyeAspectRatio expects exactly 6 landmark points, received ${points.length}`
    );
  }
  const [p1, p2, p3, p4, p5, p6] = points;
  const vertical = distance(p2, p6) + distance(p3, p5);
  const horizontal = distance(p1, p4);
  if (horizontal === 0) {
    return 0;
  }
  return vertical / (2 * horizontal);
}
var LEFT_EYE = [33, 160, 158, 133, 153, 144];
var RIGHT_EYE = [263, 387, 385, 362, 380, 373];
var NOSE_TIP = 1;
var LEFT_EYE_OUTER = 33;
var RIGHT_EYE_OUTER = 263;
var FaceMeshExtractor = class {
  constructor(options) {
    this.landmarker = null;
    this.options = options;
  }
  async init() {
    const fileset = await FilesetResolver.forVisionTasks(
      this.options.wasmBasePath
    );
    this.landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: this.options.modelAssetPath },
      runningMode: "VIDEO",
      numFaces: 2
      // detect >1 face so the quality gate can flag it.
    });
  }
  /** Run inference for one video frame and reduce it to core signals. */
  extract(video, timestampMs) {
    if (!this.landmarker) {
      throw new Error("FaceMeshExtractor.init() must be awaited before extract()");
    }
    const result = this.landmarker.detectForVideo(
      video,
      timestampMs
    );
    const faceCount = result.faceLandmarks.length;
    if (faceCount === 0) {
      return { faceCount: 0, ear: null, yaw: null, faceBox: null };
    }
    const landmarks = result.faceLandmarks[0];
    const leftEar = eyeAspectRatio(pick(landmarks, LEFT_EYE));
    const rightEar = eyeAspectRatio(pick(landmarks, RIGHT_EYE));
    const ear = (leftEar + rightEar) / 2;
    const yaw = estimateYaw(landmarks);
    const faceBox = boundingBox(landmarks);
    return { faceCount, ear, yaw, faceBox };
  }
  close() {
    this.landmarker?.close();
    this.landmarker = null;
  }
};
function pick(landmarks, indices) {
  return indices.map((i) => {
    const p = landmarks[i];
    return [p.x, p.y];
  });
}
function estimateYaw(landmarks) {
  const nose = landmarks[NOSE_TIP];
  const left = landmarks[LEFT_EYE_OUTER];
  const right = landmarks[RIGHT_EYE_OUTER];
  const eyeSpan = right.x - left.x;
  if (eyeSpan === 0) return 0;
  const mid = (left.x + right.x) / 2;
  const fraction = (nose.x - mid) / (eyeSpan / 2);
  const clamped = Math.max(-1, Math.min(1, fraction));
  return clamped * 90;
}
function boundingBox(landmarks) {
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

// src/capture/frameEncoder.ts
var FrameEncoder = class {
  constructor(canvas) {
    this.canvas = canvas ?? document.createElement("canvas");
  }
  /** Returns base64 JPEG (no `data:image/jpeg;base64,` prefix). */
  encode(video, options = {}) {
    const quality = options.quality ?? 0.8;
    const maxSide = options.maxSide ?? 480;
    const vw = video.videoWidth || video.width;
    const vh = video.videoHeight || video.height;
    if (!vw || !vh) {
      throw new Error("Video has no dimensions yet \u2014 is it playing?");
    }
    const scale = Math.min(1, maxSide / Math.max(vw, vh));
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);
    this.canvas.width = w;
    this.canvas.height = h;
    const ctx = this.canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not acquire a 2D canvas context");
    }
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = this.canvas.toDataURL("image/jpeg", quality);
    const comma = dataUrl.indexOf(",");
    return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  }
};

// src/core/blink.ts
var DEFAULT_BLINK_THRESHOLD = 0.21;
function detectedBlink(earSeries, threshold = DEFAULT_BLINK_THRESHOLD) {
  if (earSeries.length < 3) {
    return false;
  }
  let sawClose = false;
  for (const ear of earSeries) {
    if (!sawClose) {
      if (ear < threshold) {
        sawClose = true;
      }
    } else {
      if (ear >= threshold) {
        return true;
      }
    }
  }
  return false;
}

// src/core/turn.ts
var DEFAULT_TURN_DEGREES = 20;
function detectedTurn(yawSeries, degrees = DEFAULT_TURN_DEGREES) {
  if (yawSeries.length < 2) {
    return false;
  }
  const baseline = yawSeries[0];
  let maxDeviation = 0;
  for (const yaw of yawSeries) {
    const deviation = Math.abs(yaw - baseline);
    if (deviation > maxDeviation) {
      maxDeviation = deviation;
    }
  }
  return maxDeviation >= degrees;
}

// src/core/challenge.ts
var VALID_STEPS = ["blink", "turn"];
var DEFAULT_CHALLENGE_CONFIG = {
  blinkThreshold: DEFAULT_BLINK_THRESHOLD,
  turnDegrees: DEFAULT_TURN_DEGREES,
  stepTimeoutMs: 1e4,
  windowSize: 60
};
function parseChallenge(challenge) {
  const steps = challenge.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
  if (steps.length === 0) {
    throw new Error('Challenge string is empty \u2014 expected e.g. "blink,turn"');
  }
  for (const s of steps) {
    if (!VALID_STEPS.includes(s)) {
      throw new Error(
        `Unknown challenge step "${s}" \u2014 valid steps: ${VALID_STEPS.join(", ")}`
      );
    }
  }
  return steps;
}
var ChallengeMachine = class {
  constructor(challenge, config = {}) {
    this.index = 0;
    this.failed = false;
    this.failureReason = null;
    /** Rolling signal window for the CURRENT step (cleared on each advance). */
    this.ears = [];
    this.yaws = [];
    /** Timestamp the current step became active (set on its first frame). */
    this.stepStartedAt = null;
    this.steps = parseChallenge(challenge);
    this.config = { ...DEFAULT_CHALLENGE_CONFIG, ...config };
  }
  /** Feed one frame's signals. Returns the resulting state for convenience. */
  feed(signal) {
    if (this.failed || this.index >= this.steps.length) {
      return this.state();
    }
    if (this.stepStartedAt === null) {
      this.stepStartedAt = signal.t;
    }
    this.ears.push(signal.ear);
    this.yaws.push(signal.yaw);
    if (this.ears.length > this.config.windowSize) {
      this.ears.shift();
      this.yaws.shift();
    }
    const step = this.steps[this.index];
    const satisfied = step === "blink" ? detectedBlink(this.ears, this.config.blinkThreshold) : detectedTurn(this.yaws, this.config.turnDegrees);
    if (satisfied) {
      this.advance();
      return this.state();
    }
    if (this.stepStartedAt !== null && signal.t - this.stepStartedAt >= this.config.stepTimeoutMs) {
      this.failed = true;
      this.failureReason = "timeout";
    }
    return this.state();
  }
  state() {
    const completed = !this.failed && this.index >= this.steps.length;
    const currentStep = this.failed || completed ? null : this.steps[this.index];
    return {
      currentStep,
      satisfied: this.steps.slice(0, this.index),
      completed,
      failed: this.failed,
      failureReason: this.failureReason,
      progress: this.steps.length === 0 ? 1 : this.index / this.steps.length
    };
  }
  reset() {
    this.index = 0;
    this.failed = false;
    this.failureReason = null;
    this.ears = [];
    this.yaws = [];
    this.stepStartedAt = null;
  }
  advance() {
    this.index += 1;
    this.ears = [];
    this.yaws = [];
    this.stepStartedAt = null;
  }
};

// src/core/quality.ts
var DEFAULT_QUALITY_CONFIG = {
  minFaceRatio: 0.35,
  maxFaceRatio: 0.9,
  maxCenterOffset: 0.15,
  minBrightness: 0.2,
  maxBrightness: 0.9
};
function assessFrameQuality(input, config = DEFAULT_QUALITY_CONFIG) {
  if (input.faceCount === 0 || input.faceBox === null) {
    return fail("no_face");
  }
  if (input.faceCount > 1) {
    return fail("multiple_faces");
  }
  const { faceBox, frameWidth, frameHeight } = input;
  const faceRatio = Math.max(
    faceBox.width / frameWidth,
    faceBox.height / frameHeight
  );
  if (faceRatio < config.minFaceRatio) {
    return fail("too_far");
  }
  if (faceRatio > config.maxFaceRatio) {
    return fail("too_close");
  }
  const faceCenterX = (faceBox.x + faceBox.width / 2) / frameWidth;
  const faceCenterY = (faceBox.y + faceBox.height / 2) / frameHeight;
  const offset = Math.max(
    Math.abs(faceCenterX - 0.5),
    Math.abs(faceCenterY - 0.5)
  );
  if (offset > config.maxCenterOffset) {
    return fail("off_center");
  }
  if (input.brightness < config.minBrightness) {
    return fail("too_dark");
  }
  if (input.brightness > config.maxBrightness) {
    return fail("too_bright");
  }
  return { ok: true, hint: null };
}
function fail(hint) {
  return { ok: false, hint };
}

// src/client/apiClient.ts
var UploadFramesError = class extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
    this.name = "UploadFramesError";
  }
};
async function uploadFrames(baseUrl, sessionId, input, options = {}) {
  const base = baseUrl.replace(/\/+$/, "");
  const url = `${base}/v1/sessions/${encodeURIComponent(sessionId)}/frames`;
  const payload = {
    session_token: input.sessionToken,
    ear_series: input.earSeries,
    yaw_series: input.yawSeries,
    frames_b64: input.framesB64
  };
  const init = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...options.headers ?? {}
    },
    body: JSON.stringify(payload)
  };
  if (options.signal) {
    init.signal = options.signal;
  }
  const response = await fetch(url, init);
  if (!response.ok) {
    const body = await safeReadBody(response);
    throw new UploadFramesError(
      `MizanVerify frame upload failed with status ${response.status}`,
      response.status,
      body
    );
  }
  return await response.json();
}
async function safeReadBody(response) {
  try {
    if (typeof response.text === "function") {
      return await response.text();
    }
    if (typeof response.json === "function") {
      return JSON.stringify(await response.json());
    }
  } catch {
  }
  return "";
}

// src/ui/messages.ts
var QUALITY_MESSAGES = {
  no_face: "Position your face in the oval",
  multiple_faces: "Only one face should be visible",
  too_far: "Move closer",
  too_close: "Move back a little",
  off_center: "Center your face",
  too_dark: "Find better lighting \u2014 too dark",
  too_bright: "Too bright \u2014 reduce the light"
};
var CHALLENGE_PROMPTS = {
  blink: "Blink slowly",
  turn: "Slowly turn your head"
};
var QUALITY_CHIP = {
  no_face: {
    title: "Center your face",
    subtitle: "Fit your face inside the frame",
    icon: "face"
  },
  multiple_faces: {
    title: "One face only",
    subtitle: "Make sure just you are in view",
    icon: "hold"
  },
  too_far: {
    title: "Move closer",
    subtitle: "Fill the oval with your face",
    icon: "hold"
  },
  too_close: {
    title: "Move back a little",
    subtitle: "Give your face some room",
    icon: "hold"
  },
  off_center: {
    title: "Center your face",
    subtitle: "Line up inside the frame",
    icon: "hold"
  },
  too_dark: {
    title: "Find brighter light",
    subtitle: "It is a little too dark",
    icon: "hold"
  },
  too_bright: {
    title: "Reduce the light",
    subtitle: "It is a little too bright",
    icon: "hold"
  }
};
var CHALLENGE_CHIP = {
  blink: {
    title: "Blink slowly",
    subtitle: "A gentle, natural blink",
    icon: "eye"
  },
  turn: {
    title: "Turn your head",
    subtitle: "Slowly, side to side",
    icon: "turn"
  }
};
function qualityMessage(hint) {
  return hint ? QUALITY_MESSAGES[hint] : null;
}
function challengePrompt(step) {
  return step ? CHALLENGE_PROMPTS[step] : null;
}
function qualityChip(hint) {
  return QUALITY_CHIP[hint ?? "no_face"];
}
function challengeChip(step) {
  return CHALLENGE_CHIP[step ?? "blink"];
}

// src/ui/overlay.ts
var SVG_NS = "http://www.w3.org/2000/svg";
var Overlay = class {
  constructor() {
    this.root = null;
    this.progLen = 0;
    this.stepDots = [];
    this.icons = {};
    /** Last icon/copy shown, so we only replay the swap animation on change. */
    this.lastIcon = null;
    this.lastTitle = "";
    this.videoContainer = document.createElement("div");
  }
  mount(root, video) {
    injectStylesOnce();
    this.root = root;
    root.classList.add("mv-overlay-root");
    const screen = el("div", "mv-screen");
    screen.dataset["state"] = "guiding";
    this.screen = screen;
    const feed = el("div", "mv-feed");
    video.classList.add("mv-video");
    feed.appendChild(video);
    const vignette = el("div", "mv-vignette");
    const glow = el("div", "mv-glow");
    const frame = el("div", "mv-frame");
    const svg = svgEl("svg", { width: "300", height: "384", viewBox: "0 0 300 384" });
    const defs = svgEl("defs");
    const grad = svgEl("linearGradient", {
      id: "mv-grad",
      x1: "0",
      y1: "0",
      x2: "1",
      y2: "1"
    });
    grad.appendChild(svgEl("stop", { offset: "0", "stop-color": "#6ee7b7" }));
    grad.appendChild(svgEl("stop", { offset: "1", "stop-color": "#10b981" }));
    defs.appendChild(grad);
    svg.appendChild(defs);
    const ovalAttrs = { cx: "150", cy: "192", rx: "132", ry: "176" };
    svg.appendChild(svgEl("ellipse", { class: "mv-oval-track", ...ovalAttrs }));
    svg.appendChild(svgEl("ellipse", { class: "mv-oval-scan", ...ovalAttrs }));
    const prog = svgEl("ellipse", {
      class: "mv-oval-prog",
      ...ovalAttrs,
      transform: "rotate(-90 150 192)"
    });
    svg.appendChild(prog);
    frame.appendChild(svg);
    this.prog = prog;
    const scrim = el("div", "mv-scrim");
    const topbar = el("div", "mv-topbar");
    const secure = el("span", "mv-secure");
    const shield = svgEl("svg", { viewBox: "0 0 24 24", fill: "none" });
    shield.appendChild(
      svgEl("path", {
        d: "M12 2l7 3v6c0 4.5-3 8-7 11-4-3-7-6.5-7-11V5l7-3z",
        stroke: "currentColor",
        "stroke-width": "1.8",
        "stroke-linejoin": "round"
      })
    );
    secure.appendChild(shield);
    secure.appendChild(document.createTextNode("Secure verification"));
    const steps = el("span", "mv-steps");
    for (let i = 0; i < 2; i++) {
      const dot = el("i", "");
      this.stepDots.push(dot);
      steps.appendChild(dot);
    }
    topbar.append(secure, steps);
    const chip = el("div", "mv-chip");
    this.chip = chip;
    const ic = el("span", "mv-ic");
    this.buildIcons(ic);
    const tx = el("span", "mv-tx");
    this.chipTitle = el("span", "mv-k");
    this.chipSubtitle = el("span", "mv-s");
    tx.append(this.chipTitle, this.chipSubtitle);
    chip.append(ic, tx);
    this.done = this.buildDone();
    screen.append(feed, vignette, glow, frame, scrim, topbar, chip, this.done);
    root.appendChild(screen);
    this.progLen = this.prog.getTotalLength();
    this.prog.style.strokeDasharray = String(this.progLen);
    this.prog.style.strokeDashoffset = String(this.progLen);
    this.setState("guiding");
    this.setSteps(1);
    this.setProgress(0);
    this.setChip(qualityChip("no_face"), false);
  }
  render(vm) {
    if (!this.root) return;
    if (vm.error) {
      this.setState("error");
      this.setChip(
        { title: "Let's try again", subtitle: vm.error, icon: "hold" },
        true
      );
      this.hideDone();
      return;
    }
    if (vm.challenge.failed) {
      const timedOut = vm.challenge.failureReason === "timeout";
      this.setState("error");
      this.setChip(
        {
          title: timedOut ? "Timed out" : "Let's try again",
          subtitle: timedOut ? "Move somewhere brighter and hold still" : "Verification failed \u2014 please try again",
          icon: "hold"
        },
        true
      );
      this.setProgress(vm.challenge.progress);
      this.hideDone();
      return;
    }
    if (vm.challenge.completed) {
      this.setState("success");
      this.setSteps(2);
      this.setProgress(1);
      this.setChip(
        { title: "Captured", subtitle: "Verifying your identity\u2026", icon: "face" },
        true
      );
      this.showDone();
      return;
    }
    this.hideDone();
    if (!vm.quality.ok) {
      const hint = vm.quality.hint;
      this.setState(hint === "no_face" ? "guiding" : "hold");
      this.setSteps(1);
      this.setProgress(vm.challenge.progress);
      this.setChip(qualityChip(hint), true);
      return;
    }
    this.setState("active");
    this.setSteps(vm.challenge.satisfied.length >= 1 ? 2 : 1);
    this.setProgress(vm.challenge.progress);
    this.setChip(challengeChip(vm.challenge.currentStep), true);
  }
  unmount() {
    if (this.root) {
      this.screen?.remove();
      this.root.classList.remove("mv-overlay-root");
    }
    this.root = null;
  }
  // --- internals -----------------------------------------------------------
  /** Trace the oval to `fraction` (0..1). offset = LEN * (1 - progress). */
  setProgress(fraction) {
    const f = Math.max(0, Math.min(1, fraction));
    this.prog.style.strokeDashoffset = String(this.progLen * (1 - f));
  }
  setState(state) {
    this.screen.dataset["state"] = state;
  }
  /** Light the first `n` step dots. */
  setSteps(n) {
    this.stepDots.forEach((dot, i) => dot.classList.toggle("on", i < n));
  }
  /** Show one chip icon (by key), hide the rest. */
  setIcon(name) {
    Object.keys(this.icons).forEach(
      (key) => this.icons[key].classList.toggle("on", key === name)
    );
  }
  /**
   * Update the chip copy + icon. Replays the swap animation only when the
   * content actually changes, so a steady state doesn't flicker every frame.
   */
  setChip(copy, animate) {
    const changed = copy.icon !== this.lastIcon || copy.title !== this.lastTitle;
    if (!changed) return;
    this.lastIcon = copy.icon;
    this.lastTitle = copy.title;
    if (animate) {
      this.chip.classList.remove("mv-swap");
      void this.chip.offsetWidth;
      this.chip.classList.add("mv-swap");
    }
    this.setIcon(copy.icon);
    this.chipTitle.textContent = copy.title;
    this.chipSubtitle.textContent = copy.subtitle;
  }
  showDone() {
    this.done.classList.add("show");
  }
  hideDone() {
    this.done.classList.remove("show");
  }
  buildIcons(container) {
    const face = svgEl("svg", { "data-ic": "face", viewBox: "0 0 24 24", fill: "none" });
    face.appendChild(svgEl("circle", { cx: "12", cy: "12", r: "9", stroke: "currentColor", "stroke-width": "1.6" }));
    face.appendChild(svgEl("path", { d: "M8.5 14.5s1.4 1.5 3.5 1.5 3.5-1.5 3.5-1.5", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round" }));
    face.appendChild(svgEl("circle", { cx: "9.5", cy: "10", r: "1", fill: "currentColor" }));
    face.appendChild(svgEl("circle", { cx: "14.5", cy: "10", r: "1", fill: "currentColor" }));
    const hold = svgEl("svg", { "data-ic": "hold", viewBox: "0 0 24 24", fill: "none" });
    hold.appendChild(svgEl("path", { d: "M12 7v5l3 2", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round" }));
    hold.appendChild(svgEl("circle", { cx: "12", cy: "12", r: "9", stroke: "currentColor", "stroke-width": "1.6" }));
    const eye = svgEl("svg", { "data-ic": "eye", viewBox: "0 0 24 24", fill: "none" });
    eye.appendChild(svgEl("path", { d: "M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z", stroke: "currentColor", "stroke-width": "1.8" }));
    eye.appendChild(svgEl("circle", { class: "mv-eye-lid", cx: "12", cy: "12", r: "3.2", fill: "currentColor" }));
    const turn = svgEl("svg", { "data-ic": "turn", viewBox: "0 0 24 24", fill: "none" });
    const turnG = svgEl("g", { class: "mv-turn-a" });
    turnG.appendChild(svgEl("circle", { cx: "12", cy: "9", r: "3.4", stroke: "currentColor", "stroke-width": "1.8" }));
    turnG.appendChild(svgEl("path", { d: "M6 20c0-3.3 2.7-6 6-6s6 2.7 6 6", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round" }));
    turn.appendChild(turnG);
    turn.appendChild(svgEl("path", { d: "M20 6l2 2-2 2M4 6L2 8l2 2", stroke: "currentColor", "stroke-width": "1.6", "stroke-linecap": "round", "stroke-linejoin": "round" }));
    this.icons = { face, hold, eye, turn };
    container.append(face, hold, eye, turn);
  }
  buildDone() {
    const done = el("div", "mv-done");
    const wrap = el("div", "mv-wrap");
    const check = el("div", "mv-check");
    const svg = svgEl("svg", { viewBox: "0 0 96 96" });
    svg.appendChild(svgEl("circle", { class: "mv-ring", cx: "48", cy: "48", r: "45" }));
    svg.appendChild(svgEl("path", { class: "mv-tick", d: "M30 49l12 12 24-27" }));
    check.appendChild(svg);
    const ttl = el("div", "mv-ttl");
    ttl.textContent = "You're verified";
    const sub = el("div", "mv-sub");
    sub.textContent = "Identity confirmed securely";
    wrap.append(check, ttl, sub);
    done.appendChild(wrap);
    return done;
  }
};
function el(tag, className) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  return e;
}
function svgEl(tag, attrs = {}) {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}
var stylesInjected = false;
function injectStylesOnce() {
  if (stylesInjected || typeof document === "undefined") return;
  stylesInjected = true;
  const style = document.createElement("style");
  style.textContent = OVERLAY_CSS;
  document.head.appendChild(style);
}
var OVERLAY_CSS = `
.mv-overlay-root{
  --mv-ink:#f4f1ea;--mv-muted:rgba(244,241,234,.60);
  --mv-accent:#34d399;--mv-accent-deep:#10b981;--mv-accent-glow:rgba(52,211,153,.42);
  --mv-hold:#f5c451;--mv-hold-glow:rgba(245,196,81,.34);
  --mv-err:#f28b82;--mv-err-glow:rgba(242,139,130,.34);
  --mv-scrim:rgba(5,9,7,.66);
  --mv-ui:"Hanken Grotesk",system-ui,-apple-system,Segoe UI,Roboto,sans-serif;
  --mv-display:"Fraunces",Georgia,"Times New Roman",serif;
  position:relative;width:100%;height:100%;overflow:hidden;
  color:var(--mv-ink);font-family:var(--mv-ui);background:#050706;
}
.mv-overlay-root *{box-sizing:border-box;margin:0;padding:0}
.mv-screen{position:absolute;inset:0;overflow:hidden;background:#050706}
.mv-feed{position:absolute;inset:0;overflow:hidden}
.mv-video{width:100%;height:100%;object-fit:cover;transform:scaleX(-1)}
.mv-vignette{position:absolute;inset:0;pointer-events:none;
  background:radial-gradient(120% 100% at 50% 30%,transparent 40%,rgba(0,0,0,.5) 100%)}
.mv-glow{position:absolute;left:50%;top:41%;width:70%;max-width:340px;aspect-ratio:34/43;
  transform:translate(-50%,-50%);border-radius:50%;filter:blur(46px);opacity:.5;z-index:1;
  transition:background .5s,opacity .5s;pointer-events:none;
  background:radial-gradient(closest-side,var(--mv-accent-glow),transparent 72%);
  animation:mv-breathe 4.4s ease-in-out infinite}
@keyframes mv-breathe{0%,100%{transform:translate(-50%,-50%) scale(.96);opacity:.42}50%{transform:translate(-50%,-50%) scale(1.06);opacity:.6}}
.mv-frame{position:absolute;left:50%;top:41%;transform:translate(-50%,-50%);z-index:3;pointer-events:none}
.mv-frame svg{display:block;overflow:visible}
.mv-oval-track{fill:none;stroke:rgba(255,255,255,.20);stroke-width:3}
.mv-oval-scan{fill:none;stroke:rgba(255,255,255,.34);stroke-width:2;stroke-dasharray:6 20;stroke-linecap:round;opacity:0;transition:opacity .5s}
.mv-oval-prog{fill:none;stroke:url(#mv-grad);stroke-width:5;stroke-linecap:round;
  transition:stroke-dashoffset .9s cubic-bezier(.4,0,.15,1);filter:drop-shadow(0 0 6px var(--mv-accent-glow))}
.mv-scrim{position:absolute;inset:0;z-index:2;pointer-events:none;background:var(--mv-scrim);transition:background .4s;
  -webkit-mask:radial-gradient(148px 190px at 50% 41%,transparent 0 99%,#000 100%);mask:radial-gradient(148px 190px at 50% 41%,transparent 0 99%,#000 100%)}
.mv-topbar{position:absolute;top:0;left:0;right:0;z-index:5;padding:20px 22px 10px;display:flex;align-items:center;justify-content:space-between}
.mv-secure{display:flex;align-items:center;gap:7px;font-size:12.5px;font-weight:600;letter-spacing:.2px;color:var(--mv-muted)}
.mv-secure svg{width:13px;height:13px;color:var(--mv-accent)}
.mv-steps{display:flex;gap:6px}
.mv-steps i{width:20px;height:3px;border-radius:2px;background:rgba(255,255,255,.20);transition:background .4s,width .4s}
.mv-steps i.on{background:var(--mv-accent);width:26px}
.mv-chip{position:absolute;left:20px;right:20px;bottom:28px;z-index:6;display:flex;align-items:center;gap:13px;
  padding:15px 17px;border-radius:22px;background:linear-gradient(180deg,rgba(28,36,31,.72),rgba(14,19,16,.82));
  border:1px solid rgba(255,255,255,.16);
  backdrop-filter:blur(20px) saturate(1.4);-webkit-backdrop-filter:blur(20px) saturate(1.4);
  box-shadow:0 22px 50px -20px rgba(0,0,0,.85),0 1px 0 rgba(255,255,255,.12) inset}
.mv-ic{flex:0 0 auto;width:40px;height:40px;border-radius:13px;display:grid;place-items:center;position:relative;
  background:rgba(52,211,153,.14);border:1px solid rgba(52,211,153,.22);color:var(--mv-accent)}
.mv-ic svg{width:22px;height:22px;position:absolute;opacity:0;transition:opacity .3s}
.mv-ic svg.on{opacity:1}
.mv-tx{display:flex;flex-direction:column;gap:2px;min-width:0}
.mv-k{font-size:15.5px;font-weight:600;letter-spacing:.1px}
.mv-s{font-size:12.5px;color:var(--mv-muted);font-weight:500}
.mv-swap{animation:mv-swap .42s ease}
@keyframes mv-swap{0%{opacity:0;transform:translateY(6px)}100%{opacity:1;transform:none}}
.mv-eye-lid{transform-origin:center;animation:mv-blink 2.6s ease-in-out infinite}
@keyframes mv-blink{0%,42%,58%,100%{transform:scaleY(1)}50%{transform:scaleY(.08)}}
.mv-turn-a{transform-origin:center;animation:mv-turn 2.8s ease-in-out infinite}
@keyframes mv-turn{0%,100%{transform:rotate(-16deg)}50%{transform:rotate(16deg)}}
.mv-done{position:absolute;inset:0;z-index:7;display:grid;place-items:center;opacity:0;visibility:hidden;transition:opacity .5s,visibility .5s;
  background:radial-gradient(60% 50% at 50% 42%,rgba(16,185,129,.22),rgba(5,9,7,.86) 78%)}
.mv-wrap{display:flex;flex-direction:column;align-items:center;gap:16px;transform:translateY(8px);transition:transform .6s cubic-bezier(.2,.9,.2,1)}
.mv-check{width:96px;height:96px;border-radius:50%;display:grid;place-items:center;position:relative;background:radial-gradient(closest-side,rgba(52,211,153,.22),transparent)}
.mv-check::before{content:"";position:absolute;inset:0;border-radius:50%;animation:mv-pulse 1.8s ease-out infinite}
@keyframes mv-pulse{0%{box-shadow:0 0 0 0 rgba(52,211,153,.4)}100%{box-shadow:0 0 0 40px transparent}}
.mv-check svg{width:96px;height:96px}
.mv-ring{fill:none;stroke:var(--mv-accent);stroke-width:4;stroke-dasharray:283;stroke-dashoffset:283}
.mv-tick{fill:none;stroke:var(--mv-accent);stroke-width:6;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:48;stroke-dashoffset:48}
.mv-ttl{font-family:var(--mv-display);font-weight:500;font-size:27px}
.mv-sub{font-size:14px;color:var(--mv-muted);font-weight:500}
.mv-done.show{opacity:1;visibility:visible}
.mv-done.show .mv-wrap{transform:none}
.mv-done.show .mv-ring{animation:mv-draw .7s .1s ease forwards}
.mv-done.show .mv-tick{animation:mv-draw .5s .7s ease forwards}
@keyframes mv-draw{to{stroke-dashoffset:0}}
.mv-screen[data-state="hold"]{--mv-accent:var(--mv-hold);--mv-accent-glow:var(--mv-hold-glow)}
.mv-screen[data-state="hold"] .mv-oval-scan,.mv-screen[data-state="active"] .mv-oval-scan{opacity:1}
.mv-screen[data-state="error"]{--mv-accent:var(--mv-err);--mv-accent-glow:var(--mv-err-glow)}
.mv-screen[data-state="error"] .mv-ic{background:rgba(242,139,130,.14);border-color:rgba(242,139,130,.28);color:var(--mv-err)}
`;

// src/controller.ts
function createLivenessCapture(config) {
  const camera = new Camera();
  const extractor = new FaceMeshExtractor({
    modelAssetPath: config.modelAssetPath,
    wasmBasePath: config.wasmBasePath
  });
  const encoder = new FrameEncoder();
  const overlay = new Overlay();
  const machine = new ChallengeMachine(config.challenge, config.challengeConfig ?? {});
  const earSeries = [];
  const yawSeries = [];
  const framesB64 = [];
  let raf = 0;
  let mounted = null;
  let running = false;
  let lastCaptureAt = 0;
  const frameIntervalMs = config.frameIntervalMs ?? 200;
  function mount(element) {
    mounted = element;
    overlay.mount(element, camera.video);
  }
  async function start() {
    if (!mounted) throw new Error("mount(element) must be called before start()");
    try {
      await camera.start();
      await extractor.init();
      running = true;
      loop();
    } catch (err) {
      fail2(err);
    }
  }
  function loop() {
    if (!running) return;
    const now = now_();
    try {
      if (now - lastCaptureAt >= frameIntervalMs) {
        lastCaptureAt = now;
        tick(now);
      }
    } catch (err) {
      fail2(err);
      return;
    }
    raf = requestAnimationFrame(loop);
  }
  function tick(now) {
    const signals = extractor.extract(camera.video, now);
    const brightness = config.brightnessSampler ? config.brightnessSampler(camera.video) : 0.5;
    const quality = assessFrameQuality(
      {
        faceCount: signals.faceCount,
        faceBox: signals.faceBox,
        brightness,
        frameWidth: 1,
        frameHeight: 1
      },
      { ...DEFAULT_QUALITY_CONFIG, ...config.qualityConfig ?? {} }
    );
    let challenge = machine.state();
    if (quality.ok && signals.ear !== null && signals.yaw !== null) {
      earSeries.push(signals.ear);
      yawSeries.push(signals.yaw);
      framesB64.push(encoder.encode(camera.video));
      challenge = machine.feed({ ear: signals.ear, yaw: signals.yaw, t: now });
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
  async function finish() {
    try {
      const response = await uploadFrames(config.baseUrl, config.sessionId, {
        sessionToken: config.sessionToken,
        earSeries,
        yawSeries,
        framesB64
      });
      config.onComplete?.(response);
    } catch (err) {
      fail2(err);
    } finally {
      cleanup();
    }
  }
  function fail2(err) {
    running = false;
    const error = err instanceof Error ? err : new Error(String(err));
    overlay.render({
      quality: { ok: false, hint: null },
      challenge: machine.state(),
      error: error.message
    });
    config.onError?.(error);
    cleanup();
  }
  function stop() {
    running = false;
    cleanup();
  }
  function cleanup() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    camera.stop();
    extractor.close();
  }
  return { mount, start, stop };
}
function now_() {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export { CHALLENGE_CHIP, CHALLENGE_PROMPTS, Camera, ChallengeMachine, DEFAULT_BLINK_THRESHOLD, DEFAULT_CHALLENGE_CONFIG, DEFAULT_QUALITY_CONFIG, DEFAULT_TURN_DEGREES, FaceMeshExtractor, FrameEncoder, Overlay, QUALITY_CHIP, QUALITY_MESSAGES, UploadFramesError, assessFrameQuality, challengeChip, challengePrompt, createLivenessCapture, detectedBlink, detectedTurn, eyeAspectRatio, parseChallenge, qualityChip, qualityMessage, uploadFrames };
//# sourceMappingURL=chunk-FFHA5DKL.js.map
//# sourceMappingURL=chunk-FFHA5DKL.js.map