import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    react: 'src/react/index.ts',
  },
  format: ['esm'],
  dts: true,
  clean: true,
  sourcemap: true,
  treeshake: true,
  // React and MediaPipe are provided by the host app / loaded at runtime.
  external: ['react', 'react/jsx-runtime', '@mediapipe/tasks-vision'],
});
