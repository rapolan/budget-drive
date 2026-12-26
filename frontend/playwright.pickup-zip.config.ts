import { defineConfig, devices } from '@playwright/test';

// Standalone config for pickup-zip.spec.ts only (same shape as
// playwright.student-record-certificate-date.config.ts). Runs against
// `npm run local-env` (backend :4100, frontend :5273, the throwaway
// bdp_local_test database). WRITES: one fake lesson per viewport for the
// fake student Olivia Martin.
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /pickup-zip\.spec\.ts/,
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    actionTimeout: 10_000,
    ...devices['Desktop Chrome'],
    launchOptions: {
      // A machine with its own Chromium instead of Playwright's download.
      executablePath: process.env.E2E_CHROMIUM || undefined,
    },
  },
});
