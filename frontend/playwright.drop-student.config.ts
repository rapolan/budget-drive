import { defineConfig, devices } from '@playwright/test';

// Standalone config for drop-student-balance-box.spec.ts only (same shape as
// playwright.time-off-reason.config.ts). Runs against `npm run local-env`
// (backend :4100, frontend :5273, the throwaway bdp_local_test database and
// its fake data). Never aim it at a shared or production host: it records a
// refund, a write-off and a drop.
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /drop-student-balance-box\.spec\.ts/,
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    ...devices['Desktop Chrome'],
  },
});
