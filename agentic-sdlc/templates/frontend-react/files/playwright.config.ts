import { defineConfig } from '@playwright/test';

// One worker: the tests share the real backend and its Oracle database.
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  fullyParallel: false,
  retries: 0,
  // The report tells which requirement each test belongs to, by the id in its name.
  reporter: [['list'], ['junit', { outputFile: 'reports/tests/e2e.xml' }]],
  use: { baseURL: 'http://127.0.0.1:5173' },
  webServer: { command: 'npm run dev', url: 'http://127.0.0.1:5173', reuseExistingServer: false, timeout: 60_000 },
  projects: [
    { name: 'desktop', use: { browserName: 'chromium', viewport: { width: 1280, height: 800 } } },
    { name: 'phone', use: { browserName: 'chromium', viewport: { width: 375, height: 667 } } },
  ],
});
