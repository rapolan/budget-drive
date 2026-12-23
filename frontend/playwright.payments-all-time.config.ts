import { defineConfig, devices } from '@playwright/test';

// Standalone config for payments-all-time.spec.ts only (same
// shape as playwright.certificate-inventory.config.ts). Runs against
// `npm run local-env` (backend :4100, frontend :5273, the throwaway
// bdp_local_test database). Read-only: it writes nothing to the database.
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /payments-all-time\.spec\.ts/,
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    ...devices['Desktop Chrome'],
  },
});
