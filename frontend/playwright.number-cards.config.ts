import { defineConfig } from '@playwright/test';

// Standalone config for number-cards.spec.ts. Runs against
// `npm run local-env` (backend :4100, frontend :5273, fake data only).
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /number-cards\.spec\.ts/,
  timeout: 60_000,
  retries: 0,
  workers: 4,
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
  // What writes comes last and one after the other: all of them hold the numbers against the database.
  projects: [
    { name: 'reads', grepInvert: /writes:/ },
    { name: 'writes', grep: /writes:/, fullyParallel: false, dependencies: ['reads'] },
  ],
});
