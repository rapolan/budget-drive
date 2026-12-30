import { test, expect, type Browser } from '@playwright/test';

/**
 * fix/permissions-pr-b (docs/ARCHITECTURE.md Â§71): an instructor's Cancel on
 * the instructor's Today page asks why, and the lesson keeps the reason.
 *   - phone (375): the dialog opens from the lesson card, "Cancel lesson"
 *     stays disabled until a reason is picked, both reasons are offered,
 *     no sideways scroll; "Keep lesson" backs out with nothing changed.
 *   - desktop (1280): cancel for real with "Instructor / school cancelled";
 *     the lesson leaves the card, and the server has it cancelled with that
 *     reason and no fee flag (the instructor's own fee list, Â§71).
 * Office cancel is unchanged and covered by instructor-access.spec.ts and
 * the unit tests. Every API call must succeed.
 *
 * Runs against `npm run local-env` only (playwright.cancel-reason.config.ts,
 * docs/TESTING.md Â§2.104). WRITES one cancel - restart local-env (fresh
 * database) before running it again.
 */

const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const INSTRUCTOR = { email: 'marcus.webb@example.com', password: 'InstructorPass123!' };
const SHOTS = process.env.E2E_SHOTS_DIR || 'e2e-screenshots/__screenshots__';

type Session = { token: string; tenantId: string; instructorId: string };
let session: Session;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  const res = await request.post(`${API}/auth/login`, { data: INSTRUCTOR });
  expect(res.ok(), 'instructor login').toBeTruthy();
  const body = await res.json();
  const me = await request.get(`${API}/auth/me`, {
    headers: { Authorization: `Bearer ${body.data.token}`, 'X-Tenant-ID': body.data.tenantId },
  });
  const meData = (await me.json()).data;
  session = { token: body.data.token, tenantId: body.data.tenantId, instructorId: meData.instructorId ?? meData.user?.instructorId };
  expect(session.instructorId, 'Marcus has an instructor record').toBeTruthy();
});

async function openMySchedule(browser: Browser, width: number) {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 812 : 900 } });
  await context.addInitScript(({ token, tenantId }) => {
    window.localStorage.setItem('auth_token', token);
    window.localStorage.setItem('tenant_id', tenantId);
  }, session);
  const page = await context.newPage();
  const failures: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/') && r.status() >= 400) failures.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  await page.goto('/my/today');
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await page.waitForLoadState('networkidle');
  return { page, failures };
}

/** On the card while the lesson is on; under "Mark" once it has ended. */
const openers = (page: import('@playwright/test').Page) =>
  page.getByRole('main').getByRole('button', { name: /^(Cancel lesson$|Mark the lesson with )/ });
async function pressCancel(page: import('@playwright/test').Page) {
  const opener = openers(page).first();
  const inMenu = (await opener.textContent())?.trim() === 'Mark';
  await opener.click();
  if (inMenu) await page.getByRole('menuitem', { name: 'Cancel lesson' }).click();
}

const submitButton = (page: import('@playwright/test').Page) =>
  page.getByRole('dialog').or(page.locator('form')).getByRole('button', { name: 'Cancel lesson', exact: true }).last();

test('phone / instructor: Cancel asks why; "Cancel lesson" needs a reason; "Keep lesson" changes nothing', async ({ browser }) => {
  const { page, failures } = await openMySchedule(browser, 375);
  const cancelOnCard = openers(page).first();
  await expect(cancelOnCard, 'Marcus has a lesson to mark today in the fake data').toBeVisible();
  await pressCancel(page);

  await expect(page.getByText('Why is this lesson cancelled?')).toBeVisible();
  await expect(page.getByRole('radio', { name: /Student asked to cancel/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /Instructor \/ school cancelled/ })).toBeVisible();
  await expect(submitButton(page)).toBeDisabled();
  await page.screenshot({ path: `${SHOTS}/cancel-reason-dialog-empty-phone.png`, fullPage: true, animations: 'disabled' });

  await page.getByRole('radio', { name: /Student asked to cancel/ }).check();
  await expect(submitButton(page)).toBeEnabled();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1);
  await page.screenshot({ path: `${SHOTS}/cancel-reason-dialog-chosen-phone.png`, fullPage: true, animations: 'disabled' });

  await page.getByRole('button', { name: 'Keep lesson' }).click();
  await expect(page.getByText('Why is this lesson cancelled?')).toHaveCount(0);
  await expect(cancelOnCard).toBeVisible(); // still there, not cancelled
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

test('desktop / instructor: cancel with "Instructor / school cancelled" -> lesson cancelled with that reason, no fee flag', async ({ browser, request }) => {
  const headers = { Authorization: `Bearer ${session.token}`, 'X-Tenant-ID': session.tenantId };
  const { page, failures } = await openMySchedule(browser, 1280);

  const card = openers(page).first();
  await expect(card).toBeVisible();
  const lessonsBefore = (await (await request.get(`${API}/lessons/instructor/${session.instructorId}`, { headers })).json()).data as {
    id: string; status: string; studentName: string;
  }[];
  const scheduledBefore = new Set(lessonsBefore.filter((l) => l.status === 'scheduled').map((l) => l.id));
  const flagsBefore = (await (await request.get(`${API}/instructors/${session.instructorId}/fee-flags`, { headers })).json()).data.length;

  await pressCancel(page);
  await page.getByRole('radio', { name: /Instructor \/ school cancelled/ }).check();
  await page.screenshot({ path: `${SHOTS}/cancel-reason-dialog-chosen-desktop.png`, fullPage: true, animations: 'disabled' });
  const cancelCall = page.waitForResponse((r) => /\/lessons\/[^/]+\/cancel$/.test(r.url()));
  await submitButton(page).click();
  const response = await cancelCall;
  expect(response.status()).toBe(200);
  expect(response.request().postDataJSON()).toEqual({ allowCorrection: false, cancelReason: 'instructor_or_school' });
  await expect(page.getByText('Why is this lesson cancelled?')).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `${SHOTS}/cancel-reason-after-desktop.png`, fullPage: true, animations: 'disabled' });

  const lessonsAfter = (await (await request.get(`${API}/lessons/instructor/${session.instructorId}`, { headers })).json()).data as {
    id: string; status: string; cancelReason: string | null;
  }[];
  const cancelled = lessonsAfter.filter((l) => scheduledBefore.has(l.id) && l.status === 'cancelled');
  expect(cancelled, 'exactly one lesson cancelled').toHaveLength(1);
  expect(cancelled[0].cancelReason).toBe('instructor_or_school');
  const flagsAfter = (await (await request.get(`${API}/instructors/${session.instructorId}/fee-flags`, { headers })).json()).data.length;
  expect(flagsAfter, 'no fee flag for an instructor/school cancel').toBe(flagsBefore);

  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});
