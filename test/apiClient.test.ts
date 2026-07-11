/**
 * Unit tests for the MizanVerify frame-upload client (v2 per-step payload).
 *
 * Verifies the wire body matches the server's v2 FramesPayload EXACTLY:
 * snake_case `session_token`, a `steps` array of
 * {action, ear_series, yaw_series, pitch_series}, and whole-capture
 * `frames_b64`. A shape mismatch = the server rejects the upload.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { uploadFrames, UploadFramesError } from '../src/client/apiClient.js';

beforeEach(() => {
  vi.restoreAllMocks();
});
afterEach(() => {
  vi.restoreAllMocks();
});

function mockFetchOk(body: Record<string, unknown> = { status: 'processing' }) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 202,
    json: async () => body,
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const STEPS = [
  {
    action: 'turn_left',
    earSeries: [0.3, 0.3],
    yawSeries: [0, -25],
    pitchSeries: [0, 0],
  },
  {
    action: 'nod_up',
    earSeries: [0.3, 0.3],
    yawSeries: [0, 0],
    pitchSeries: [0, 18],
  },
];

describe('uploadFrames (v2)', () => {
  it('POSTs to the v1/sessions/{id}/frames endpoint', async () => {
    const fetchMock = mockFetchOk();
    await uploadFrames('https://verify.example/', 'sess_123', {
      sessionToken: 'tok',
      steps: STEPS,
      framesB64: ['AAAA', 'BBBB'],
    });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://verify.example/v1/sessions/sess_123/frames');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
  });

  it('sends the exact v2 body shape (session_token, steps[], frames_b64)', async () => {
    const fetchMock = mockFetchOk();
    await uploadFrames('https://verify.example', 'sess_123', {
      sessionToken: 'tok',
      steps: STEPS,
      framesB64: ['AAAA'],
    });

    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    // EXACT key set the service's v2 FramesPayload expects — snake_case wire names.
    expect(Object.keys(body).sort()).toEqual(
      ['frames_b64', 'session_token', 'steps'].sort(),
    );
    expect(body).toEqual({
      session_token: 'tok',
      steps: [
        {
          action: 'turn_left',
          ear_series: [0.3, 0.3],
          yaw_series: [0, -25],
          pitch_series: [0, 0],
        },
        {
          action: 'nod_up',
          ear_series: [0.3, 0.3],
          yaw_series: [0, 0],
          pitch_series: [0, 18],
        },
      ],
      frames_b64: ['AAAA'],
    });
  });

  it('preserves step order in the payload', async () => {
    const fetchMock = mockFetchOk();
    await uploadFrames('https://verify.example', 's', {
      sessionToken: 'tok',
      steps: STEPS,
      framesB64: [],
    });
    const body = JSON.parse(fetchMock.mock.calls[0]![1].body);
    expect(body.steps.map((s: { action: string }) => s.action)).toEqual([
      'turn_left',
      'nod_up',
    ]);
  });

  it('trims a trailing slash from the base URL', async () => {
    const fetchMock = mockFetchOk({});
    await uploadFrames('https://verify.example.ng/', 'sess-9', {
      sessionToken: 't',
      steps: [],
      framesB64: [],
    });

    expect(fetchMock.mock.calls[0]![0]).toBe(
      'https://verify.example.ng/v1/sessions/sess-9/frames',
    );
  });

  it('throws UploadFramesError with status + body on a non-2xx response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 422,
        text: async () => 'bad steps',
      }),
    );
    await expect(
      uploadFrames('https://verify.example', 's', {
        sessionToken: 'tok',
        steps: STEPS,
        framesB64: [],
      }),
    ).rejects.toBeInstanceOf(UploadFramesError);
    await expect(
      uploadFrames('https://verify.example', 's', {
        sessionToken: 'tok',
        steps: STEPS,
        framesB64: [],
      }),
    ).rejects.toThrow(/422/);
  });

  it('passes an AbortSignal through to fetch when provided', async () => {
    const fetchMock = mockFetchOk({});
    const controller = new AbortController();

    await uploadFrames(
      'https://verify.example.ng',
      'sess-1',
      { sessionToken: 't', steps: [], framesB64: [] },
      { signal: controller.signal },
    );

    expect(fetchMock.mock.calls[0]![1].signal).toBe(controller.signal);
  });
});
