import { defineConfig, devices } from '@playwright/test';

// Standalone config for worksheet-student-details.spec.ts only (same shape as
// playwright.certificate-inventory.config.ts). Runs against `npm run local-env`
// (backend :4100, frontend :5273, the throwaway bdp_local_test database).
// WRITES: a stock batch, a hand-out, one refused and one saved worksheet
// (Marcus Lee's permit details) - restart local-env (fresh database) before
// running it again.
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /worksheet-student-details\.spec\.ts/,
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    ...devices['Desktop Chrome'],
  },
});
