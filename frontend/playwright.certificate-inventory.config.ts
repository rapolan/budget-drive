import { defineConfig, devices } from '@playwright/test';

// Standalone config for certificate-inventory.spec.ts only (same shape as
// playwright.approvals.config.ts). Runs against `npm run local-env`
// (backend :4100, frontend :5273, the throwaway bdp_local_test database).
// WRITES: two stock batches, a hand-out, a backdated hand-out (E2E_DB_URL,
// local database only), one worksheet and one lost form - restart local-env
// (fresh database) before running it again.
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /certificate-inventory\.spec\.ts/,
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    ...devices['Desktop Chrome'],
  },
});
