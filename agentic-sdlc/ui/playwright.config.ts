import { defineConfig } from '@playwright/test';

// Uses the installed Chrome, so no browser download is needed. Each test starts its own service.
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  use: { channel: 'chrome', viewport: { width: 1280, height: 900 } },
});
