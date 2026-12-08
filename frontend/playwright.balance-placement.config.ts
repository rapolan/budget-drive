import { defineConfig, devices } from '@playwright/test';

// Standalone config for balance-placement.spec.ts only (same shape as
// playwright.drop-student.config.ts). Runs against `npm run local-env`
// (backend :4100, frontend :5273, the throwaway bdp_local_test database and
// its fake data). Read-only: it opens records and menus, it never saves.
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /balance-placement\.spec\.ts/,
  timeout: 120_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    ...devices['Desktop Chrome'],
  },
});
