import { defineConfig } from '@playwright/test';

// Standalone config for start-of-page.spec.ts. Runs against
// `npm run local-env` (backend :4100, frontend :5273, fake data only).
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /start-of-page\.spec\.ts/,
  timeout: 60_000,
  retries: 0,
  workers: 4,
  fullyParallel: true,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },
  projects: [
    {
      name: 'chromium',
      // A machine with its own Chromium instead of Playwright's download.
      use: { browserName: 'chromium', launchOptions: { executablePath: process.env.E2E_CHROMIUM || undefined } },
    },
    // Needs `npx playwright install webkit` once.
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
