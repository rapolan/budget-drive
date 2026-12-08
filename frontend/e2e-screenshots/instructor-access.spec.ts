import { test, expect, type Page, type Browser } from '@playwright/test';

/**
 * fix/instructor-data-leaks (docs/ARCHITECTURE.md "Instructor data access"):
 * an instructor's own screens (Today, My Students, Profile) still work at
 * phone (375) and desktop (1280) after the server stopped sending them
 * enrollment money and refusing unassigned students' enrollments. Every API
 * call those screens make must succeed, and no money is shown. The owner's
 * Enrollments tab is checked too (unchanged).
 *
 * Runs against `npm run local-env` only (playwright.instructor-access.config.ts,
 * docs/TESTING.md section 2.101). Uses its fake instructor Marcus Webb.
 * Read-only.
 */

const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const INSTRUCTOR = { email: 'marcus.webb@example.com', password: 'InstructorPass123!' };
const OWNER = { email: 'owner@example.com', password: 'LocalTest123!' };
const SHOTS = process.env.E2E_SHOTS_DIR || 'e2e-screenshots/__screenshots__';

type Session = { token: string; tenantId: string };
const sessions: Record<string, Session> = {};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  for (const login of [INSTRUCTOR, OWNER]) {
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

const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/instructor-${name}.png`, fullPage: true });

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1);
}

for (const width of [375, 1280]) {
  const vp = width === 375 ? 'phone' : 'desktop';

  test(`${vp} / instructor: Today, My Students (Active + History, expanded) and Profile load with no failed calls and no money`, async ({ browser }) => {
    const { page, failures } = await openAs(browser, INSTRUCTOR.email, width, '/my/today');
    await expect(page.getByRole('heading', { name: 'My Schedule' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // Open a lesson's details when there is one today.
    const view = page.getByRole('button', { name: 'View lesson details' }).first();
    if (await view.count()) {
      await view.click();
      await expect(page.getByRole('button', { name: 'Close' })).toBeVisible();
      await expect(page.getByRole('main')).not.toContainText('$');
      await shot(page, `lesson-detail-${vp}`);
      await page.getByRole('button', { name: 'Close' }).click();
    }
    await noHorizontalScroll(page);
    await shot(page, `today-${vp}`);

    await page.goto('/my/students');
    await expect(page.getByRole('heading', { name: 'My Students' })).toBeVisible();
    await page.waitForLoadState('networkidle');
    // Marcus has assigned students in the fake data: open the first one.
    const firstStudent = page.locator('main button').filter({ hasText: /lessons|hours|enrollment/i }).first();
    await expect(firstStudent).toBeVisible();
    await firstStudent.click();
    await expect(page.locator('main').getByText(/driver training|driver education/i).first()).toBeVisible();
    await expect(page.getByRole('main')).not.toContainText('$');
    await noHorizontalScroll(page);
    await shot(page, `students-active-${vp}`);

    await page.getByRole('tab', { name: 'History' }).click();
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('main')).not.toContainText('$');
    await shot(page, `students-history-${vp}`);

    await page.goto('/my/profile');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('main')).toContainText('Marcus');
    await noHorizontalScroll(page);
    await shot(page, `profile-${vp}`);

    expect(failures, 'failed or removed API calls').toEqual([]);
    await page.context().close();
  });

  test(`${vp} / owner: a student's Enrollments tab still loads (unchanged for owner/admin/staff)`, async ({ browser }) => {
    const { page, failures } = await openAs(browser, OWNER.email, width, '/students');
    await expect(page.getByRole('group', { name: 'Student status' })).toBeVisible();
    await page.getByText('Ava Mitchell', { exact: true }).first().click();
    await page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: 'Enrollments' }).click();
    await expect(page.getByText(/Driver Training|Behind-the-wheel/i).first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    await shot(page, `owner-enrollments-${vp}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });
}
