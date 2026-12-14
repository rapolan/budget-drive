import { test, expect, type Browser, type Page } from '@playwright/test';

/**
 * feat/worksheet-student-details (docs/ARCHITECTURE.md §74, "Student details
 * from the worksheet"), at phone (375) and desktop (1280):
 *   - staff, desktop: on a form marked Issued for Marcus Lee (DOB on file,
 *     no permit), the DOB shows with Edit and the three permit fields are
 *     inputs; an expiration before the issue date is refused ON THAT FORM,
 *     nothing is saved and the typed values stay; fixed, the worksheet
 *     saves (sent for approval: the setting is off) and the student page
 *     shows the permit.
 *   - owner, phone: the same fields fit at 375px.
 *   - viewer and instructor: never see the worksheet or these fields.
 * Every API call must succeed except the one expected 400.
 *
 * Runs against `npm run local-env` only (playwright.worksheet-student-details.config.ts,
 * docs/TESTING.md §2.108). WRITES - restart local-env before running again.
 */

const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS_DIR || 'e2e-screenshots/__screenshots__';
const LOGINS = {
  owner: { email: 'owner@example.com', password: 'LocalTest123!' },
  staff: { email: 'staff@example.com', password: 'LocalTest123!' },
  instructor: { email: 'marcus.webb@example.com', password: 'InstructorPass123!' },
  viewer: { email: 'viewer@example.com', password: 'LocalTest123!' },
} as const;
type Role = keyof typeof LOGINS;
type Session = { token: string; tenantId: string };
const sessions = {} as Record<Role, Session>;
let marcusLeeId = '';

test.describe.configure({ mode: 'serial' });

const headers = (role: Role) => ({ Authorization: `Bearer ${sessions[role].token}`, 'X-Tenant-ID': sessions[role].tenantId });

function schoolDay(days = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(Date.now() + days * 86_400_000));
}

test.beforeAll(async ({ request }) => {
  for (const role of Object.keys(LOGINS) as Role[]) {
    const res = await request.post(`${API}/auth/login`, { data: LOGINS[role] });
    expect(res.ok(), `${role} login`).toBeTruthy();
    const body = await res.json();
    sessions[role] = { token: body.data.token, tenantId: body.data.tenantId };
  }
  // Stock: 5 DL 400D forms, 3 handed to Marcus Webb (the dialogs' own payloads).
  const batch = await request.post(`${API}/certificate-stock/batches`, {
    headers: headers('owner'),
    data: { formType: 'DL_400D', firstSerial: 'CS8000001', lastSerial: 'CS8000005', receivedOn: schoolDay(), issuedBeforeBdp: null },
  });
  expect(batch.status(), await batch.text()).toBe(201);
  const instructors = (await (await request.get(`${API}/instructors`, { headers: headers('owner') })).json()).data as { id: string; fullName: string }[];
  const webb = instructors.find((i) => i.fullName === 'Marcus Webb')!;
  const next = (await (await request.get(`${API}/certificate-stock/next?formType=DL_400D&count=3`, { headers: headers('owner') })).json()).data;
  const handed = await request.post(`${API}/certificate-stock/hand-out`, { headers: headers('owner'), data: { instructorId: webb.id, serials: next } });
  expect(handed.status(), await handed.text()).toBe(200);
  // Marcus Lee (adult, DOB and email on file, no permit) finishes behind-the-wheel training.
  const people = (await (await request.get(`${API}/search/people?q=Marcus%20Lee`, { headers: headers('owner') })).json()).data as { id: string; type: string; name: string }[];
  marcusLeeId = people.find((p) => p.type === 'student' && p.name === 'Marcus Lee')!.id;
  const btw = (await (await request.get(`${API}/certificate-stock/students/${marcusLeeId}/btw`, { headers: headers('owner') })).json()).data;
  expect(btw.permitNumber, 'no permit on file yet').toBeNull();
  if (!btw.enrollments[0].completed) {
    const done = await request.post(`${API}/enrollments/${btw.enrollments[0].enrollmentId}/complete`, { headers: headers('owner'), data: {} });
    expect(done.ok(), await done.text()).toBeTruthy();
  }
});

async function open(browser: Browser, role: Role, width: number, url: string, allow: RegExp[] = []) {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 812 : 900 } });
  await context.addInitScript(({ token, tenantId }) => {
    window.localStorage.setItem('auth_token', token);
    window.localStorage.setItem('tenant_id', tenantId);
  }, sessions[role]);
  const page = await context.newPage();
  const failures: string[] = [];
  page.on('response', (r) => {
    if (!r.url().includes('/api/v1/') || r.status() < 400) return;
    const line = `${r.status()} ${r.request().method()} ${r.url()}`;
    if (!allow.some((re) => re.test(line))) failures.push(line);
  });
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  return { page, failures };
}

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1);
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/worksheet-student-details-${name}.png`, fullPage: true, animations: 'disabled' });

/** Marks CS8000001 Issued to Marcus Lee on Marcus Webb's worksheet; returns that form. */
async function issueToMarcusLee(page: Page) {
  await page.getByLabel('Instructor').selectOption({ label: 'Marcus Webb' });
  await page.waitForLoadState('networkidle');
  const form = page.getByRole('group', { name: 'Form CS8000001' });
  await form.getByLabel('Issued').check();
  await form.getByLabel('Student').fill('Marcus Lee');
  await form.getByRole('button', { name: 'Marcus Lee' }).click();
  await expect(form.getByRole('button', { name: 'Edit date of birth' })).toBeVisible();
  return form;
}

// ---------------------------------------------------------------------------
test('desktop / staff: fill the missing permit; a bad order is refused on that form; fixed, it saves to the student', async ({ browser, request }) => {
  const { page, failures } = await open(browser, 'staff', 1280, '/certificates?section=worksheet', [/^400 POST .*\/certificate-stock\/worksheet$/]);
  const form = await issueToMarcusLee(page);
  // Blank permit fields are inputs; the DOB on file shows with Edit.
  for (const label of ['Permit number', 'Permit issue date', 'Permit expiration']) await expect(form.getByLabel(label)).toHaveValue('');
  await shot(page, 'staff-fields-desktop');

  await form.getByLabel('Permit number').fill('I7654321');
  await form.getByLabel('Permit issue date').fill('2026-06-01');
  await form.getByLabel('Permit expiration').fill('2026-01-01');
  await form.getByLabel('Completion date on the worksheet').fill(schoolDay(-1));
  await form.getByLabel(/match the student record/).check();
  const refused = page.waitForResponse((r) => r.url().endsWith('/certificate-stock/worksheet'));
  await page.getByRole('button', { name: 'Record worksheet' }).click();
  const res = await refused;
  expect(res.status()).toBe(400);
  const sent = res.request().postDataJSON();
  expect(sent.entries[0].studentChanges).toEqual({ learnerPermitNumber: 'I7654321', learnerPermitIssueDate: '2026-06-01', learnerPermitExpiration: '2026-01-01' });
  // Only Issued forms carry details; the others send null.
  expect(sent.entries.slice(1).every((e: { studentChanges: unknown }) => e.studentChanges === null)).toBe(true);
  await expect(form.getByRole('alert')).toContainText('permit issue date must be on or before the permit expiration date. Nothing was saved.');
  await expect(form.getByLabel('Permit number')).toHaveValue('I7654321');
  await shot(page, 'staff-error-on-form-desktop');
  // Nothing was saved.
  const after = (await (await request.get(`${API}/certificate-stock/students/${marcusLeeId}/btw`, { headers: headers('owner') })).json()).data;
  expect(after.permitNumber).toBeNull();

  await form.getByLabel('Permit expiration').fill('2027-06-01');
  const saved = page.waitForResponse((r) => r.url().endsWith('/certificate-stock/worksheet'));
  await page.getByRole('button', { name: 'Record worksheet' }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByRole('status')).toContainText('1 sent for approval');
  await shot(page, 'staff-saved-desktop');

  const student = (await (await request.get(`${API}/certificate-stock/students/${marcusLeeId}/btw`, { headers: headers('owner') })).json()).data;
  expect(student).toMatchObject({ permitNumber: 'I7654321', permitIssueDate: '2026-06-01', permitExpiration: '2027-06-01' });
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

test('phone / owner: the details fit at 375px (filled values with Edit)', async ({ browser }) => {
  const { page, failures } = await open(browser, 'owner', 375, '/certificates?section=worksheet');
  await page.getByLabel('Instructor').selectOption({ label: 'Marcus Webb' });
  await page.waitForLoadState('networkidle');
  const form = page.getByRole('group', { name: 'Form CS8000002' });
  await form.getByLabel('Issued').check();
  await form.getByLabel('Student').fill('Marcus Lee');
  await form.getByRole('button', { name: 'Marcus Lee' }).click();
  // Saved by the staff run: now shown as values with Edit.
  await expect(form.getByText('I7654321')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Edit permit number' })).toBeVisible();
  await form.getByRole('button', { name: 'Edit permit number' }).click();
  await expect(form.getByLabel('Permit number')).toHaveValue('I7654321');
  await noSideScroll(page);
  await shot(page, 'owner-fields-phone');
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

for (const { size, width } of [{ size: 'phone', width: 375 }, { size: 'desktop', width: 1280 }]) {
  test(`${size} / viewer and instructor: no worksheet, no student fields`, async ({ browser }) => {
    for (const role of ['viewer', 'instructor'] as const) {
      const { page, failures } = await open(browser, role, width, '/certificates?section=worksheet');
      await expect(page.getByLabel('Permit number')).toHaveCount(0);
      await expect(page.getByText('Record from worksheet')).toHaveCount(0);
      await noSideScroll(page);
      await shot(page, `${role}-no-worksheet-${size}`);
      expect(failures, `${role} failed API calls`).toEqual([]);
      await page.context().close();
    }
  });
}
