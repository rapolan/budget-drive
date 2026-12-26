import { defineConfig } from '@playwright/test';

// Standalone config for swipe-back.spec.ts only. Runs against
// `npm run local-env` (backend :4100, frontend :5273, fake data only).
export default defineConfig({
  testDir: './e2e-screenshots',
  testMatch: /swipe-back\.spec\.ts/,
  timeout: 180_000,
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    launchOptions: {
      // Desktop Chromium goes back by itself on a long swipe anywhere on a
      // touch screen, also on a page without any script (ARCHITECTURE.md §114).
      // Off here, so that what is left is the app's own doing.
      args: ['--disable-features=OverscrollHistoryNavigation'],
      // A machine with its own Chromium instead of Playwright's download.
      executablePath: process.env.E2E_CHROMIUM || undefined,
    },
  },
});
