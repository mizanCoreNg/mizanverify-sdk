import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Pure core + client logic is tested in a plain Node environment (no DOM).
    // Browser adapters under src/capture are integration layers and are not unit-tested here.
    environment: 'node',
    include: ['test/**/*.test.ts'],
  },
});
