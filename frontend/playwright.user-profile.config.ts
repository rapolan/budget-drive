import { defineConfig, devices } from '@playwright/test';

// Standalone config for user-profile-names.spec.ts only. That spec builds
// its own throwaway fixtures (fake users, created through the API against a
// local scratch database) and injects each user's session itself, so it must
// not depend on auth.setup.ts's seeded-admin storage state. Point it at a
// local stack with E2E_BASE_URL (frontend) and E2E_API_URL (backend), e.g.
// http://localhost:5273 and http://127.0.0.1:4100/api/v1 - see
// docs/TESTING.md section 2.81. Never aim it at a shared or production host.
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /user-profile-names\.spec\.ts/,
  timeout: 90_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5173',
    headless: true,
    ...devices['Desktop Chrome'],
  },
});
