import { defineConfig, devices } from '@playwright/test';

// Standalone config for time-off-reason-dropdown.spec.ts only (same shape as
// playwright.user-profile.config.ts). The spec logs in through the API as the
// SEED admin (fake data from backend/database/seeds) and injects the session
// itself. Point it at a local stack backed by a throwaway, seeded database
// with E2E_BASE_URL (frontend) and E2E_API_URL (backend) - see
// docs/TESTING.md section 2.88. Never aim it at a shared or production host:
// it creates a time-off row.
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /time-off-reason-dropdown\.spec\.ts/,
  timeout: 90_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    ...devices['Desktop Chrome'],
  },
});
