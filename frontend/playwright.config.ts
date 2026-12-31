import { defineConfig, devices, type Project } from '@playwright/test';

// The one config for every browser spec in e2e-screenshots/. They run by hand,
// not in CI, against `npm run local-env` (backend :4100, frontend :5273, fake
// data only; docs/TESTING.md §2.94):
//
//   npx playwright test student-menu --trace off          one spec, by a part of its name
//   npx playwright test --project booking-phone           one project, by its name
//   npx playwright test --list                            what there is
//
// Naming the spec is enough: each is in one project only, except start-of-page
// (Chromium and WebKit: add --project start-of-page for the first alone). A new
// spec that signs in by itself gets a line in SPECS; without one it is in
// `signed-in`.

/** What a spec needs. Without `parallel` its tests run one after the other. */
type Needs = { minutes?: number; workers?: number; parallel?: true; files?: string; args?: string[] };

const PARALLEL: Needs = { workers: 4, parallel: true };
// Another address than the backend expects: its answers are another origin's.
const OTHER_ORIGIN = process.env.E2E_BASE_URL ? ['--disable-web-security'] : [];

const SPECS: Record<string, Needs> = {
  approvals: { minutes: 2 },
  'booking-payment': PARALLEL,
  'booking-phone': PARALLEL,
  'booking-several': PARALLEL,
  'cancel-reason': { minutes: 2 },
  'certificate-inventory': { minutes: 2 },
  'collect-for-colleague': {},
  contacted: {},
  'fees-part-2': {},
  'finish-by-hours': PARALLEL,
  'fit-the-screen': PARALLEL,
  'forms-leaving': PARALLEL,
  'glass-windows': PARALLEL,
  'home-phone': { minutes: 3 },
  'hours-elsewhere': PARALLEL,
  'instructor-access': { minutes: 2 },
  'moved-price': PARALLEL,
  'my-look': { workers: 3, parallel: true, args: OTHER_ORIGIN },
  'new-booking': PARALLEL,
  'new-home': { workers: 3 },
  'new-lessons': { workers: 3 },
  'only-a-person': PARALLEL,
  'payments-all-time': { minutes: 2 },
  'payments-locked': { minutes: 1.5, workers: 3, parallel: true },
  'pickup-zip': { minutes: 2 },
  'roles-model': { minutes: 2 },
  'shared-browser': {},
  'shared-look': { minutes: 3, workers: 4, parallel: true, args: OTHER_ORIGIN },
  'side-by-side': PARALLEL,
  // Creates its own school, so it needs no login.
  signup: { files: 'signup-(onboarding-e2e|visual-refresh)' },
  'start-of-page': PARALLEL,
  'student-badges': {},
  'student-menu': PARALLEL,
  'students-by-lessons': {},
  // Desktop Chromium goes back by itself on a long swipe anywhere on a touch
  // screen, also on a page without any script (ARCHITECTURE.md §114). Off here,
  // so that what is left is the app's own doing.
  'swipe-back': { minutes: 3, args: ['--disable-features=OverscrollHistoryNavigation'] },
  'time-off-reason-dropdown': { minutes: 1.5 },
  'user-profile-names': { minutes: 1.5 },
  'worksheet-student-details': { minutes: 2 },
};

// A machine with its own Chromium instead of Playwright's download.
const launchOptions = { executablePath: process.env.E2E_CHROMIUM || undefined };

const fileOf = (name: string, files = name) => new RegExp(`[\\\\/]${files}\\.spec\\.ts$`);

const ownProjects: Project[] = Object.entries(SPECS).map(([name, needs]) => ({
  name,
  testMatch: fileOf(name, needs.files),
  timeout: (needs.minutes ?? 1) * 60_000,
  workers: needs.workers ?? 1,
  fullyParallel: needs.parallel ?? false,
  use: { browserName: 'chromium', launchOptions: { ...launchOptions, args: needs.args } },
}));

export default defineConfig({
  testDir: './e2e-screenshots',
  retries: 0,
  workers: 4,
  use: {
    baseURL: process.env.E2E_BASE_URL || 'http://localhost:5273',
    headless: true,
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
  },
  projects: [
    ...ownProjects,

    // What writes comes last and one after the other: all of them hold the numbers against the database.
    { name: 'number-cards', testMatch: fileOf('number-cards'), grepInvert: /writes:/, timeout: 60_000, fullyParallel: true, use: { launchOptions } },
    { name: 'number-cards-writes', testMatch: fileOf('number-cards'), grep: /writes:/, timeout: 60_000, workers: 1, dependencies: ['number-cards'], use: { launchOptions } },

    // The same spec in Safari's engine; needs `npx playwright install webkit` once.
    { name: 'start-of-page-webkit', testMatch: fileOf('start-of-page'), timeout: 60_000, fullyParallel: true, use: { browserName: 'webkit' } },

    // Every other spec: signed in once as the admin, and one after the other.
    { name: 'sign-in', testMatch: /auth\.setup\.ts/, use: { launchOptions } },
    {
      name: 'signed-in',
      testIgnore: [...Object.entries(SPECS).map(([name, needs]) => fileOf(name, needs.files)), fileOf('number-cards'), /auth\.setup\.ts/],
      timeout: 30_000,
      workers: 1,
      dependencies: ['sign-in'],
      use: { ...devices['Desktop Chrome'], storageState: 'e2e-screenshots/.auth/admin.json', launchOptions },
    },
  ],
});
