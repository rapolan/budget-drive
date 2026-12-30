import { defineConfig } from '@playwright/test';

// Standalone config for payments-locked.spec.ts. Runs against
// `npm run local-env` (backend :4100, frontend :5273, fake data only).
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /payments-locked\.spec\.ts/,
  timeout: 90_000,
  retries: 0,
  workers: 3,
  fullyParallel: true,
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
