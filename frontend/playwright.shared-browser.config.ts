import { defineConfig } from '@playwright/test';

// Standalone config for shared-browser.spec.ts only. Runs against
// `npm run local-env` (backend :4100, frontend :5273, fake data only).
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /shared-browser\.spec\.ts/,
  timeout: 60_000,
  retries: 0,
  // One at a time: signing out cancels that person's tokens everywhere.
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    launchOptions: {
      // A machine with its own Chromium instead of Playwright's download.
      executablePath: process.env.E2E_CHROMIUM || undefined,
    },
  },
});
