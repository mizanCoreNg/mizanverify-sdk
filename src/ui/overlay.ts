/**
 * Vanilla DOM/canvas guidance overlay — the framework-agnostic UX surface.
 *
 * Renders the video, a framing oval, the current instruction (quality hint or
 * challenge prompt), a progress ring, and success/failure states. The React
 * binding (src/react) reuses the same core state + copy; this class is the
 * no-framework option and the reference renderer.
 *
 * INTEGRATION LAYER (browser-only): needs the DOM. Not unit tested. See README.
 */

import type { ChallengeState } from '../core/challenge.js';
import type { QualityResult } from '../core/quality.js';
import { challengePrompt, qualityMessage } from './messages.js';

export interface OverlayViewModel {
  quality: QualityResult;
  challenge: ChallengeState;
  /** Camera/permission or fatal error message, if any. */
  error?: string | null;
}

export class Overlay {
  private root: HTMLElement | null = null;
  private hintEl!: HTMLElement;
  private ringEl!: HTMLElement;
  private ovalEl!: HTMLElement;
  readonly videoContainer: HTMLElement;

  constructor() {
    this.videoContainer = document.createElement('div');
  }

  mount(root: HTMLElement, video: HTMLVideoElement): void {
    this.root = root;
    root.classList.add('mv-overlay-root');
    root.style.position = 'relative';
    root.style.overflow = 'hidden';

    video.style.width = '100%';
    video.style.height = '100%';
    video.style.objectFit = 'cover';
    // Mirror the selfie view — natural for front-camera capture.
    video.style.transform = 'scaleX(-1)';
    root.appendChild(video);

    this.ovalEl = el('div', 'mv-oval');
    this.ringEl = el('div', 'mv-ring');
    this.hintEl = el('div', 'mv-hint');
    root.append(this.ovalEl, this.ringEl, this.hintEl);

    injectStylesOnce();
  }

  render(vm: OverlayViewModel): void {
    if (!this.root) return;

    if (vm.error) {
      this.hintEl.textContent = vm.error;
      this.setState('error');
      return;
    }
    if (vm.challenge.failed) {
      this.hintEl.textContent =
        vm.challenge.failureReason === 'timeout'
          ? 'Timed out — please try again'
          : 'Verification failed — please try again';
      this.setState('error');
      return;
    }
    if (vm.challenge.completed) {
      this.hintEl.textContent = 'Captured — verifying…';
      this.setState('success');
      this.setProgress(1);
      return;
    }

    // Quality gate takes precedence over the challenge prompt: fix framing
    // before we ask the user to perform a gesture.
    const message = !vm.quality.ok
      ? qualityMessage(vm.quality.hint)
      : challengePrompt(vm.challenge.currentStep);

    this.hintEl.textContent = message ?? '';
    this.setState(vm.quality.ok ? 'active' : 'guiding');
    this.setProgress(vm.challenge.progress);
  }

  private setProgress(fraction: number): void {
    const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
    this.ringEl.style.setProperty('--mv-progress', `${pct}`);
  }

  private setState(state: 'guiding' | 'active' | 'success' | 'error'): void {
    if (!this.root) return;
    this.root.dataset['mvState'] = state;
  }

  unmount(): void {
    this.root?.classList.remove('mv-overlay-root');
    this.root = null;
  }
}

function el(tag: string, className: string): HTMLElement {
  const e = document.createElement(tag);
  e.className = className;
  return e;
}

let stylesInjected = false;
function injectStylesOnce(): void {
  if (stylesInjected || typeof document === 'undefined') return;
  stylesInjected = true;
  const style = document.createElement('style');
  style.textContent = `
.mv-overlay-root { background: #000; color: #fff; font-family: system-ui, sans-serif; }
.mv-oval {
  position: absolute; inset: 0; margin: auto;
  width: 62%; aspect-ratio: 3 / 4;
  border: 3px solid rgba(255,255,255,.6);
  border-radius: 50% / 42%;
  box-shadow: 0 0 0 100vmax rgba(0,0,0,.45);
  pointer-events: none; transition: border-color .2s ease;
}
.mv-overlay-root[data-mv-state="active"] .mv-oval { border-color: #22c55e; }
.mv-overlay-root[data-mv-state="success"] .mv-oval { border-color: #22c55e; }
.mv-overlay-root[data-mv-state="error"] .mv-oval { border-color: #ef4444; }
.mv-ring {
  position: absolute; top: 12px; right: 12px;
  width: 44px; height: 44px; border-radius: 50%;
  background: conic-gradient(#22c55e calc(var(--mv-progress,0) * 1%), rgba(255,255,255,.2) 0);
  -webkit-mask: radial-gradient(circle 15px, transparent 98%, #000 100%);
          mask: radial-gradient(circle 15px, transparent 98%, #000 100%);
}
.mv-hint {
  position: absolute; left: 0; right: 0; bottom: 24px; text-align: center;
  font-size: 16px; font-weight: 600; padding: 8px 16px;
  text-shadow: 0 1px 3px rgba(0,0,0,.8);
}
`;
  document.head.appendChild(style);
}
