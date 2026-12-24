import { defineConfig } from '@playwright/test';

// Standalone config for my-look.spec.ts only. Runs against
// `npm run local-env` (backend :4100, frontend :5273, fake data only).
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /my-look\.spec\.ts/,
  timeout: 60_000,
  retries: 0,
  workers: 3,
  fullyParallel: true,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    // Lets the same spec photograph an older build served on another port.
    launchOptions: {
      args: process.env.E2E_BASE_URL ? ['--disable-web-security'] : [],
      // A machine with its own Chromium instead of Playwright's download.
      executablePath: process.env.E2E_CHROMIUM || undefined,
    },
  },
});
