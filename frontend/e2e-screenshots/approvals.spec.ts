import { test, expect, type Browser, type Page, type APIRequestContext } from '@playwright/test';

/**
 * feat/approvals (docs/ARCHITECTURE.md §73), at phone (375) and desktop (1280):
 *   - staff: request a refund from the payment history menu (the request
 *     dialog, nothing changes); "My requests" shows it waiting; the sidebar
 *     count; Certificates offers "Prepare for review", never Record void.
 *   - owner: "Waiting for approval"; decline needs a reason; approve a void;
 *     a request whose payment changed since it was asked shows both versions
 *     and is approved only after "Approve as it is now"; Settings > Features
 *     has "Staff can issue certificates" (off).
 *   - admin: the Approvals page; the setting is read-only.
 *   - instructor and viewer: nothing new (no Approvals link, the page
 *     bounces them).
 * Every API call must succeed, except the one expected 409 RECORD_CHANGED.
 *
 * Runs against `npm run local-env` only (playwright.approvals.config.ts,
 * docs/TESTING.md §2.106). WRITES - restart local-env before running again.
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

async function open(browser: Browser, role: Role, width: number, path: string, allow: RegExp[] = []) {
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
  await page.goto(path);
  await page.waitForLoadState('networkidle');
  return { page, failures };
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
  page.screenshot({ path: `${SHOTS}/approvals-${name}.png`, fullPage: true, animations: 'disabled' });

/** The real POST /approvals body (every key, nulls kept), as approvalsApi sends it. */
const requestBody = (requestType: string, subjectId: string, fields: Record<string, unknown> = {}) => ({
  requestType,
  subjectId,
  amount: null,
  reasonCode: null,
  note: null,
  details: {},
  ...fields,
});

type PaymentRow = { id: string; studentId: string; status: string; amount: string | number; netPaid?: string | number };
async function confirmedPayments(request: APIRequestContext): Promise<PaymentRow[]> {
  const body = await (await request.get(`${API}/payments?page=1&limit=200`, { headers: headers('owner') })).json();
  return (body.data as PaymentRow[]).filter((p) => p.status === 'confirmed' && Number(p.amount) >= 5);
}

let uiRequestedPaymentId = '';

// ---------------------------------------------------------------------------
test('desktop / staff: request a refund from the payment history menu; it waits under My requests', async ({ browser }) => {
  const { page, failures } = await open(browser, 'staff', 1280, '/payments');
  await page.getByRole('button', { name: /View payment history for/ }).first().click();
  await page.getByRole('button', { name: 'Payment actions' }).first().click();
  await expect(page.getByRole('menuitem', { name: 'Request refund' }).or(page.getByRole('button', { name: 'Request refund' }))).toBeVisible();
  await expect(page.getByText('Refund', { exact: true })).toHaveCount(0);
  await page.getByRole('menuitem', { name: 'Request refund' }).or(page.getByRole('button', { name: 'Request refund' })).first().click();
  await expect(page.getByRole('heading', { name: 'Request a refund' })).toBeVisible();
  await expect(page.getByText(/approves this before anything changes/)).toBeVisible();
  await shot(page, 'staff-request-refund-dialog-desktop');
  const call = page.waitForResponse((r) => r.url().endsWith('/api/v1/approvals') && r.request().method() === 'POST');
  await page.getByRole('button', { name: /^Ask to refund/ }).click();
  const res = await call;
  expect(res.status()).toBe(201);
  const sent = res.request().postDataJSON();
  expect(Object.keys(sent).sort()).toEqual(['amount', 'details', 'note', 'reasonCode', 'requestType', 'subjectId']);
  expect(sent.requestType).toBe('payment_refund');
  uiRequestedPaymentId = sent.subjectId;
  await page.keyboard.press('Escape');

  await go(page, '/approvals');
  await expect(page.getByRole('heading', { name: 'Approvals' })).toBeVisible();
  await expect(page.getByText('Waiting', { exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Approvals/ })).toContainText('1');
  await shot(page, 'staff-my-requests-desktop');

  await go(page, '/certificates');
  await expect(page.getByRole('button', { name: /Record void/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Record certificate/ })).toHaveCount(0);
  await shot(page, 'staff-certificates-desktop');
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

test('phone / staff: My requests and Certificates fit at 375px', async ({ browser }) => {
  const { page, failures } = await open(browser, 'staff', 375, '/approvals');
  await expect(page.getByRole('heading', { name: 'Approvals' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Refund/ }).or(page.getByText(/^Refund - \$/)).first()).toBeVisible();
  await noSideScroll(page);
  await shot(page, 'staff-my-requests-phone');
  await go(page, '/certificates');
  await expect(page.getByRole('button', { name: /Record void/ })).toHaveCount(0);
  const prepare = page.getByRole('button', { name: 'Prepare for review' }).first();
  if (await prepare.count()) {
    await prepare.click();
    await expect(page.getByRole('button', { name: 'Send for review' })).toBeVisible();
  }
  await noSideScroll(page);
  await shot(page, 'staff-certificates-phone');
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

test('desktop / owner: decline needs a reason; approve a void; a changed record needs re-confirming', async ({ browser, request }) => {
  // Two more staff requests, sent with the real frontend payloads.
  const others = (await confirmedPayments(request)).filter((p) => p.id !== uiRequestedPaymentId);
  expect(others.length, 'the fake data has payments to work with').toBeGreaterThanOrEqual(2);
  const [toVoid, toChange] = others;
  const voidReq = await request.post(`${API}/approvals`, {
    headers: headers('staff'),
    data: requestBody('payment_void', toVoid.id, { reasonCode: 'entered_in_error', note: 'Click-through void' }),
  });
  expect(voidReq.status(), await voidReq.text()).toBe(201);
  const changeReq = await request.post(`${API}/approvals`, {
    headers: headers('staff'),
    data: requestBody('payment_refund', toChange.id, { amount: 2, reasonCode: 'duplicate_payment', details: { refundMethod: 'cash' } }),
  });
  expect(changeReq.status(), await changeReq.text()).toBe(201);
  // The owner refunds $1 of that payment directly, so it changes after the request.
  // (RefundDialog's own payload, paymentsApi.createAdjustment.)
  const direct = await request.post(`${API}/payments/${toChange.id}/adjustments`, {
    headers: headers('owner'),
    data: { adjustmentType: 'refund', amount: 1, reasonCode: 'duplicate_payment', refundMethod: 'cash' },
  });
  expect(direct.ok(), await direct.text()).toBeTruthy();

  const { page, failures } = await open(browser, 'owner', 1280, '/approvals', [/^409 POST .*\/approvals\/[^/]+\/approve$/]);
  await expect(page.getByRole('tab', { name: 'Waiting for approval' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('link', { name: /Approvals/ })).toContainText('3');
  await shot(page, 'owner-waiting-desktop');

  const cards = page.getByRole('article');
  // 1. The UI refund request: decline, a reason is required.
  const uiCard = cards.filter({ hasText: 'Refund' }).filter({ hasNotText: '$2.00' }).first();
  await uiCard.getByRole('button', { name: 'Decline' }).click();
  await expect(uiCard.getByRole('button', { name: 'Decline request' })).toBeDisabled();
  await uiCard.getByLabel(/Why are you declining/).fill('Family asked to keep it as credit');
  const declined = page.waitForResponse((r) => /\/approvals\/[^/]+\/decline$/.test(r.url()));
  await uiCard.getByRole('button', { name: 'Decline request' }).click();
  expect((await declined).status()).toBe(200);
  await page.waitForLoadState('networkidle');

  // 2. The void: approve.
  const voidCard = cards.filter({ hasText: 'Void payment' }).first();
  const approved = page.waitForResponse((r) => /\/approvals\/[^/]+\/approve$/.test(r.url()));
  await voidCard.getByRole('button', { name: 'Approve' }).click();
  expect((await approved).status()).toBe(200);
  await page.waitForLoadState('networkidle');

  // 3. The refund whose payment changed: refused, both versions, then re-confirmed.
  const changedCard = cards.filter({ hasText: '$2.00' }).first();
  const refused = page.waitForResponse((r) => /\/approvals\/[^/]+\/approve$/.test(r.url()));
  await changedCard.getByRole('button', { name: 'Approve' }).click();
  expect((await refused).status()).toBe(409);
  await expect(changedCard.getByText(/changed after the request was made/)).toBeVisible();
  await expect(changedCard.getByRole('table')).toBeVisible();
  await shot(page, 'owner-record-changed-desktop');
  const reconfirmed = page.waitForResponse((r) => /\/approvals\/[^/]+\/approve$/.test(r.url()));
  await changedCard.getByRole('button', { name: 'Approve as it is now' }).click();
  const ok = await reconfirmed;
  expect(ok.status()).toBe(200);
  expect(ok.request().postDataJSON().confirmSnapshotHash).toMatch(/^[0-9a-f]{64}$/);
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Nothing waiting')).toBeVisible();

  await page.getByRole('tab', { name: 'Decided' }).click();
  await page.waitForLoadState('networkidle');
  await expect(page.getByText('Declined', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/record had changed; confirmed again/)).toBeVisible();
  await shot(page, 'owner-decided-desktop');

  // The voided payment stays in its history, out of the totals.
  // (The student's payment history - what PaymentHistoryModal reads.)
  const history = (await (await request.get(`${API}/payments/student/${toVoid.studentId}`, { headers: headers('owner') })).json())
    .data as PaymentRow[];
  const voided = history.find((p) => p.id === toVoid.id);
  expect(voided, 'kept in history').toBeTruthy();
  expect(Number(voided!.netPaid), 'out of the totals').toBe(0);

  await go(page, '/settings');
  await page.getByRole('button', { name: 'Features', exact: true }).click();
  const toggle = page.getByLabel('Staff can issue certificates');
  await expect(toggle).not.toBeChecked();
  await expect(toggle).toBeEnabled();
  await shot(page, 'owner-settings-features-desktop');
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

test('phone / owner: the Approvals page and the setting fit at 375px', async ({ browser }) => {
  const { page, failures } = await open(browser, 'owner', 375, '/approvals');
  await expect(page.getByRole('heading', { name: 'Approvals' })).toBeVisible();
  await page.getByRole('tab', { name: 'Decided' }).click();
  await page.waitForLoadState('networkidle');
  await noSideScroll(page);
  await shot(page, 'owner-decided-phone');
  await go(page, '/settings');
  await page.getByRole('button', { name: 'Features', exact: true }).click();
  await expect(page.getByLabel('Staff can issue certificates')).toBeVisible();
  await noSideScroll(page);
  await shot(page, 'owner-settings-features-phone');
  expect(failures, 'failed API calls').toEqual([]);
  await page.context().close();
});

for (const { size, width } of [{ size: 'phone', width: 375 }, { size: 'desktop', width: 1280 }]) {
  test(`${size} / admin: Approvals page; the setting is read-only`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'admin', width, '/approvals');
    await expect(page.getByRole('tab', { name: 'Waiting for approval' })).toBeVisible();
    await noSideScroll(page);
    await shot(page, `admin-approvals-${size}`);
    await go(page, '/settings');
    await page.getByRole('button', { name: 'Features', exact: true }).click();
    await expect(page.getByLabel('Staff can issue certificates')).toBeDisabled();
    await shot(page, `admin-settings-features-${size}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });

  test(`${size} / viewer: nothing new - no Approvals link, the page bounces`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'viewer', width, '/');
    await expect(page.getByRole('link', { name: /Approvals/ })).toHaveCount(0);
    await go(page, '/approvals');
    await expect(page.getByRole('heading', { name: 'Approvals' })).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, `viewer-approvals-bounced-${size}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });

  test(`${size} / instructor: nothing new - no Approvals link, the page bounces`, async ({ browser }) => {
    const { page, failures } = await open(browser, 'instructor', width, '/my/today');
    await expect(page.getByRole('link', { name: /Approvals/ })).toHaveCount(0);
    await go(page, '/approvals');
    await expect(page.getByRole('heading', { name: 'Approvals' })).toHaveCount(0);
    await noSideScroll(page);
    await shot(page, `instructor-approvals-bounced-${size}`);
    expect(failures, 'failed API calls').toEqual([]);
    await page.context().close();
  });
}
