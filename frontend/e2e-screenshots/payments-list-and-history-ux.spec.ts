import { test, type Page, type APIRequestContext } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Screenshots the payments-list-and-history-ux redesign: the Payments
 * page student table (renamed labels, Last payment column, click-to-sort,
 * filter chips, phone-width cards, phone bottom sheet) and the Payment
 * History window (running balance column, Recorded by, Copy reminder/
 * Copy phone/Text link).
 *
 * Not a general E2E suite: no visual-regression assertions, just a
 * visible sanity check per screenshot - same pattern as
 * payment-dates-and-cards.spec.ts. Requires both dev servers already
 * running (backend :4000, frontend :5173 - see docs/TESTING.md §1).
 *
 * Creates its own self-contained fixture in beforeAll (direct API calls,
 * same tokenFromStorageState() pattern as payment-dates-and-cards.spec.ts
 * and payment-before-booking.spec.ts - reuses the already-authenticated
 * admin session instead of logging in again, so this never touches the
 * backend's authLimiter): a fresh student with a balance (for the "Owes
 * money" filter chip and the table's Balance/Last payment columns) and a
 * second payment + a refund against it (so the history window's running
 * balance column has more than one event to show). Leaves the
 * student/payments/adjustment behind in the dev DB afterward, by design,
 * matching this repo's other one-shot fixture-creating specs.
 */

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.evaluate((t) => localStorage.setItem('theme', t), theme);
  await page.reload();
}

function tokenFromStorageState(): string {
  const state = JSON.parse(readFileSync('e2e-screenshots/.auth/admin.json', 'utf-8'));
  const origin = state.origins?.find((o: { origin: string }) => o.origin.includes('localhost'));
  const tokenEntry = origin?.localStorage?.find((e: { name: string }) => e.name === 'auth_token');
  if (!tokenEntry) throw new Error('Could not find auth_token in e2e-screenshots/.auth/admin.json - run the "setup" project first.');
  return tokenEntry.value;
}

async function api<T = { data: { id: string } }>(
  request: APIRequestContext,
  token: string,
  path: string,
  opts: { method?: 'GET' | 'POST' | 'PUT'; data?: unknown } = {}
): Promise<{ status: number; json: T }> {
  const resp = await request.fetch(`http://localhost:4000/api/v1${path}`, {
    method: opts.method ?? 'GET',
    headers: { Authorization: `Bearer ${token}` },
    data: opts.data,
  });
  return { status: resp.status(), json: await resp.json() };
}

let studentName: string;
let studentId: string;

test.beforeAll(async ({ request }) => {
  const token = tokenFromStorageState();
  const uniqueSuffix = Date.now();
  studentName = `PaymentsUX Demo${uniqueSuffix}`;

  const studentResp = await api(request, token, '/students', {
    method: 'POST',
    data: {
      fullName: studentName,
      email: `paymentsux-demo+${uniqueSuffix}@example.com`,
      phone: '(555) 010-0199',
      dateOfBirth: '1995-01-01',
      address: '1 Demo St',
      city: 'Demo City',
      state: 'CA',
      zipCode: '90001',
    },
  });
  if (studentResp.status !== 201) {
    throw new Error(`Failed to create demo student: ${studentResp.status} ${JSON.stringify(studentResp.json)}`);
  }
  studentId = studentResp.json.data.id;

  const payment1Resp = await api(request, token, '/payments', {
    method: 'POST',
    data: { studentId, amount: 200, paymentMethod: 'cash' },
  });
  if (payment1Resp.status !== 201) {
    throw new Error(`Failed to create demo payment: ${payment1Resp.status} ${JSON.stringify(payment1Resp.json)}`);
  }
  const payment1Id = payment1Resp.json.data.id;

  const payment2Resp = await api(request, token, '/payments', {
    method: 'POST',
    data: { studentId, amount: 100, paymentMethod: 'check', referenceNumber: 'CK-1042' },
  });
  if (payment2Resp.status !== 201) {
    throw new Error(`Failed to create second demo payment: ${payment2Resp.status} ${JSON.stringify(payment2Resp.json)}`);
  }

  // A refund against the first payment, so the history window's running
  // balance column has more than one distinct value to show.
  const refundResp = await api(request, token, `/payments/${payment1Id}/adjustments`, {
    method: 'POST',
    data: { adjustmentType: 'refund', amount: 40, reasonCode: 'overpaid' },
  });
  if (refundResp.status !== 201) {
    throw new Error(`Failed to record demo refund: ${refundResp.status} ${JSON.stringify(refundResp.json)}`);
  }
});

async function openPaymentsPage(page: Page, theme: 'light' | 'dark') {
  await page.goto('/payments');
  await setTheme(page, theme);
  await page.waitForTimeout(500);
  // The page renders BOTH the desktop table row and the phone-width card
  // for the same student at once (CSS hides whichever doesn't match the
  // viewport) - `.first()` on DOM order can resolve to the hidden one at
  // phone width, so wait for whichever copy is actually VISIBLE instead.
  await page.getByText(studentName).locator('visible=true').first().waitFor({ state: 'visible', timeout: 10000 });
}

// Filters the table down to just this spec's own demo student, via the
// search box - the dev DB accumulates many $0-balance students from past
// screenshot/test runs, which would otherwise push the demo row far down
// the default balance-sorted table and out of a single-viewport
// screenshot.
async function searchForDemoStudent(page: Page) {
  await page.getByPlaceholder(/search by name, email, or phone/i).fill(studentName);
  await page.waitForTimeout(300);
}

for (const theme of ['light', 'dark'] as const) {
  test(`Payments table - desktop, renamed labels and Last payment column (${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
    const page = await context.newPage();
    await openPaymentsPage(page, theme);
    await searchForDemoStudent(page);

    const table = page.getByRole('table');
    await table.scrollIntoViewIfNeeded();

    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/payments-list-table-desktop-${theme}.png`,
      fullPage: false,
    });

    await context.close();
  });
}

test('Payments table - "Owes money" filter chip applied', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const page = await context.newPage();
  await openPaymentsPage(page, 'light');

  await page.getByRole('button', { name: 'Owes money' }).click();
  await page.waitForTimeout(300);

  const table = page.getByRole('table');
  await table.scrollIntoViewIfNeeded();

  await page.screenshot({
    path: `e2e-screenshots/__screenshots__/payments-list-filtered-owes-money.png`,
    fullPage: false,
  });

  await context.close();
});

test('Payment History window - running balance and Recorded by columns', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
  const page = await context.newPage();
  await openPaymentsPage(page, 'light');

  const row = page.getByText(studentName).first().locator('xpath=ancestor::tr');
  await row.click();
  await page.getByText('Payment History').waitFor({ state: 'visible', timeout: 10000 });
  await page.getByText('Recorded by').waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(500);

  await page.screenshot({
    path: `e2e-screenshots/__screenshots__/payments-history-running-balance.png`,
    fullPage: false,
  });

  await context.close();
});

test('Payments table - phone-width stacked cards', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await openPaymentsPage(page, 'light');
  await searchForDemoStudent(page);
  const demoCard = page.getByText(studentName).locator('visible=true').first();
  await demoCard.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);

  await page.screenshot({
    path: `e2e-screenshots/__screenshots__/payments-list-phone-cards.png`,
    fullPage: false,
  });

  await context.close();
});

test('Payments table - phone-width row-actions bottom sheet', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await openPaymentsPage(page, 'light');

  await page.getByRole('button', { name: `Actions for ${studentName}` }).click();
  await page.getByText('Add payment').waitFor({ state: 'visible', timeout: 10000 });

  await page.screenshot({
    path: `e2e-screenshots/__screenshots__/payments-list-phone-bottom-sheet.png`,
    fullPage: false,
  });

  await context.close();
});
