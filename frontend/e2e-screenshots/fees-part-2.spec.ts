import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';

/**
 * The right fee is marked paid, and a fee paid to the school is no lesson money
 * (docs/ARCHITECTURE.md §67 and §72, TESTING.md §2.180), in a real browser, on a phone and
 * on a laptop, light and dark, each compared with the database.
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000. It
 * loads fees-part-2-fill.sql itself with psql, before every test: PGPASSWORD must be set.
 *   npx playwright test -c playwright.fees-part-2.config.ts --trace off
 * E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://localhost:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
const psql = (...args: string[]) => execFileSync('psql', ['-h', process.env.PGHOST ?? 'localhost', '-U', process.env.PGUSER ?? 'postgres', '-d', 'bdp_local_test', '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' }).trim();

type Who = 'owner' | 'staff' | 'viewer' | 'maria' | 'tom';
const sessions = {} as Record<Who, { token: string; tenantId: string }>;
let school: string;
const fill = () => psql('-v', `tenant=${school}`, '-f', path.join('e2e-screenshots', 'fees-part-2-fill.sql'));

test.beforeAll(async ({ request }) => {
  const { logins } = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json'), 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const signIn = async (email: string, password: string) => (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  for (const role of ['owner', 'staff', 'viewer'] as const) {
    const { email, password } = logins.find((l) => l.role === role)!;
    sessions[role] = await signIn(email, password);
  }
  school = sessions.owner.tenantId;
  fill();
  const { password } = logins.find((l) => l.role === 'instructor')!;
  for (const name of ['maria', 'tom'] as const) sessions[name] = await signIn(`${name}.fees2@example.com`, password);
});
test.beforeEach(() => void fill());

const idOf = (name: string) => psql('-c', `select id from students where tenant_id='${school}' and full_name='${name}' and email like '%.fees2@example.com'`);
/** Every fee of a student, the oldest lesson first: "instructor outstanding", "instructor paid_to_instructor zelle". */
const fees = (name: string) =>
  psql('-c', `select concat_ws(' ', f.payee, f.status, f.instructor_paid_method, f.instructor_paid_on::text) from fee_flags f join lessons l on l.id=f.lesson_id where f.student_id='${idOf(name)}' order by l.date`).split('\n');
/** The payments that were for a fee: "50.00 check 2026-12-20". */
const feePayments = (name: string) =>
  psql('-c', `select p.amount || ' ' || p.payment_method || ' ' || p.date::date from payments p join fee_flags f on f.paid_payment_id=p.id where f.student_id='${idOf(name)}'`).split('\n').filter(Boolean);
const today = () => psql('-c', `select (now() at time zone timezone)::date from tenant_settings where tenant_id='${school}'`);

type Look = { width?: number; dark?: boolean; text?: number; longName?: string };
async function open(browser: Browser, who: Who, url: string, { width = 390, dark = false, text = 100, longName }: Look = {}) {
  const page = await browser.newPage({ viewport: { width, height: width < 1024 ? 844 : 768 }, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await page.addInitScript(([token, tenantId, size]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${size}%`; });
  }, [sessions[who].token, sessions[who].tenantId, String(text)]);
  if (longName) await page.route(/fee-flags/, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replaceAll('Maria Lopez', longName) });
  });
  await page.goto(url);
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.waitForLoadState('networkidle');
  return page;
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const windowOf = (page: Page) => page.getByRole('dialog', { name: 'Mark fees paid' });
const markPaid = (page: Page) => windowOf(page).getByRole('button', { name: 'Mark paid' });
async function markFees(browser: Browser, who: Who, name: string, look: Look = {}) {
  const page = await open(browser, who, `/students/${idOf(name)}`, look);
  await page.getByRole('button', { name: /^See fees?$/ }).first().click();
  await expect(windowOf(page)).toBeVisible();
  await expect(windowOf(page).getByText('Loading fees...')).toHaveCount(0);
  return page;
}
const choose = (page: Page, words: string, at = 0) => windowOf(page).locator('label').filter({ hasText: words }).nth(at).click();
const saved = async (page: Page) => {
  const answer = page.waitForResponse(/mark-paid$/);
  await markPaid(page).click();
  return answer;
};

for (const width of [390, 1366]) for (const dark of [false, true]) {
  const as = `${width}px, ${dark ? 'dark' : 'light'}`;
  const at = `${width}-${dark ? 'dark' : 'light'}`;

  test(`two instructors, ${as}: only Maria was paid; Tom's fee stays, also for the next instructor`, async ({ browser }) => {
    const page = await markFees(browser, 'owner', 'Ava Mitchell', { width, dark });
    await expect(windowOf(page).getByRole('checkbox', { checked: true })).toHaveCount(0);
    await expect(windowOf(page).getByText('Choose which fee was paid.')).toBeVisible();
    await expect(markPaid(page)).toBeDisabled();
    await shot(page, `two-none-${at}`);
    await choose(page, 'Owed to Maria Lopez');
    await expect(windowOf(page).getByText('Choose how it was paid.')).toBeVisible();
    await expect(windowOf(page).getByText('How was Tom Webb paid?')).toHaveCount(0);
    await choose(page, 'Cash');
    await expect(windowOf(page).getByText('How was Maria Lopez paid?')).toBeVisible();
    await expect(markPaid(page)).toBeEnabled();
    expect(await fits(page)).toBe(true);
    await shot(page, `two-maria-${at}`);
    await saved(page);
    await expect(windowOf(page)).toHaveCount(0);
    expect(fees('Ava Mitchell')).toEqual([`instructor paid_to_instructor cash ${today()}`, 'instructor outstanding']);
    await expect(page.getByText('$50 late-cancellation fee, owed to Tom Webb')).toBeVisible();
    await shot(page, `two-after-${at}`);
    await page.getByRole('button', { name: /^See fee/ }).first().click();
    await expect(windowOf(page).getByText('Owed to Tom Webb')).toBeVisible();
    await expect(windowOf(page).getByRole('checkbox')).toHaveCount(0);
  });

  test(`a fee to the school, ${as}: asks how, and the credit stays $270`, async ({ browser }) => {
    const page = await markFees(browser, 'staff', 'Ben Ito', { width, dark });
    await expect(page.getByText('$270 credit').first()).toBeAttached();
    await expect(windowOf(page).getByText('Owed to the school. Saved as a payment.')).toBeVisible();
    expect(await windowOf(page).getByRole('radio').evaluateAll((all) => all.map((r) => r.closest('label')!.textContent))).toEqual(['Cash', 'Check', 'Card', 'Zelle', 'Venmo', 'PayPal']);
    await expect(windowOf(page).getByText('Choose how it was paid.')).toBeVisible();
    await expect(markPaid(page)).toBeDisabled();
    await shot(page, `school-none-${at}`);
    await choose(page, 'Check');
    await shot(page, `school-check-${at}`);
    await saved(page);
    await expect(windowOf(page)).toHaveCount(0);
    expect(feePayments('Ben Ito')).toEqual([`50.00 check ${today()}`]);
    await page.waitForLoadState('networkidle');
    await expect(page.getByText('$270 credit').first()).toBeVisible();
    await expect(page.getByText(/\$320/)).toHaveCount(0);
    await shot(page, `school-after-${at}`);

    await page.goto('/payments');
    await page.getByPlaceholder(/^Search by name/i).fill('Ben Ito');
    await page.getByRole('button', { name: 'View payment history for Ben Ito' }).filter({ visible: true }).first().click();
    await expect(page.getByRole('dialog').getByText('No-show fee').filter({ visible: true }).first()).toBeVisible();
    await shot(page, `history-${at}`);
    const payment = psql('-c', `select paid_payment_id from fee_flags where student_id='${idOf('Ben Ito')}'`);
    await page.goto(`/payments/${payment}/receipt`);
    await expect(page.getByText('No-show fee')).toBeVisible();
    await expect(page.getByText(/Total paid on this enrollment/)).toHaveCount(0);
    await shot(page, `receipt-${at}`);
  });

  test(`one to the school and one to Tom, ${as}: "Record payment" in the record is for that one`, async ({ browser }) => {
    const page = await open(browser, 'owner', `/students/${idOf('Cora Dean')}`, { width, dark });
    await page.getByRole('button', { name: 'More actions for Cora Dean' }).click();
    await page.getByRole('button', { name: 'Full record' }).click();
    const record = page.getByRole('dialog', { name: /^Full record/ });
    await record.getByRole('button', { name: 'Progress' }).click();
    await record.getByRole('button', { name: 'Record payment' }).click();
    await expect(windowOf(page).getByText('Which fee was paid?')).toHaveCount(0);
    await choose(page, 'Venmo');
    await shot(page, `record-one-${at}`);
    await saved(page);
    await expect(windowOf(page)).toHaveCount(0);
    expect(fees('Cora Dean')).toEqual(['instructor outstanding', 'school paid']);
    expect(feePayments('Cora Dean')).toEqual([`50.00 venmo ${today()}`]);
  });

  test(`both at once, ${as}: one for the school and one for Tom, in one press`, async ({ browser }) => {
    const page = await markFees(browser, 'owner', 'Cora Dean', { width, dark });
    await choose(page, 'Owed to Tom Webb');
    await choose(page, 'Owed to the school');
    await expect(windowOf(page).getByText('How was Tom Webb paid?')).toBeVisible();
    await expect(windowOf(page).getByText('How was the school paid?')).toBeVisible();
    await choose(page, 'Other');
    await choose(page, 'PayPal');
    await expect(markPaid(page)).toBeEnabled();
    await page.waitForTimeout(300); // the colors of what was pressed
    await shot(page, `both-${at}`);
    await saved(page);
    await expect(windowOf(page)).toHaveCount(0);
    expect(fees('Cora Dean')).toEqual([`instructor paid_to_instructor other ${today()}`, 'school paid']);
    expect(feePayments('Cora Dean')).toEqual([`50.00 paypal ${today()}`]);
  });

  test(`somebody else waived it meanwhile, ${as}: nothing is saved, and it says so`, async ({ browser, request }) => {
    const page = await markFees(browser, 'owner', 'Ava Mitchell', { width, dark });
    await choose(page, 'Owed to Maria Lopez');
    await choose(page, 'Owed to Tom Webb');
    await choose(page, 'Cash', 0);
    await choose(page, 'Cash', 1);
    const tom = psql('-c', `select f.id from fee_flags f join lessons l on l.id=f.lesson_id where f.student_id='${idOf('Ava Mitchell')}' order by l.date desc limit 1`);
    expect((await request.post(`${API}/fee-flags/${tom}/waive`, { headers: { Authorization: `Bearer ${sessions.owner.token}` }, data: { reason: 'Goodwill' } })).status()).toBe(200);
    expect((await saved(page)).status()).toBe(409);
    await expect(windowOf(page).getByRole('alert')).toContainText("Nothing was saved. Look at the fees again.");
    await expect(windowOf(page).getByText('Owed to Tom Webb')).toHaveCount(0);
    expect(fees('Ava Mitchell')).toEqual(['instructor outstanding', 'instructor waived']);
    await shot(page, `meanwhile-${at}`);
  });
}

test('a school fee paid before this change: what is owed is right, with nothing changed in the database', async ({ browser }) => {
  const page = await open(browser, 'owner', `/students/${idOf('Eli Rana')}`);
  await expect(page.getByText(/\$90/).first()).toBeVisible();
  await expect(page.getByText(/\$40(?!\d)/)).toHaveCount(0);
  await shot(page, 'paid-before-390-light');
});

const LONG = 'Maximiliana-Alexandrina Featherstonehaugh-Cholmondeley';
for (const [width, text] of [[320, 100], [320, 200], [390, 200], [1366, 200]] as const)
  test(`a long name at ${width}px with ${text}% text: all of it, inside the window`, async ({ browser }) => {
    const page = await markFees(browser, 'owner', 'Ava Mitchell', { width, text, longName: LONG });
    await choose(page, `Owed to ${LONG}`);
    await choose(page, 'Owed to Tom Webb');
    await expect(windowOf(page).getByText(`How was ${LONG} paid?`)).toBeVisible();
    const out = await windowOf(page).locator('label, legend, input, button, span, p').evaluateAll((all) =>
      all.filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && (r.right > window.innerWidth + 0.5 || r.left < -0.5 || (el.tagName !== 'INPUT' && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')); }).map((el) => `${el.tagName} ${el.textContent}`));
    expect(out).toEqual([]);
    expect(await fits(page)).toBe(true);
    for (const target of await windowOf(page).locator('label:has(input), footer button').all()) expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await shot(page, `long-${width}-${text}`);
  });

test('the server: an instructor gets the kind, never the reason; and who may mark paid', async ({ request }) => {
  const headers = (who: Who) => ({ Authorization: `Bearer ${sessions[who].token}` });
  const tom = psql('-c', `select id from instructors where email='tom.fees2@example.com'`);
  const answer = await (await request.get(`${API}/instructors/${tom}/fee-flags`, { headers: headers('tom') })).text();
  expect(answer).toContain('late_cancellation');
  expect(answer).not.toMatch(/dropped|moved away/);
  const url = `${API}/students/${idOf('Ava Mitchell')}/fee-flags/mark-paid`;
  const [first] = psql('-c', `select f.id from fee_flags f join lessons l on l.id=f.lesson_id where f.student_id='${idOf('Ava Mitchell')}' order by l.date`).split('\n');
  const body = { fees: [{ id: first, method: 'cash', paidOn: today() }] };
  for (const who of ['viewer', 'maria'] as const) expect((await request.post(url, { headers: headers(who), data: body })).status()).toBe(403);
  // A page that was open before the update.
  const old = await request.post(url, { headers: headers('staff'), data: { method: 'cash', paidOn: today() } });
  expect([old.status(), (await old.json()).error ?? '']).toEqual([409, expect.stringContaining('Reload the page and try again.')]);
  expect((await request.post(url, { headers: headers('staff'), data: body })).status()).toBe(200);
  expect(fees('Ava Mitchell')).toEqual([`instructor paid_to_instructor cash ${today()}`, 'instructor outstanding']);
});
