import { defineConfig, devices } from '@playwright/test';

// Standalone config for cancel-reason.spec.ts only (same shape as
// playwright.instructor-access.config.ts). Runs against `npm run local-env`
// (backend :4100, frontend :5273, the throwaway bdp_local_test database).
// WRITES: the desktop run cancels one of Marcus Webb's lessons for real -
// local-env starts from a fresh database each time, so restart it before
// running this again.
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /cancel-reason\.spec\.ts/,
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    ...devices['Desktop Chrome'],
  },
});
