import { defineConfig, devices } from '@playwright/test';

// Standalone config for roles-model.spec.ts only (same shape as
// playwright.cancel-reason.config.ts). Runs against `npm run local-env`
// (backend :4100, frontend :5273, the throwaway bdp_local_test database).
// WRITES: the desktop instructor run marks one fee "Paid to me" and completes
// one lesson with a note - restart local-env (fresh database) before running
// it again.
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /roles-model\.spec\.ts/,
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    ...devices['Desktop Chrome'],
  },
});
