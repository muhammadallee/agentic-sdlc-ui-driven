import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Many tests here run real git and real child processes. They take seconds on Windows under load.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
