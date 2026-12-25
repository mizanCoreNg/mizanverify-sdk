/**
 * Camera adapter — a thin getUserMedia wrapper.
 *
 * INTEGRATION LAYER (browser-only): requires a DOM + MediaDevices. Not unit
 * tested here; exercise it in a browser / e2e harness. See README.
 */

export interface CameraOptions {
  /** Preferred capture width (CSS px). Default 640. */
  width?: number;
  /** Preferred capture height (CSS px). Default 480. */
  height?: number;
  /** 'user' (front, selfie) or 'environment'. Default 'user'. */
  facingMode?: 'user' | 'environment';
}

export class Camera {
  private stream: MediaStream | null = null;
  readonly video: HTMLVideoElement;

  constructor(video?: HTMLVideoElement) {
    this.video = video ?? document.createElement('video');
    this.video.muted = true;
    this.video.playsInline = true;
    this.video.setAttribute('playsinline', 'true');
  }

  async start(options: CameraOptions = {}, signal?: AbortSignal): Promise<HTMLVideoElement> {
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      throw new Error('getUserMedia is not available in this environment');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        width: { ideal: options.width ?? 640 },
        height: { ideal: options.height ?? 480 },
        facingMode: options.facingMode ?? 'user',
      },
    });

    // A permission prompt may resolve after the component has unmounted.
    if (signal?.aborted) {
      stream.getTracks().forEach((track) => track.stop());
      return this.video;
    }
    this.stream = stream;
    this.video.srcObject = stream;
    await this.video.play();
    return this.video;
  }

  stop(): void {
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.video.srcObject = null;
  }

  get isRunning(): boolean {
    return this.stream !== null;
  }
}
