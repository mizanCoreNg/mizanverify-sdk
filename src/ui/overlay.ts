/**
 * Premium liveness-capture overlay — the framework-agnostic UX surface.
 *
 * A faithful port of the approved design in `demo/index.html`: the live camera
 * feed, a state-coloured ambient glow that breathes, an SVG framing oval with a
 * dashed scan ring + a progress arc that traces the ellipse (via
 * `getTotalLength()` for correct geometry), a top bar (secure shield + a 2-dot
 * step indicator), a glassmorphic instruction chip (animated challenge icon +
 * title + subtitle), and a capture-complete overlay (drawn checkmark ring +
 * tick, "Capture complete" — the SERVER decides the pass, not the client).
 *
 * The SDK renders into a host-provided element, so the phone-frame chrome and
 * demo control buttons are dropped — only the screen interior is built here.
 * The host fills the container; the SDK fills the screen.
 *
 * State mapping (see render()): OverlayViewModel.error → error; challenge.failed
 * → error (timeout vs. generic); challenge.completed → success (checkmark);
 * !quality.ok → guiding/hold with the quality hint; else → active with the
 * challenge prompt, progress ring = challenge.progress.
 *
 * INTEGRATION LAYER (browser-only): needs the DOM. Not unit tested; MUST
 * type-check. See README.
 */

import type { ChallengeState } from '../core/challenge.js';
import type { QualityResult } from '../core/quality.js';
import {
  challengeChip,
  qualityChip,
  type ChipCopy,
  type ChipIcon,
} from './messages.js';

export interface OverlayViewModel {
  quality: QualityResult;
  challenge: ChallengeState;
  /** Camera/permission or fatal error message, if any. */
  error?: string | null;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Screen visual states (drive `data-state` theming, mirrors the demo). */
type ScreenState = 'guiding' | 'hold' | 'active' | 'success' | 'error';

export class Overlay {
  private root: HTMLElement | null = null;
  private screen!: HTMLElement;
  private chip!: HTMLElement;
  private chipTitle!: HTMLElement;
  private chipSubtitle!: HTMLElement;
  private prog!: SVGPathElement;
  private progLen = 0;
  private done!: HTMLElement;
  private stepDots: HTMLElement[] = [];
  private icons: Record<ChipIcon, SVGElement> = {} as Record<ChipIcon, SVGElement>;

  /** Last icon/copy shown, so we only replay the swap animation on change. */
  private lastIcon: ChipIcon | null = null;
  private lastTitle = '';

  readonly videoContainer: HTMLElement;

  constructor() {
    this.videoContainer = document.createElement('div');
  }

  mount(root: HTMLElement, video: HTMLVideoElement): void {
    injectStylesOnce();

    this.root = root;
    root.classList.add('mv-overlay-root');

    // Screen interior — everything the SDK owns lives under this element so the
    // demo's `data-state` theming (via CSS custom props) applies to one subtree.
    const screen = el('div', 'mv-screen');
    screen.dataset['state'] = 'guiding';
    this.screen = screen;

    // Feed — the live <video>. Mirror the selfie view (front-camera natural).
    const feed = el('div', 'mv-feed');
    video.classList.add('mv-video');
    feed.appendChild(video);

    const vignette = el('div', 'mv-vignette');
    const glow = el('div', 'mv-glow');

    // Framing oval: track + dashed scan ring + progress arc.
    const frame = el('div', 'mv-frame');
    const svg = svgEl('svg', { width: '300', height: '384', viewBox: '0 0 300 384' });

    const defs = svgEl('defs');
    const grad = svgEl('linearGradient', {
      id: 'mv-grad',
      x1: '0',
      y1: '0',
      x2: '1',
      y2: '1',
    });
    grad.appendChild(svgEl('stop', { offset: '0', 'stop-color': '#6ee7b7' }));
    grad.appendChild(svgEl('stop', { offset: '1', 'stop-color': '#10b981' }));
    defs.appendChild(grad);
    svg.appendChild(defs);

    // ONE oval path, starting at top-centre and traced clockwise. Track and
    // progress share the exact same path, so the fill traces the frame
    // precisely — no rotate transform (rotating an rx!=ry ellipse distorts its
    // geometry into an almond and no longer matches the frame).
    const ovalPath = 'M150 16 A132 176 0 0 1 150 368 A132 176 0 0 1 150 16';
    svg.appendChild(svgEl('path', { class: 'mv-oval-track', d: ovalPath }));
    const prog = svgEl('path', {
      class: 'mv-oval-prog',
      d: ovalPath,
    }) as SVGPathElement;
    svg.appendChild(prog);
    frame.appendChild(svg);
    this.prog = prog;

    const scrim = el('div', 'mv-scrim');

    // Top bar: secure shield + 2-dot step indicator.
    const topbar = el('div', 'mv-topbar');
    const secure = el('span', 'mv-secure');
    const shield = svgEl('svg', { viewBox: '0 0 24 24', fill: 'none' });
    shield.appendChild(
      svgEl('path', {
        d: 'M12 2l7 3v6c0 4.5-3 8-7 11-4-3-7-6.5-7-11V5l7-3z',
        stroke: 'currentColor',
        'stroke-width': '1.8',
        'stroke-linejoin': 'round',
      }),
    );
    secure.appendChild(shield);
    secure.appendChild(document.createTextNode('Secure verification'));
    const steps = el('span', 'mv-steps');
    for (let i = 0; i < 2; i++) {
      const dot = el('i', '');
      this.stepDots.push(dot);
      steps.appendChild(dot);
    }
    topbar.append(secure, steps);

    // Glass instruction chip: animated icon + title + subtitle.
    const chip = el('div', 'mv-chip');
    this.chip = chip;
    const ic = el('span', 'mv-ic');
    this.buildIcons(ic);
    const tx = el('span', 'mv-tx');
    this.chipTitle = el('span', 'mv-k');
    this.chipSubtitle = el('span', 'mv-s');
    tx.append(this.chipTitle, this.chipSubtitle);
    chip.append(ic, tx);

    // Success overlay: drawn checkmark ring + tick, serif title, subtitle.
    this.done = this.buildDone();

    screen.append(feed, vignette, glow, frame, scrim, topbar, chip, this.done);
    root.appendChild(screen);

    // Ellipse geometry — dash the progress arc to the true perimeter length so
    // the fill traces the oval exactly (never a 2πr approximation).
    this.progLen = this.prog.getTotalLength();
    this.prog.style.strokeDasharray = String(this.progLen);
    this.prog.style.strokeDashoffset = String(this.progLen);

    // Initial guiding state.
    this.setState('guiding');
    this.setSteps(1);
    this.setProgress(0);
    this.setChip(qualityChip('no_face'), false);
  }

  render(vm: OverlayViewModel): void {
    if (!this.root) return;

    // 1. Fatal error (camera/permission/upload) — show the raw message.
    if (vm.error) {
      this.setState('error');
      this.setChip(
        { title: "Let's try again", subtitle: vm.error, icon: 'hold' },
        true,
      );
      this.hideDone();
      return;
    }

    // 2. Challenge terminal failure — timeout vs. generic.
    if (vm.challenge.failed) {
      const timedOut = vm.challenge.failureReason === 'timeout';
      this.setState('error');
      this.setChip(
        {
          title: timedOut ? 'Timed out' : "Let's try again",
          subtitle: timedOut
            ? 'Move somewhere brighter and hold still'
            : 'Verification failed — please try again',
          icon: 'hold',
        },
        true,
      );
      this.setProgress(vm.challenge.progress);
      this.hideDone();
      return;
    }

    // 3. Success — captured, verifying, then the checkmark bloom.
    if (vm.challenge.completed) {
      this.setState('success');
      this.setSteps(2);
      this.setProgress(1);
      this.setChip(
        { title: 'Captured', subtitle: 'Verifying your identity…', icon: 'face' },
        true,
      );
      this.showDone();
      return;
    }

    this.hideDone();

    // 4. Quality gate takes precedence — fix framing before asking for a
    //    gesture. `no_face` reads as "guiding"; other hints as "hold".
    if (!vm.quality.ok) {
      const hint = vm.quality.hint;
      this.setState(hint === 'no_face' ? 'guiding' : 'hold');
      this.setSteps(1);
      this.setProgress(vm.challenge.progress);
      this.setChip(qualityChip(hint), true);
      return;
    }

    // 5. Active — quality is good, perform the current challenge gesture.
    this.setState('active');
    // Steps: 1 dot lit while on the first step, both once the first is done.
    this.setSteps(vm.challenge.satisfied.length >= 1 ? 2 : 1);
    this.setProgress(vm.challenge.progress);
    this.setChip(challengeChip(vm.challenge.currentStep), true);
  }

  unmount(): void {
    if (this.root) {
      this.screen?.remove();
      this.root.classList.remove('mv-overlay-root');
    }
    this.root = null;
  }

  // --- internals -----------------------------------------------------------

  /** Trace the oval to `fraction` (0..1). offset = LEN * (1 - progress). */
  private setProgress(fraction: number): void {
    const f = Math.max(0, Math.min(1, fraction));
    this.prog.style.strokeDashoffset = String(this.progLen * (1 - f));
  }

  private setState(state: ScreenState): void {
    this.screen.dataset['state'] = state;
  }

  /** Light the first `n` step dots. */
  private setSteps(n: number): void {
    this.stepDots.forEach((dot, i) => dot.classList.toggle('on', i < n));
  }

  /** Show one chip icon (by key), hide the rest. */
  private setIcon(name: ChipIcon): void {
    (Object.keys(this.icons) as ChipIcon[]).forEach((key) =>
      this.icons[key].classList.toggle('on', key === name),
    );
  }

  /**
   * Update the chip copy + icon. Replays the swap animation only when the
   * content actually changes, so a steady state doesn't flicker every frame.
   */
  private setChip(copy: ChipCopy, animate: boolean): void {
    const changed = copy.icon !== this.lastIcon || copy.title !== this.lastTitle;
    if (!changed) return;
    this.lastIcon = copy.icon;
    this.lastTitle = copy.title;

    if (animate) {
      this.chip.classList.remove('mv-swap');
      // Force reflow so the animation restarts.
      void this.chip.offsetWidth;
      this.chip.classList.add('mv-swap');
    }
    this.setIcon(copy.icon);
    this.chipTitle.textContent = copy.title;
    this.chipSubtitle.textContent = copy.subtitle;
  }

  private showDone(): void {
    this.done.classList.add('show');
  }

  private hideDone(): void {
    this.done.classList.remove('show');
  }

  private buildIcons(container: HTMLElement): void {
    // face — the initial framing glyph.
    const face = svgEl('svg', { 'data-ic': 'face', viewBox: '0 0 24 24', fill: 'none' });
    face.appendChild(svgEl('circle', { cx: '12', cy: '12', r: '9', stroke: 'currentColor', 'stroke-width': '1.6' }));
    face.appendChild(svgEl('path', { d: 'M8.5 14.5s1.4 1.5 3.5 1.5 3.5-1.5 3.5-1.5', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round' }));
    face.appendChild(svgEl('circle', { cx: '9.5', cy: '10', r: '1', fill: 'currentColor' }));
    face.appendChild(svgEl('circle', { cx: '14.5', cy: '10', r: '1', fill: 'currentColor' }));

    // hold — a clock glyph for "hold still / adjust".
    const hold = svgEl('svg', { 'data-ic': 'hold', viewBox: '0 0 24 24', fill: 'none' });
    hold.appendChild(svgEl('path', { d: 'M12 7v5l3 2', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
    hold.appendChild(svgEl('circle', { cx: '12', cy: '12', r: '9', stroke: 'currentColor', 'stroke-width': '1.6' }));

    // eye — with the animated lid (blink).
    const eye = svgEl('svg', { 'data-ic': 'eye', viewBox: '0 0 24 24', fill: 'none' });
    eye.appendChild(svgEl('path', { d: 'M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12z', stroke: 'currentColor', 'stroke-width': '1.8' }));
    eye.appendChild(svgEl('circle', { class: 'mv-eye-lid', cx: '12', cy: '12', r: '3.2', fill: 'currentColor' }));

    // turn — head with the animated rotate.
    const turn = svgEl('svg', { 'data-ic': 'turn', viewBox: '0 0 24 24', fill: 'none' });
    const turnG = svgEl('g', { class: 'mv-turn-a' });
    turnG.appendChild(svgEl('circle', { cx: '12', cy: '9', r: '3.4', stroke: 'currentColor', 'stroke-width': '1.8' }));
    turnG.appendChild(svgEl('path', { d: 'M6 20c0-3.3 2.7-6 6-6s6 2.7 6 6', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' }));
    turn.appendChild(turnG);
    turn.appendChild(svgEl('path', { d: 'M20 6l2 2-2 2M4 6L2 8l2 2', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

    // nod — head with vertical up/down arrows (look up / look down).
    const nod = svgEl('svg', { 'data-ic': 'nod', viewBox: '0 0 24 24', fill: 'none' });
    const nodG = svgEl('g', { class: 'mv-nod-a' });
    nodG.appendChild(svgEl('circle', { cx: '12', cy: '10', r: '3.4', stroke: 'currentColor', 'stroke-width': '1.8' }));
    nodG.appendChild(svgEl('path', { d: 'M7 20c0-2.8 2.2-5 5-5s5 2.2 5 5', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' }));
    nod.appendChild(nodG);
    nod.appendChild(svgEl('path', { d: 'M12 2l2 2-2 2M12 2l-2 2 2 2', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));

    this.icons = { face, hold, eye, turn, nod };
    container.append(face, hold, eye, turn, nod);
  }

  private buildDone(): HTMLElement {
    const done = el('div', 'mv-done');
    const wrap = el('div', 'mv-wrap');

    const check = el('div', 'mv-check');
    const svg = svgEl('svg', { viewBox: '0 0 96 96' });
    svg.appendChild(svgEl('circle', { class: 'mv-ring', cx: '48', cy: '48', r: '45' }));
    svg.appendChild(svgEl('path', { class: 'mv-tick', d: 'M30 49l12 12 24-27' }));
    check.appendChild(svg);

    // The "done" state means the CAPTURE finished + frames uploaded — NOT that
    // liveness/match passed. The server decides (via signed webhook), so this
    // must NOT claim "You're verified"; that misleads the user and is the classic
    // trust-the-client bug. Say the honest thing: capture done, now verifying.
    const ttl = el('div', 'mv-ttl');
    ttl.textContent = 'Capture complete';
    const sub = el('div', 'mv-sub');
    sub.textContent = 'Verifying your identity…';

    wrap.append(check, ttl, sub);
    done.appendChild(wrap);
    return done;
  }
}

function el(tag: string, className: string): HTMLElement {
  const e = document.createElement(tag);
  if (className) e.className = className;
  return e;
}

function svgEl(tag: string, attrs: Record<string, string> = {}): SVGElement {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e as SVGElement;
}

let stylesInjected = false;
function injectStylesOnce(): void {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.textContent = OVERLAY_CSS;
  document.head.appendChild(style);
}

/**
 * Ported from demo/index.html — the screen-interior design only. Fonts are
 * exposed as CSS variables (`--mv-display` / `--mv-ui`) with serif/sans
 * fallbacks so hosts may override them (and optionally load Fraunces / Hanken
 * Grotesk from Google Fonts); nothing here hard-requires a webfont at runtime.
 */
const OVERLAY_CSS = `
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
.mv-oval-track{fill:none;stroke:rgba(255,255,255,.22);stroke-width:2.5}
.mv-oval-prog{fill:none;stroke:url(#mv-grad);stroke-width:4.5;stroke-linecap:round;
  transition:stroke-dashoffset .9s cubic-bezier(.33,0,.15,1);filter:drop-shadow(0 0 8px var(--mv-accent-glow))}
.mv-screen[data-state="hold"] .mv-oval-track,.mv-screen[data-state="active"] .mv-oval-track{animation:mv-trackpulse 2.2s ease-in-out infinite}
@keyframes mv-trackpulse{0%,100%{stroke:rgba(255,255,255,.22)}50%{stroke:rgba(255,255,255,.40)}}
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
.mv-nod-a{transform-origin:center;animation:mv-nod 2.6s ease-in-out infinite}
@keyframes mv-nod{0%,100%{transform:translateY(-2px)}50%{transform:translateY(2px)}}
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
.mv-screen[data-state="error"]{--mv-accent:var(--mv-err);--mv-accent-glow:var(--mv-err-glow)}
.mv-screen[data-state="error"] .mv-ic{background:rgba(242,139,130,.14);border-color:rgba(242,139,130,.28);color:var(--mv-err)}
`;
