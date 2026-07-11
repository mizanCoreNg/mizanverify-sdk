/**
 * MizanVerify service API client.
 *
 * Streams captured challenge frames to the verification service. The request
 * body mirrors the service's v2 `FramesPayload` EXACTLY (snake_case wire names):
 *
 *   POST {baseUrl}/v1/sessions/{sessionId}/frames
 *   {
 *     "session_token": string,
 *     "steps": [
 *       { "action": "turn_left",
 *         "ear_series":   number[],
 *         "yaw_series":   number[],
 *         "pitch_series": number[] },
 *       ...
 *     ],
 *     "frames_b64": string[]   // base64 JPEG frames across the WHOLE capture
 *   }
 *
 * The server validates each step's SERIES against its OWN expected action (never
 * the client's `action` label) so both the actions and their order are bound;
 * `frames_b64` drive passive PAD + face-match, unchanged. The server — not this
 * client — decides liveness/match (ISO 30107-3 PAD) and later notifies MizanCore
 * via a signed webhook. The SDK never reports a pass.
 */

/** One challenge step's recorded series (wire shape). */
export interface UploadStep {
  /** The action the client believes it captured (server re-validates the series). */
  action: string;
  earSeries: number[];
  yawSeries: number[];
  pitchSeries: number[];
}

export interface UploadFramesInput {
  /** Session token minted by MizanCore's startBiometricSession. */
  sessionToken: string;
  /** Per-step series, one entry per challenge action, in challenge order. */
  steps: UploadStep[];
  /** Base64-encoded JPEG frames (no data: URI prefix), across the whole capture. */
  framesB64: string[];
}

export interface UploadFramesOptions {
  signal?: AbortSignal;
  /** Extra headers (e.g. correlation id) merged into the request. */
  headers?: Record<string, string>;
}

/** Whatever the service returns for an accepted frame batch. */
export type UploadFramesResponse = Record<string, unknown>;

export class UploadFramesError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
    this.name = 'UploadFramesError';
  }
}

export async function uploadFrames(
  baseUrl: string,
  sessionId: string,
  input: UploadFramesInput,
  options: UploadFramesOptions = {},
): Promise<UploadFramesResponse> {
  const base = baseUrl.replace(/\/+$/, '');
  const url = `${base}/v1/sessions/${encodeURIComponent(sessionId)}/frames`;

  const payload = {
    session_token: input.sessionToken,
    steps: input.steps.map((s) => ({
      action: s.action,
      ear_series: s.earSeries,
      yaw_series: s.yawSeries,
      pitch_series: s.pitchSeries,
    })),
    frames_b64: input.framesB64,
  };

  const init: RequestInit = {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(options.headers ?? {}),
    },
    body: JSON.stringify(payload),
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
      body,
    );
  }

  return (await response.json()) as UploadFramesResponse;
}

async function safeReadBody(response: {
  text?: () => Promise<string>;
  json?: () => Promise<unknown>;
}): Promise<string> {
  try {
    if (typeof response.text === 'function') {
      return await response.text();
    }
    if (typeof response.json === 'function') {
      return JSON.stringify(await response.json());
    }
  } catch {
    /* ignore body read failures */
  }
  return '';
}
