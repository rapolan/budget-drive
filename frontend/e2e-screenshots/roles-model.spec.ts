import { test, expect, type Browser, type Page } from '@playwright/test';
import { openAllPages } from './frame';

/**
 * feat/roles-model (docs/ARCHITECTURE.md §72): the five roles, each at phone
 * (375) and desktop (1280).
 *   - owner: Settings > General is editable; Team invite offers Admin.
 *   - admin: Settings > General is read-only with the owner-only note,
 *     Scheduling stays editable; Team invite has no Admin option.
 *   - staff: no Revenue from lessons / Treasury / Settings links; Certificates
 *     without record/void; Instructors without Add / Hourly Rate; Students
 *     "Mark paid" dialog but no Waive.
 *   - instructor: Students' "Owed to you" lists a fee from a student who
 *     isn't on the roster (Diego, phone while outstanding; his record stays
 *     403) with "Paid to me"; Today's Finish lesson asks for an optional
 *     note. The desktop run WRITES: one "Paid to me" (the phone then goes)
 *     and one completed lesson with a note.
 *   - viewer: read-only office screens, no Settings link.
 * Every API call must succeed (no 4xx from a screen a role can reach).
 *
 * Runs against `npm run local-env` only (npx playwright test roles-model,
 * docs/TESTING.md §2.105). Restart local-env before running it again.
 * Marcus's lesson of today starts at 9 AM: before that he has nothing to finish.
 */

const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS_DIR || 'e2e-screenshots/__screenshots__';
const LOGINS = {
  owner: { email: 'owner@example.com', password: 'LocalTest123!' },
  admin: { email: 'admin@example.com', password: 'AdminPassword123!' },
  staff: { email: 'staff@example.com', password: 'LocalTest123!' },
  instructor: { email: 'marcus.webb@example.com', password: 'InstructorPass123!' },
  viewer: { email: 'viewer@example.com', password: 'LocalTest123!' },
} as const;
type Role = keyof typeof LOGINS;
type Session = { token: string; tenantId: string };
const sessions = {} as Record<Role, Session>;

const WIDTHS = [
  { name: 'phone', width: 375 },
  { name: 'desktop', width: 1280 },
] as const;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  for (const role of Object.keys(LOGINS) as Role[]) {
    const res = await request.post(`${API}/auth/login`, { data: LOGINS[role] });
    expect(res.ok(), `${role} login`).toBeTruthy();
    const body = await res.json();
    sessions[role] = { token: body.data.token, tenantId: body.data.tenantId };
  }
});

async function open(browser: Browser, role: Role, width: number, path: string) {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 812 : 900 } });
  await context.addInitScript(({ token, tenantId }) => {
    window.localStorage.setItem('auth_token', token);
    window.localStorage.setItem('tenant_id', tenantId);
  }, sessions[role]);
  const page = await context.newPage();
  const failures: string[] = [];
  page.on('response', (r) => {
    if (r.url().includes('/api/v1/') && r.status() >= 400) failures.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  return { page, failures };
}

const headers = (role: Role) => ({ Authorization: `Bearer ${sessions[role].token}`, 'X-Tenant-ID': sessions[role].tenantId });

async function instructorId(request: import('@playwright/test').APIRequestContext): Promise<string> {
  const me = (await (await request.get(`${API}/auth/me`, { headers: headers('instructor') })).json()).data;
  return me.instructorId ?? me.user?.instructorId;
}

async function go(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1);
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/roles-${name}.png`, fullPage: true, animations: 'disabled' });

async function openSettingsTab(page: Page, tab: string) {
  await page.getByRole('button', { name: tab, exact: true }).click();
}

for (const { name: size, width } of WIDTHS) {
  test(`${size} / owner: General editable, invite offers Admin`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'owner', width, '/settings');
    await expect(page.getByRole('heading', { name: 'Settings', exact: true })).toBeVisible();
    await openSettingsTab(page, 'General');
    await expect(page.getByText("Only the school's owner can change these settings.")).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, `owner-settings-general-${size}`);

    await openSettingsTab(page, 'Team');
    await page.getByRole('button', { name: /Invite User/ }).click();
    const roleSelect = page.locator('#invite-role');
    await expect(roleSelect.locator('option[value="admin"]')).toHaveCount(1);
    await shot(page, `owner-team-invite-${size}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });

  test(`${size} / admin: General read-only, Scheduling editable, invite has no Admin`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'admin', width, '/settings');
    await openSettingsTab(page, 'General');
    await expect(page.getByText("Only the school's owner can change these settings.")).toBeVisible();
    await expect(page.locator('fieldset[disabled]')).toHaveCount(1);
    await noSideScroll(page);
    await shot(page, `admin-settings-general-${size}`);

    await openSettingsTab(page, 'Scheduling');
    await expect(page.locator('fieldset[disabled]')).toHaveCount(0);
    await shot(page, `admin-settings-scheduling-${size}`);

    await openSettingsTab(page, 'Team');
    await shot(page, `admin-team-${size}`);
    await page.getByRole('button', { name: /Invite User/ }).click();
    const roleSelect = page.locator('#invite-role');
    await expect(roleSelect.locator('option[value="admin"]')).toHaveCount(0);
    await expect(roleSelect.locator('option[value="staff"]')).toHaveCount(1);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });

  test(`${size} / staff: no settings/earnings, no certificate issue/void, no instructor pay, no Waive`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'staff', width, '/');
    await openAllPages(page);
    await expect(page.getByRole('link', { name: 'Revenue from lessons' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Treasury' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await shot(page, `staff-dashboard-${size}`);

    await go(page, '/certificates');
    await expect(page.getByRole('button', { name: /Record void/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Record certificate/ })).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, `staff-certificates-${size}`);

    await go(page, '/instructors');
    await expect(page.getByRole('button', { name: /Add Instructor/ })).toHaveCount(0);
    await expect(page.getByText('Hourly Rate')).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, `staff-instructors-${size}`);

    await go(page, '/students');
    await expect(page.getByRole('button', { name: 'Waive outstanding fees' })).toHaveCount(0);
    const markPaid = page.getByRole('button', { name: 'Mark outstanding fees paid' }).first();
    if (await markPaid.count()) {
      await markPaid.click();
      await expect(page.getByRole('button', { name: 'Mark paid', exact: true })).toBeVisible();
      await noSideScroll(page);
      await shot(page, `staff-mark-fees-paid-dialog-${size}`);
      await page.getByRole('button', { name: 'Not yet' }).click();
    }
    await shot(page, `staff-students-${size}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });

  test(`${size} / viewer: read-only, no Settings`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'viewer', width, '/');
    await openAllPages(page);
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Revenue from lessons' })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await noSideScroll(page);
    await shot(page, `viewer-home-${size}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });
}

// Diego Fuentes isn't on Marcus's roster (no assigned instructor) but Marcus
// taught his Nov 30 no-show - the fake data's off-roster fee (§72 "Owed to you").
const owedToYou = (page: Page) => page.getByRole('region', { name: 'Owed to you' });
const diegoRow = (page: Page) => owedToYou(page).getByRole('listitem').filter({ hasText: 'Diego Fuentes' });

/** On the card while the lesson is on; under "Mark" once it has ended. */
const openers = (page: Page) => page.getByRole('main').getByRole('button', { name: /^(Finish lesson$|Mark the lesson with )/ });
async function pressFinish(page: Page) {
  const opener = openers(page).first();
  const inMenu = (await opener.textContent())?.trim() === 'Mark';
  await opener.click();
  if (inMenu) await page.getByRole('menuitem', { name: 'Finish lesson' }).click();
}

test('phone / instructor: "Owed to you" lists an off-roster fee with phone; Paid to me dialog (no save); Complete asks for a note (closed again)', async ({ browser, request }) => {
  const { page, failures } = await open(browser, 'instructor', 375, '/my/students');
  await expect(page.getByRole('heading', { name: 'Students', level: 1 })).toBeVisible();
  await expect(diegoRow(page), 'Diego owes Marcus in the fake data').toBeVisible();
  await expect(diegoRow(page)).toContainText('$50');
  // The fake data books it 9 days before today, so the date moves.
  await expect(diegoRow(page)).toContainText(/No-show, [A-Z][a-z]{2} \d{1,2}/);
  await expect(diegoRow(page).getByRole('link')).toHaveAttribute('href', /^tel:/);
  // Diego isn't on the roster, and his record stays closed to Marcus.
  await expect(page.getByRole('link', { name: 'Diego Fuentes', exact: true })).toHaveCount(0);
  const flags = (await (await request.get(`${API}/instructors/${await instructorId(request)}/fee-flags`, { headers: headers('instructor') })).json()).data;
  const diego = flags.find((f: { studentName: string }) => f.studentName === 'Diego Fuentes');
  expect((await request.get(`${API}/students/${diego.studentId}`, { headers: headers('instructor') })).status()).toBe(403);
  await noSideScroll(page);
  await shot(page, 'instructor-my-students-phone');

  await diegoRow(page).getByRole('button', { name: /^Paid to me/ }).click();
  await expect(page.getByRole('heading', { name: 'Paid to me' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mark paid to me' })).toBeDisabled();
  await page.getByText('Zelle', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Mark paid to me' })).toBeEnabled();
  await noSideScroll(page);
  await shot(page, 'instructor-paid-to-me-dialog-phone');
  await page.getByRole('button', { name: 'Not yet' }).click();

  await go(page, '/my/today');
  const complete = openers(page).first();
  await expect(complete, 'Marcus has a lesson to mark today').toBeVisible();
  await pressFinish(page);
  await expect(page.getByLabel('Note for next time (optional)')).toBeVisible();
  await noSideScroll(page);
  await shot(page, 'instructor-complete-dialog-phone');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(page.getByLabel('Note for next time (optional)')).toHaveCount(0);
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

test('desktop / instructor: mark the off-roster fee Paid to me (200); the phone goes; complete a lesson with a note', async ({ browser }) => {
  const { page, failures } = await open(browser, 'instructor', 1280, '/my/students');
  await expect(diegoRow(page)).toBeVisible();
  await shot(page, 'instructor-my-students-desktop');
  await diegoRow(page).getByRole('button', { name: /^Paid to me/ }).click();
  await page.getByText('Zelle', { exact: true }).click();
  const paidCall = page.waitForResponse((r) => /\/fee-flags\/[^/]+\/paid-to-me$/.test(r.url()));
  await page.getByRole('button', { name: 'Mark paid to me' }).click();
  const paid = await paidCall;
  expect(paid.status()).toBe(200);
  await expect(page.getByRole('heading', { name: 'Paid to me' })).toHaveCount(0);
  await page.waitForLoadState('networkidle');
  await expect(diegoRow(page), 'no longer owed').toHaveCount(0);
  await page.getByRole('button', { name: 'Settled fees' }).click();
  const settled = page.getByRole('dialog', { name: 'Settled fees' }).getByRole('listitem').filter({ hasText: 'Diego Fuentes' });
  await expect(settled).toContainText(/Paid to you .*\(Zelle\)/);
  await expect(settled.getByRole('link'), 'no phone once paid').toHaveCount(0);
  await shot(page, 'instructor-after-paid-to-me-desktop');
  await page.keyboard.press('Escape');

  await go(page, '/my/today');
  await pressFinish(page);
  await page.getByLabel('Note for next time (optional)').fill('  Smooth lane changes; work on parallel parking.  ');
  await shot(page, 'instructor-complete-dialog-desktop');
  const completeCall = page.waitForResponse((r) => /\/lessons\/[^/]+\/complete$/.test(r.url()));
  await page.getByRole('dialog').getByRole('button', { name: 'Finish lesson' }).click();
  const done = await completeCall;
  expect(done.status()).toBe(200);
  expect(done.request().postDataJSON()).toMatchObject({ instructorNote: 'Smooth lane changes; work on parallel parking.' });
  await page.waitForLoadState('networkidle');
  await shot(page, 'instructor-after-complete-desktop');
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});
