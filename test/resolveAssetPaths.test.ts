/**
 * Unit tests for `resolveAssetPaths` (pure, no DOM) in ../src/controller.
 *
 * Covers the turnkey default (only `baseUrl` given → MizanVerify-served
 * `{baseUrl}/assets/mediapipe/...` paths), explicit override (self-host / air-gap
 * / custom CDN values honored verbatim), and the trailing-slash `baseUrl` guard
 * (no double-slash in the defaults).
 */

import { describe, it, expect } from 'vitest';
import { resolveAssetPaths } from '../src/controller.js';

describe('resolveAssetPaths', () => {
  it('defaults both paths to the MizanVerify service when only baseUrl is given', () => {
    const resolved = resolveAssetPaths({ baseUrl: 'https://verifyapi.mizancore.ng' });

    expect(resolved.wasmBasePath).toBe(
      'https://verifyapi.mizancore.ng/assets/mediapipe/wasm',
    );
    expect(resolved.modelAssetPath).toBe(
      'https://verifyapi.mizancore.ng/assets/mediapipe/face_landmarker.task',
    );
  });

  it('honors explicit wasmBasePath and modelAssetPath verbatim (self-host / CDN override)', () => {
    const resolved = resolveAssetPaths({
      baseUrl: 'https://verifyapi.mizancore.ng',
      wasmBasePath: '/mediapipe/wasm',
      modelAssetPath: 'https://cdn.example.com/face_landmarker.task',
    });

    expect(resolved.wasmBasePath).toBe('/mediapipe/wasm');
    expect(resolved.modelAssetPath).toBe('https://cdn.example.com/face_landmarker.task');
  });

  it('honors an explicit override for only one path, defaulting the other', () => {
    const resolved = resolveAssetPaths({
      baseUrl: 'https://verifyapi.mizancore.ng',
      wasmBasePath: '/self/hosted/wasm',
      // modelAssetPath omitted → defaults from baseUrl
    });

    expect(resolved.wasmBasePath).toBe('/self/hosted/wasm');
    expect(resolved.modelAssetPath).toBe(
      'https://verifyapi.mizancore.ng/assets/mediapipe/face_landmarker.task',
    );
  });

  it('does not double-slash when baseUrl has a trailing slash', () => {
    const resolved = resolveAssetPaths({ baseUrl: 'https://verifyapi.mizancore.ng/' });

    expect(resolved.wasmBasePath).toBe(
      'https://verifyapi.mizancore.ng/assets/mediapipe/wasm',
    );
    expect(resolved.modelAssetPath).toBe(
      'https://verifyapi.mizancore.ng/assets/mediapipe/face_landmarker.task',
    );
    // Belt-and-braces: no "//" anywhere after the scheme.
    expect(resolved.wasmBasePath.replace('https://', '')).not.toContain('//');
    expect(resolved.modelAssetPath.replace('https://', '')).not.toContain('//');
  });

  it('trims exactly one trailing slash (path-style baseUrl)', () => {
    const resolved = resolveAssetPaths({ baseUrl: 'https://host.example/verify/' });

    expect(resolved.wasmBasePath).toBe('https://host.example/verify/assets/mediapipe/wasm');
    expect(resolved.modelAssetPath).toBe(
      'https://host.example/verify/assets/mediapipe/face_landmarker.task',
    );
  });
});
