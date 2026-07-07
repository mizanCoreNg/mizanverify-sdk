import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { uploadFrames } from '../src/client/apiClient.js';

describe('uploadFrames', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('POSTs to /v1/sessions/{id}/frames with the exact service contract body', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ status: 'accepted' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await uploadFrames('https://verify.example.ng', 'sess-123', {
      sessionToken: 'tok-abc',
      earSeries: [0.3, 0.12, 0.31],
      yawSeries: [0, 15, 30],
      framesB64: ['aaa', 'bbb'],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('https://verify.example.ng/v1/sessions/sess-123/frames');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');

    const body = JSON.parse(init.body);
    // EXACT key set the service's FramesPayload expects — snake_case wire names.
    expect(Object.keys(body).sort()).toEqual(
      ['ear_series', 'frames_b64', 'session_token', 'yaw_series'].sort(),
    );
    expect(body.session_token).toBe('tok-abc');
    expect(body.ear_series).toEqual([0.3, 0.12, 0.31]);
    expect(body.yaw_series).toEqual([0, 15, 30]);
    expect(body.frames_b64).toEqual(['aaa', 'bbb']);

    expect(result).toEqual({ status: 'accepted' });
  });

  it('trims a trailing slash from the base URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
    });
    vi.stubGlobal('fetch', fetchMock);

    await uploadFrames('https://verify.example.ng/', 'sess-9', {
      sessionToken: 't',
      earSeries: [],
      yawSeries: [],
      framesB64: [],
    });

    expect(fetchMock.mock.calls[0]![0]).toBe(
      'https://verify.example.ng/v1/sessions/sess-9/frames',
    );
  });

  it('throws with status + body on a non-2xx response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: async () => ({ message: 'session expired' }),
      text: async () => '{"message":"session expired"}',
    });
    vi.stubGlobal('fetch', fetchMock);

    await expect(
      uploadFrames('https://verify.example.ng', 'sess-x', {
        sessionToken: 't',
        earSeries: [],
        yawSeries: [],
        framesB64: [],
      }),
    ).rejects.toThrow(/422/);
  });

  it('passes an AbortSignal through to fetch when provided', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({}),
    });
    vi.stubGlobal('fetch', fetchMock);
    const controller = new AbortController();

    await uploadFrames(
      'https://verify.example.ng',
      'sess-1',
      { sessionToken: 't', earSeries: [], yawSeries: [], framesB64: [] },
      { signal: controller.signal },
    );

    expect(fetchMock.mock.calls[0]![1].signal).toBe(controller.signal);
  });
});
