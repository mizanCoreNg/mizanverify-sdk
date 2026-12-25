import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createLivenessCapture } from '../src/controller.js';

const mocks = vi.hoisted(() => ({
  init: vi.fn(), close: vi.fn(), upload: vi.fn(), extract: vi.fn(),
}));
vi.mock('../src/capture/mediapipe.js', () => ({
  FaceMeshExtractor: class {
    init = mocks.init;
    close = mocks.close;
    extract = mocks.extract;
  },
}));
vi.mock('../src/client/apiClient.js', () => ({ uploadFrames: mocks.upload }));
vi.mock('../src/ui/overlay.js', () => ({ Overlay: class { mount() {} render() {} } }));
vi.mock('../src/capture/frameEncoder.js', () => ({ FrameEncoder: class {} }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
const video = { play: vi.fn(), setAttribute: vi.fn(), srcObject: null };
const getMedia = vi.fn();
const tracks = [{stop: vi.fn()}, {stop: vi.fn()}];
const stream = { getTracks: () => tracks };
const error = vi.fn();
const raf = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: getMedia } });
  vi.stubGlobal('document', { createElement: () => video });
  vi.stubGlobal('requestAnimationFrame', raf);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
});
afterEach(() => vi.unstubAllGlobals());
function capture() {
  const c = createLivenessCapture({
    baseUrl: 'https://example.invalid', sessionId: 'session', sessionToken: 'token',
    challenge: 'blink', onError: error,
  });
  c.mount({} as HTMLElement);
  return c;
}
function assertStopped() {
  for (const track of tracks) expect(track.stop).toHaveBeenCalledTimes(1);
  expect(video.srcObject).toBeNull();
  for (const spy of [raf, mocks.upload, mocks.extract, error]) expect(spy).not.toHaveBeenCalled();
}
it('discards a stream granted after unmount without attaching it', async () => {
  const permission = deferred<typeof stream>();
  getMedia.mockReturnValue(permission.promise);
  const c = capture();
  const pending = c.start();
  c.stop();
  permission.resolve(stream);
  await pending;
  expect(video.play).not.toHaveBeenCalled();
  expect(mocks.init).not.toHaveBeenCalled();
  assertStopped();
});
it('closes a model that finishes loading after stop', async () => {
  getMedia.mockResolvedValue(stream);
  const ready = deferred<void>();
  mocks.init.mockReturnValue(ready.promise);
  const c = capture();
  const pending = c.start();
  await vi.waitFor(() => expect(mocks.init).toHaveBeenCalledOnce());
  c.stop();
  mocks.close.mockClear();
  ready.resolve();
  await pending;
  expect(mocks.close).toHaveBeenCalledOnce();
  assertStopped();
});
it('ignores late playback errors after cancellation', async () => {
  getMedia.mockResolvedValue(stream);
  const playing = deferred<void>();
  video.play.mockReturnValue(playing.promise);
  const c = capture();
  const pending = c.start();
  await vi.waitFor(() => expect(video.play).toHaveBeenCalledOnce());
  c.stop();
  playing.reject(new Error('detached'));
  await pending;
  assertStopped();
});
it('starts only one loop and releases the active stream on stop', async () => {
  getMedia.mockResolvedValue(stream);
  mocks.extract.mockReturnValue({ faceCount: 0, faceBox: null });
  raf.mockReturnValue(42);
  const c = capture();
  await Promise.all([c.start(), c.start()]);
  expect(getMedia).toHaveBeenCalledOnce();
  expect(raf).toHaveBeenCalledOnce();
  c.stop();
  expect(cancelAnimationFrame).toHaveBeenCalledWith(42);
  expect(video.srcObject).toBeNull();
  for (const track of tracks) expect(track.stop).toHaveBeenCalledOnce();
  expect(mocks.close).toHaveBeenCalledOnce();
  expect(error).not.toHaveBeenCalled();
});
