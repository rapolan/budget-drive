import { createRequire } from 'node:module';
import path from 'node:path';
import { test, expect, type Browser, type Page, type APIRequestContext, type Locator } from '@playwright/test';

/**
 * feat/certificate-inventory (docs/ARCHITECTURE.md §74), at phone (375) and desktop (1280):
 *   - owner: receive a DL 400D batch (count first, two issued on paper before
 *     BDP), hand 4 out to Marcus Webb; one hand-out backdated 50 days shows
 *     the 45-day flag on the Stock page and the Dashboard; record a worksheet
 *     (Issued to Marcus Lee, Voided, Still with instructor; "Enter another
 *     serial" warns for an office form and blocks a used one); mark a form
 *     lost or stolen; every batch adds up; the DL 803 print page.
 *   - admin: receives, hands out, no lost/stolen.
 *   - staff: hands out and records worksheets (Issued goes for approval), no
 *     Receive.
 *   - viewer: "Certificate stock" read-only, no student column, no buttons.
 *   - instructor: "My Certificates" with the disabled Scan button.
 * Every API call must succeed and nothing may scroll sideways at 375px.
 *
 * Runs against `npm run local-env` only (npx playwright test certificate-inventory,
 * docs/TESTING.md §2.107). E2E_DB_URL must point at bdp_local_test: one
 * hand-out is backdated there (the database guard's own rule: version + 1).
 * WRITES - restart local-env before running again.
 */

const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS_DIR || 'e2e-screenshots/__screenshots__';
const DB_URL = process.env.E2E_DB_URL || '';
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

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  for (const role of Object.keys(LOGINS) as Role[]) {
    const res = await request.post(`${API}/auth/login`, { data: LOGINS[role] });
    expect(res.ok(), `${role} login`).toBeTruthy();
    const body = await res.json();
    sessions[role] = { token: body.data.token, tenantId: body.data.tenantId };
  }
});

const headers = (role: Role) => ({ Authorization: `Bearer ${sessions[role].token}`, 'X-Tenant-ID': sessions[role].tenantId });

async function open(browser: Browser, role: Role, width: number, url: string) {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 812 : 900 } });
  await context.addInitScript(({ token, tenantId }) => {
    window.localStorage.setItem('auth_token', token);
    window.localStorage.setItem('tenant_id', tenantId);
  }, sessions[role]);
  const page = await context.newPage();
  const failures: string[] = [];
  page.on('response', (r) => {
    if (!r.url().includes('/api/v1/') || r.status() < 400) return;
    failures.push(`${r.status()} ${r.request().method()} ${r.url()}`);
  });
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  return { page, failures };
}

async function go(page: Page, url: string) {
  await page.waitForTimeout(250); // a window that just closed gives its place in the history back
  await page.goto(url);
  await page.waitForLoadState('networkidle');
}

/** The fake school's owner has not finished onboarding: "Finish later" leads to the Dashboard. */
async function pastOnboarding(page: Page) {
  if (await page.getByRole('heading', { name: 'Set up your school' }).isVisible()) {
    await page.getByRole('button', { name: 'Finish later' }).click();
    await page.waitForLoadState('networkidle');
    await go(page, '/');
  }
}

/** Home's row for forms held too long, under "Needs you" (§104). */
const heldRow = (page: Page) =>
  page.getByRole('region', { name: 'Needs you' }).getByRole('listitem').filter({ hasText: /certificate forms? held over 45 days/ });

async function noSideScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1);
}

const shot = (page: Page, name: string) =>
  page.screenshot({ path: `${SHOTS}/certificate-inventory-${name}.png`, fullPage: true, animations: 'disabled' });

/** The school's calendar day (America/Los_Angeles in the fake data), offset by `days`. */
function schoolDay(days = 0): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(d);
}

/** The batch card holding `serial` (the innermost block with its Serials button). */
const batchCard = (page: Page, serial: string): Locator =>
  page.locator('div').filter({ hasText: serial }).filter({ has: page.getByRole('button', { name: /^(Serials|Hide serials)$/ }) }).last();

type SummaryBatch = { id: string; formType: string; firstSerial: string };
async function batchId(request: APIRequestContext, firstSerial: string): Promise<string> {
  const body = await (await request.get(`${API}/certificate-stock`, { headers: headers('owner') })).json();
  const batch = (body.data.batches as SummaryBatch[]).find((b) => b.firstSerial === firstSerial);
  expect(batch, `batch ${firstSerial}`).toBeTruthy();
  return batch!.id;
}

// ---------------------------------------------------------------------------
test('desktop / owner: receive a batch (count first), hand 4 out to an instructor', async ({ browser, request }) => {
  const { page, failures } = await open(browser, 'owner', 1280, '/certificates?section=stock');
  await expect(page.getByText('No certificate stock entered yet')).toBeVisible();
  await shot(page, 'owner-stock-empty-desktop');

  await page.getByRole('button', { name: 'Receive forms' }).click();
  await page.getByLabel('Form type').selectOption('DL_400D');
  await page.getByLabel('First serial').fill('CS7000001');
  await page.getByLabel('Last serial').fill('cs7000012 ');
  await expect(page.getByLabel('Date received')).toHaveValue(schoolDay());
  await page.getByLabel('Some of these were already issued on paper (before BDP)').check();
  await page.getByLabel('Issued on paper: first').fill('CS7000001');
  await page.getByLabel('Issued on paper: last').fill('CS7000002');
  await page.getByRole('button', { name: 'Check count' }).click();
  await expect(page.getByRole('button', { name: 'Add 12 forms' })).toBeVisible();
  await shot(page, 'owner-receive-count-desktop');
  const saved = page.waitForResponse((r) => r.url().endsWith('/api/v1/certificate-stock/batches') && r.request().method() === 'POST');
  await page.getByRole('button', { name: 'Add 12 forms' }).click();
  const res = await saved;
  expect(res.status()).toBe(201);
  expect(Object.keys(res.request().postDataJSON()).sort()).toEqual(['firstSerial', 'formType', 'issuedBeforeBdp', 'lastSerial', 'receivedOn']);
  await page.waitForLoadState('networkidle');

  // A DL 400C batch for the office, with the dialog's own payload.
  const c = await request.post(`${API}/certificate-stock/batches`, {
    headers: headers('owner'),
    data: { formType: 'DL_400C', firstSerial: 'C9000001', lastSerial: 'C9000005', receivedOn: schoolDay(), issuedBeforeBdp: null },
  });
  expect(c.status(), await c.text()).toBe(201);

  await page.getByRole('button', { name: 'Hand out' }).click();
  await page.getByLabel('Instructor').selectOption({ label: 'Marcus Webb' });
  await page.getByLabel('How many').fill('4');
  await expect(page.getByRole('button', { name: 'Hand out 4' })).toBeEnabled();
  await shot(page, 'owner-hand-out-desktop');
  const handed = page.waitForResponse((r) => r.url().endsWith('/certificate-stock/hand-out'));
  await page.getByRole('button', { name: 'Hand out 4' }).click();
  expect((await handed).status()).toBe(200);
  await go(page, '/certificates?section=stock');
  await expect(page.getByText(/Marcus Webb/).first()).toBeVisible();
  await expect(page.getByText('CS7000003', { exact: true })).toBeVisible();
  await expect(page.getByText('Adds up').first()).toBeVisible();
  await shot(page, 'owner-stock-after-hand-out-desktop');
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

test('local database: one hand-out backdated 50 days (the guard allows it with version + 1)', async () => {
  expect(DB_URL, 'E2E_DB_URL (bdp_local_test only)').toMatch(/\/bdp_local_test$/);
  const backendRequire = createRequire(path.resolve(process.cwd(), '../backend/package.json'));
  const { Client } = backendRequire('pg');
  const client = new Client({ connectionString: DB_URL });
  await client.connect();
  try {
    const r = await client.query(
      `UPDATE certificate_stock_serials SET held_since = now() - interval '50 days', version = version + 1
        WHERE serial_number = 'CS7000005' AND state = 'with_instructor'`
    );
    expect(r.rowCount).toBe(1);
  } finally {
    await client.end();
  }
});

test('desktop / owner: the 45-day flag on the Dashboard and the Stock page', async ({ browser }) => {
  const { page, failures } = await open(browser, 'owner', 1280, '/');
  await pastOnboarding(page);
  const alert = heldRow(page);
  await expect(alert).toContainText('Marcus Webb (1)');
  await shot(page, 'owner-dashboard-flag-desktop');
  await alert.getByRole('button', { name: /^Open/ }).click();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('1 over 45 days')).toBeVisible();
  await expect(page.getByText(/50 days/)).toBeVisible();
  await shot(page, 'owner-stock-flag-desktop');
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

test('desktop / owner: record a worksheet - Issued, Voided, Still with instructor; another serial warns or blocks', async ({ browser, request }) => {
  // Marcus Lee (an adult in the fake data) finishes behind-the-wheel training first,
  // with EnrollmentDetail's own payload.
  const people = (await (await request.get(`${API}/search/people?q=Marcus%20Lee`, { headers: headers('owner') })).json()).data as {
    id: string;
    type: string;
    name: string;
  }[];
  const student = people.find((p) => p.type === 'student' && p.name === 'Marcus Lee');
  expect(student, 'Marcus Lee').toBeTruthy();
  const btw = (await (await request.get(`${API}/certificate-stock/students/${student!.id}/btw`, { headers: headers('owner') })).json()).data;
  const enrollment = btw.enrollments[0];
  if (!enrollment.completed) {
    const done = await request.post(`${API}/enrollments/${enrollment.enrollmentId}/complete`, {
      headers: headers('owner'),
      data: { completionReason: undefined },
    });
    expect(done.ok(), await done.text()).toBeTruthy();
  }

  const { page, failures } = await open(browser, 'owner', 1280, '/certificates?section=worksheet');
  await expect(page.getByText('Worksheet scan · coming soon')).toBeVisible();
  await page.getByLabel('Instructor').selectOption({ label: 'Marcus Webb' });
  await page.waitForLoadState('networkidle');
  for (const s of ['CS7000003', 'CS7000004', 'CS7000005', 'CS7000006']) await expect(page.getByText(s, { exact: true })).toBeVisible();

  // Another serial: an office form warns; one issued on paper is blocked.
  await page.getByLabel('Enter another serial').fill('CS7000007');
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByText(/CS7000007 is not assigned to this instructor \(it is in the office\)/)).toBeVisible();
  await shot(page, 'owner-worksheet-not-assigned-desktop');
  await page.getByLabel('Enter another serial').fill('CS7000001');
  await page.getByRole('button', { name: 'Look up' }).click();
  await expect(page.getByText("CS7000001 is already issued before BDP. It can't be recorded again.")).toBeVisible();
  await page.getByLabel('Enter another serial').fill('');

  const issued = page.getByRole('group', { name: 'Form CS7000003' });
  await issued.getByLabel('Issued').check();
  await issued.getByLabel('Student').fill('Marcus Lee');
  await issued.getByRole('button', { name: 'Marcus Lee' }).click();
  await expect(issued.getByRole('button', { name: 'Edit date of birth' })).toBeVisible();
  await expect(issued.getByText('Complete', { exact: true })).toBeVisible();
  await expect(issued.getByText('0 of 6', { exact: true })).toBeVisible();
  await issued.getByLabel('Completion date on the worksheet').fill(schoolDay(-1));
  await issued.getByLabel(/match the student record/).check();

  const voided = page.getByRole('group', { name: 'Form CS7000004' });
  await voided.getByLabel('Voided').check();
  await voided.getByLabel('Reason (required)').fill('Wrote the wrong date');
  await voided.getByLabel('Spoiled form returned to the office').check();
  await shot(page, 'owner-worksheet-filled-desktop');

  const recorded = page.waitForResponse((r) => r.url().endsWith('/certificate-stock/worksheet'));
  await page.getByRole('button', { name: 'Record worksheet' }).click();
  const res = await recorded;
  expect(res.status(), await res.text()).toBe(200);
  const sent = res.request().postDataJSON();
  expect(Object.keys(sent).sort()).toEqual(['entries', 'instructorId']);
  expect(sent.entries).toHaveLength(4);
  await expect(page.getByRole('status')).toContainText('1 issued, 1 voided, 2 still with the instructor');
  await shot(page, 'owner-worksheet-recorded-desktop');

  // The certificate is in the log with the worksheet's serial.
  await go(page, '/certificates?section=log');
  await expect(page.getByText('CS7000003').first()).toBeVisible();
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

test('desktop / owner: mark a form lost or stolen; batches add up; DL 803', async ({ browser, request }) => {
  const { page, failures } = await open(browser, 'owner', 1280, '/certificates?section=stock');
  const card = batchCard(page, 'CS7000001');
  await card.getByRole('button', { name: 'Serials' }).click();
  await page.waitForLoadState('networkidle');
  await page.getByLabel('Select CS7000012').check();
  await page.getByRole('button', { name: 'Mark 1 lost or stolen' }).click();
  await page.getByLabel('Date lost or stolen').fill(schoolDay());
  await page.getByLabel('What happened (required)').fill('Box left in a lesson car, not found');
  await expect(page.getByRole('button', { name: 'Mark lost or stolen' })).toBeDisabled();
  await page.getByLabel(/I understand this is final/).check();
  const lost = page.waitForResponse((r) => r.url().endsWith('/certificate-stock/lost-stolen'));
  await page.getByRole('button', { name: 'Mark lost or stolen' }).click();
  expect((await lost).status()).toBe(200);
  await expect(page.getByText(/DMV/).first()).toBeVisible();
  await shot(page, 'owner-lost-stolen-desktop');
  await page.getByRole('button', { name: 'Done' }).click();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Adds up')).toHaveCount(2);
  await expect(page.getByText(/2 issued before BDP/)).toBeVisible();
  await expect(page.getByText("Doesn't add up")).toHaveCount(0);
  await shot(page, 'owner-stock-reconciled-desktop');

  await go(page, `/certificate-stock/batches/${await batchId(request, 'CS7000001')}/dl803`);
  await expect(page.getByRole('heading', { name: /DL 803 data/ })).toBeVisible();
  await expect(page.getByText('Marcus Lee')).toBeVisible();
  await shot(page, 'owner-dl803-desktop');
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

test('phone / owner: Stock, worksheet and DL 803 fit at 375px', async ({ browser, request }) => {
  const { page, failures } = await open(browser, 'owner', 375, '/');
  await pastOnboarding(page);
  await go(page, '/certificates?section=stock');
  await batchCard(page, 'CS7000001').getByRole('button', { name: 'Serials' }).click();
  await page.waitForLoadState('networkidle');
  await noSideScroll(page);
  await shot(page, 'owner-stock-phone');
  await go(page, '/certificates?section=worksheet');
  await page.getByLabel('Instructor').selectOption({ label: 'Marcus Webb' });
  await page.waitForLoadState('networkidle');
  await page.getByRole('group', { name: 'Form CS7000005' }).getByLabel('Issued').check();
  await noSideScroll(page);
  await shot(page, 'owner-worksheet-phone');
  await go(page, `/certificate-stock/batches/${await batchId(request, 'CS7000001')}/dl803`);
  await expect(page.getByRole('heading', { name: /DL 803 data/ })).toBeVisible();
  await shot(page, 'owner-dl803-phone');
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

for (const { size, width } of [{ size: 'phone', width: 375 }, { size: 'desktop', width: 1280 }]) {
  test(`${size} / admin: receive and hand out; never lost or stolen`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'admin', width, '/certificates?section=stock');
    await expect(page.getByRole('button', { name: 'Receive forms' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hand out' })).toBeVisible();
    await batchCard(page, 'CS7000001').getByRole('button', { name: 'Serials' }).click();
    await page.waitForLoadState('networkidle');
    await expect(page.getByLabel(/^Select CS/)).toHaveCount(0);
    await expect(page.getByRole('columnheader', { name: 'Student' })).toBeVisible();
    await noSideScroll(page);
    await shot(page, `admin-stock-${size}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });

  test(`${size} / staff: hand out and worksheet (Issued goes for approval); no Receive`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'staff', width, '/certificates?section=stock');
    await expect(page.getByRole('button', { name: 'Hand out' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Receive forms' })).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, `staff-stock-${size}`);
    await go(page, '/certificates?section=worksheet');
    await page.getByLabel('Instructor').selectOption({ label: 'Marcus Webb' });
    await page.waitForLoadState('networkidle');
    await expect(page.getByText(/sent to an owner or admin to approve. Voids are recorded straight away/)).toBeVisible();
    await noSideScroll(page);
    await shot(page, `staff-worksheet-${size}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });

  test(`${size} / viewer: Certificate stock, read-only, no student data`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'viewer', width, '/');
    if (size === 'desktop') await heldRow(page).getByRole('button', { name: /^Open/ }).click();
    else await go(page, '/certificate-stock'); // a phone's Home has the row in its To do list
    await page.waitForURL('**/certificate-stock');
    await page.waitForLoadState('networkidle');
    await expect(page.getByRole('heading', { name: 'Certificate stock' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Hand out' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Receive forms' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Return to office' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'DL 803' })).toHaveCount(0);
    await batchCard(page, 'CS7000001').getByRole('button', { name: 'Serials' }).click();
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('CS7000003', { exact: true }).first()).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Student' })).toHaveCount(0);
    await expect(page.getByText('Marcus Lee')).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, `viewer-stock-${size}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });

  test(`${size} / instructor: Certificates, with nothing to press`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'instructor', width, '/my/certificates');
    await expect(page.getByRole('heading', { name: 'Certificates', level: 1 })).toBeVisible();
    await expect(page.getByRole('main').getByRole('button').and(page.locator(':not([aria-label="Account menu"])'))).toHaveCount(0);
    await expect(page.getByText('CS7000005').first()).toBeVisible();
    await expect(page.getByText('CS7000003').first()).toBeVisible();
    await expect(page.getByText(/Date of birth|Permit/)).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, `instructor-my-certificates-${size}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });
}
