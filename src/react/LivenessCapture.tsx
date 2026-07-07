/**
 * <LivenessCapture/> — thin React binding over createLivenessCapture.
 *
 * The component MizanCore's internet-banking-ui / staff-console drops in. It
 * owns a container ref, creates the controller on mount, starts capture, and
 * forwards lifecycle callbacks. The server owns the liveness decision — this
 * component only surfaces guided-capture progress + completion.
 *
 * INTEGRATION LAYER (browser-only): renders a live camera surface. Not unit
 * tested here (needs a DOM + camera + MediaPipe WASM). See README.
 */

import { useEffect, useRef } from 'react';
import {
  createLivenessCapture,
  type LivenessCaptureConfig,
  type LivenessCaptureController,
} from '../controller.js';
import type { ChallengeState } from '../core/challenge.js';

export interface LivenessCaptureProps
  extends Omit<LivenessCaptureConfig, 'onComplete' | 'onError' | 'onProgress'> {
  onComplete?: (response: Record<string, unknown>) => void;
  onError?: (error: Error) => void;
  onProgress?: (state: ChallengeState) => void;
  className?: string;
  style?: React.CSSProperties;
}

export function LivenessCapture(props: LivenessCaptureProps): React.ReactElement {
  const {
    onComplete,
    onError,
    onProgress,
    className,
    style,
    ...captureConfig
  } = props;

  const containerRef = useRef<HTMLDivElement | null>(null);
  // Keep the latest callbacks without re-creating the controller each render.
  const cbRef = useRef({ onComplete, onError, onProgress });
  cbRef.current = { onComplete, onError, onProgress };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let controller: LivenessCaptureController | null = createLivenessCapture({
      ...(captureConfig as LivenessCaptureConfig),
      onComplete: (r) => cbRef.current.onComplete?.(r),
      onError: (e) => cbRef.current.onError?.(e),
      onProgress: (s) => cbRef.current.onProgress?.(s),
    });

    controller.mount(container);
    controller.start().catch((e) =>
      cbRef.current.onError?.(e instanceof Error ? e : new Error(String(e))),
    );

    return () => {
      controller?.stop();
      controller = null;
    };
    // Re-init only when the session identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    captureConfig.baseUrl,
    captureConfig.sessionId,
    captureConfig.sessionToken,
    captureConfig.challenge,
  ]);

  return (
    <div
      ref={containerRef}
      className={className}
      style={{ width: '100%', height: '100%', ...style }}
    />
  );
}
