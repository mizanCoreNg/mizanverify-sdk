/**
 * Frame encoder — draws a video frame to a canvas and returns a base64 JPEG
 * (without the `data:` URI prefix), matching the service's `frames_b64` field.
 *
 * INTEGRATION LAYER (browser-only): requires canvas 2D + a live <video>. Not
 * unit tested here. See README.
 */

export interface EncodeOptions {
  /** JPEG quality 0..1. Default 0.8. */
  quality?: number;
  /** Downscale so the longer side is at most this many px. Default 480. */
  maxSide?: number;
}

export class FrameEncoder {
  private readonly canvas: HTMLCanvasElement;

  constructor(canvas?: HTMLCanvasElement) {
    this.canvas = canvas ?? document.createElement('canvas');
  }

  /** Returns base64 JPEG (no `data:image/jpeg;base64,` prefix). */
  encode(video: HTMLVideoElement, options: EncodeOptions = {}): string {
    const quality = options.quality ?? 0.8;
    const maxSide = options.maxSide ?? 480;

    const vw = video.videoWidth || video.width;
    const vh = video.videoHeight || video.height;
    if (!vw || !vh) {
      throw new Error('Video has no dimensions yet — is it playing?');
    }

    const scale = Math.min(1, maxSide / Math.max(vw, vh));
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);
    this.canvas.width = w;
    this.canvas.height = h;

    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not acquire a 2D canvas context');
    }
    ctx.drawImage(video, 0, 0, w, h);

    const dataUrl = this.canvas.toDataURL('image/jpeg', quality);
    // Strip the "data:image/jpeg;base64," prefix.
    const comma = dataUrl.indexOf(',');
    return comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
  }
}
