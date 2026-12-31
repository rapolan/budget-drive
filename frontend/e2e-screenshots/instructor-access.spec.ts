import { test, expect, type Page, type Browser } from '@playwright/test';

/**
 * fix/instructor-data-leaks (docs/ARCHITECTURE.md "Instructor data access"):
 * an instructor's own screens (Today, Students, Profile) still work at
 * phone (375) and desktop (1280) after the server stopped sending them
 * enrollment money and refusing unassigned students' enrollments. Every API
 * call those screens make must succeed, and no money is shown.
 * fix/instructor-permissions (§69) added the office side: owner and staff
 * still get the students list, a student's fee flags and Enrollments tab,
 * and every Archive tab, each call answered 200 (unchanged).
 *
 * Runs against `npm run local-env` only (playwright.instructor-access.config.ts,
 * docs/TESTING.md section 2.101). Uses its fake instructor Marcus Webb.
 * Read-only.
 * feat/roles-model (§72): the instructor now sees their OWN fees ("Owed to
 * you", "Owes you $50") and
 * what they are asked to collect for a colleague (§72); every other amount stays off their screens.
 */

const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const INSTRUCTOR = { email: 'marcus.webb@example.com', password: 'InstructorPass123!' };
const OWNER = { email: 'owner@example.com', password: 'LocalTest123!' };
const STAFF = { email: 'staff@example.com', password: 'LocalTest123!' };
const VIEWER = { email: 'viewer@example.com', password: 'LocalTest123!' };
const SHOTS = process.env.E2E_SHOTS_DIR || 'e2e-screenshots/__screenshots__';

type Session = { token: string; tenantId: string };
const sessions: Record<string, Session> = {};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  for (const login of [INSTRUCTOR, OWNER, STAFF, VIEWER]) {
    const res = await request.post(`${API}/auth/login`, { data: login });
    expect(res.ok(), `${login.email} login`).toBeTruthy();
    const body = await res.json();
    sessions[login.email] = { token: body.data.token, tenantId: body.data.tenantId };
  }
});

/** Opens a page signed in, recording every failed API call and every students/status call. */
async function openAs(browser: Browser, email: string, width: number, path: string) {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 812 : 900 } });
  await context.addInitScript(
    ({ token, tenantId }) => {
      window.localStorage.setItem('auth_token', token);
      window.localStorage.setItem('tenant_id', tenantId);
      window.sessionStorage.clear();
    },
    sessions[email]
  );
  const page = await context.newPage();
  const failures: string[] = [];
  page.on('response', (r) => {
    const url = r.url();
    if (!url.includes('/api/v1/')) return;
    if (r.status() >= 400 || url.includes('/students/status/')) failures.push(`${r.status()} ${r.request().method()} ${url}`);
  });
  await page.goto(path);
  return { page, failures };
}

/** Every API GET answered 200, without its query string. */
function okCalls(page: Page) {
  const urls: string[] = [];
  page.on('response', (r) => {
    if (r.request().method() === 'GET' && r.status() === 200 && r.url().includes('/api/v1/')) urls.push(r.url().split('?')[0]);
  });
  return urls;
}

const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/instructor-${name}.png`, fullPage: true });

/**
 * No money on the instructor's screens - except their own fees, which §72
 * shows on purpose: the "Owed to you" list, "Owes you $50" and "Please collect $50 for ...".
 */
async function noMoneyButOwnFees(page: Page) {
  const text = await page.evaluate(() => {
    const main = document.querySelector('main')?.cloneNode(true) as HTMLElement | undefined;
    if (!main) return '';
    main.querySelectorAll('[aria-labelledby="owed-to-you-heading"]').forEach((el) => el.remove());
    return (main.textContent ?? '').replace(/owes you \$\d+(\.\d{2})?/gi, 'Owes you').replace(/please collect \$\d+(\.\d{2})?/gi, 'Please collect');
  });
  expect(text, 'no money outside the instructor\'s own fees').not.toContain('$');
}

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1);
}

for (const width of [375, 1280]) {
  const vp = width === 375 ? 'phone' : 'desktop';

  test(`${vp} / instructor: Today, Students (one of them, and Past students) and Profile load with no failed calls and no money`, async ({ browser }) => {
    const { page, failures } = await openAs(browser, INSTRUCTOR.email, width, '/my/today');
    await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // Open a lesson's details when there is one today.
    const view = page.getByRole('button', { name: 'View lesson details' }).first();
    if (await view.count()) {
      await view.click();
      await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
      await noMoneyButOwnFees(page);
      await shot(page, `lesson-detail-${vp}`);
      await page.getByRole('button', { name: 'Close' }).click();
    }
    await noHorizontalScroll(page);
    await shot(page, `today-${vp}`);

    await page.goto('/my/students');
    await expect(page.getByRole('heading', { name: 'Students', level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // Marcus has assigned students in the fake data: open the first one.
    const firstStudent = page.getByRole('region', { name: 'Your students' }).locator('[data-student]').first();
    const name = (await firstStudent.textContent()) ?? '';
    await firstStudent.click();
    await expect(page).toHaveURL(/\/my\/students\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('region', { name: name.trim() })).toBeVisible();
    await noMoneyButOwnFees(page);
    await noHorizontalScroll(page);
    await shot(page, `students-one-${vp}`);

    await page.goto('/my/students/past');
    await expect(page.getByRole('heading', { name: 'Past students', level: 1 })).toBeVisible();
    await page.waitForLoadState('networkidle');
    await noMoneyButOwnFees(page);
    await noHorizontalScroll(page);
    await shot(page, `students-past-${vp}`);

    await page.goto('/my/profile');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('main')).toContainText('Marcus');
    await noHorizontalScroll(page);
    await shot(page, `profile-${vp}`);

    expect(failures, 'failed or removed API calls').toEqual([]);
    await page.context().close();
  });

  for (const office of [OWNER, STAFF]) {
    const who = office === OWNER ? 'owner' : 'staff';

    test(`${vp} / ${who}: students, a student's fee flags and Enrollments tab, and every Archive tab still work (unchanged)`, async ({ browser }) => {
      const { page, failures } = await openAs(browser, office.email, width, '/students');
      const ok = okCalls(page);
      await expect(page.getByRole('group', { name: 'Student status' })).toBeVisible();
      await page.getByText('Ava Mitchell', { exact: true }).first().click();
      await page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: 'Enrollments' }).click();
      await expect(page.getByText(/Driver Training|Behind-the-wheel/i).first()).toBeVisible();
      await page.waitForLoadState('networkidle');
      await shot(page, `${who}-enrollments-${vp}`);

      await page.goto('/archive');
      await expect(page.getByRole('heading', { name: 'Archive', exact: true })).toBeVisible();
      for (const tab of ['Ready to Archive', 'Held', 'Sealed Archive']) {
        await page.getByRole('tab', { name: tab }).click();
        await page.waitForLoadState('networkidle');
        await expect(page.getByRole('main').getByRole('status', { name: 'Loading' }), `${tab} finished loading`).toHaveCount(0);
        await shot(page, `${who}-archive-${tab.replace(/ /g, '-').toLowerCase()}-${vp}`);
      }

      for (const call of [/\/students$|\/students\?/, /\/students\/[^/]+\/fee-flags$/, /\/students\/[^/]+\/enrollments$/,
        /\/students\/archive-worklist$/, /\/students\/archive-held$/, /\/students\/archive$/]) {
        expect(ok.some((u) => call.test(u)), `${who} got 200 for ${call}`).toBeTruthy();
      }
      expect(failures, 'failed API calls').toEqual([]);
      await page.context().close();
    });

    // fix/permissions-rest-of-api (§70): the office Dashboard is unchanged -
    // every write button is there and the money calls still answer 200.
    // The fake school's owner has not finished onboarding, so "/" shows the
    // set-up wizard for them (unchanged); "Finish later" would write, and
    // this spec is read-only, so the owner check stops at the wizard loading
    // cleanly and staff covers the Dashboard itself.
    test(`${vp} / ${who}: ${who === 'owner' ? 'home (set-up wizard) loads' : 'Home has its write buttons and asks for no revenue'}`, async ({ browser }) => {
      const { page, failures } = await openAs(browser, office.email, width, '/');
      const ok = okCalls(page);
      if (who === 'owner') {
        await expect(page.getByRole('heading', { name: 'Set up your school' })).toBeVisible();
        await page.waitForLoadState('networkidle');
        await shot(page, `owner-home-${vp}`);
        expect(failures, 'failed API calls').toEqual([]);
        await page.context().close();
        return;
      }
      await expect(page.getByRole('heading', { name: 'Needs you' })).toBeVisible();
      await page.waitForLoadState('networkidle');
      // Below 1024px, booking is the bar's own "Book" (§103).
      for (const name of ['Add a student', 'Take a payment', width < 1024 ? 'Book' : 'Book a lesson']) {
        await expect(page.getByRole('button', { name, exact: true }).first(), `${who} sees ${name}`).toBeVisible();
      }
      await shot(page, `${who}-dashboard-${vp}`);
      expect(ok.some((u) => /period-summary/.test(u)), 'Home asks for revenue (§104)').toBeFalsy();
      expect(failures, 'failed API calls').toEqual([]);
      await page.context().close();
    });
  }

  // fix/permissions-rest-of-api (§70): viewer is read-only. Its two screens
  // (Dashboard, Profile) load with every call answered, and show no write
  // button that the server would refuse. Its menu has Home and Certificate stock only (§71, §74).
  test(`${vp} / viewer: Dashboard and Profile load with no failed calls and no write buttons`, async ({ browser }) => {
    const { page, failures } = await openAs(browser, VIEWER.email, width, '/');
    const ok = okCalls(page);
    await expect(page.getByRole('heading', { name: 'Needs you' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    for (const name of [/^add a student$/i, /^book( a lesson)?$/i, /^take a payment$/i, /^mark /i, /^(completed|no-show|cancel)\b/i, /dismiss/i]) {
      await expect(page.getByRole('button', { name }), `viewer sees no ${name} button`).toHaveCount(0);
    }
    await expect(page.getByText('Correct', { exact: true })).toHaveCount(0);
    await noHorizontalScroll(page);
    await shot(page, `viewer-dashboard-${vp}`);

    // fix/permissions-pr-b (§71 c): the viewer's menu links only to Home and (§74) Certificate stock - no
    // Students, Lessons or Notifications pages that bounce.
    const menuLinks = page.getByRole('navigation', { name: 'Main' }).getByRole('link');
    await expect(menuLinks.first()).toBeInViewport();
    expect(await menuLinks.allInnerTexts(), 'viewer menu').toEqual(['Home', 'Certificate stock']);
    await page.screenshot({ path: `${SHOTS}/instructor-viewer-menu-${vp}.png`, animations: 'disabled' });
    for (const call of [/\/lessons$/, /\/students$/, /\/instructors$/, /\/dashboard\/no-show-alerts$/]) {
      expect(ok.some((u) => call.test(u)), `viewer got 200 for ${call}`).toBeTruthy();
    }

    await page.goto('/profile');
    await page.waitForLoadState('networkidle');
    // Own name/phone and own password stay editable for a viewer (own
    // account, allowed by the server); nothing else on the page writes.
    await expect(page.getByRole('main')).toContainText('viewer@example.com');
    await expect(page.getByRole('main')).toContainText('Viewer');
    await noHorizontalScroll(page);
    await shot(page, `viewer-profile-${vp}`);

    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });
}
