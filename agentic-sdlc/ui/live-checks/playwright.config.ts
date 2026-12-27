import { defineConfig } from '@playwright/test';

/**
 * The checks of the two live exercises, see docs/live-runs/exercises.md. They run against the built files of the
 * merged version, which this serves itself:
 *   EXERCISE_1=<folder> npx playwright test -c live-checks bookmarks
 *   EXERCISE_1=<folder> EXERCISE_2=<folder> npx playwright test -c live-checks
 */
export default defineConfig({
  testDir: '.',
  timeout: 20_000,
  expect: { timeout: 3_000 },
  workers: 2,
  fullyParallel: true,
  reporter: [['list']],
  use: { channel: 'chrome', actionTimeout: 3_000 },
});
