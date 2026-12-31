import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { pressTime } from './whoTeaches';

/**
 * A confirmed payment is locked, and every payment is in the logbook
 * (docs/ARCHITECTURE.md §73 and §107, TESTING.md §2.177), in a real browser: as
 * owner, admin and staff, on a phone and a computer, everything saved for real.
 * Staff ask for a refund, void, correction and credit refund, and the owner
 * approves on the Approvals page.
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000,
 * after payments-locked-fill.sql:
 *   psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/payments-locked-fill.sql
 *   npx playwright test payments-locked --trace off
 * WRITES: start the local copy again for a second run.
 * E2E_SHOTS=<folder> also saves pictures. The rows and lines it leaves are the
 * same on the code before and after (but for the lines that are new).
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
type Role = 'owner' | 'admin' | 'staff';
const sessions = {} as Record<Role, { token: string; tenantId: string }>;
let ids: Record<string, string>;

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  for (const role of ['owner', 'admin', 'staff'] as const) {
    const { email, password } = logins.find((l) => l.role === role)!;
    sessions[role] = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  }
  const headers = { Authorization: `Bearer ${sessions.owner.token}` };
  const rows = (await (await request.get(`${API}/students?limit=100`, { headers })).json()).data as { id: string; fullName: string }[];
  ids = Object.fromEntries(rows.map((r) => [r.fullName, r.id]));
  expect(ids).toHaveProperty(['Lock Owner390']);
});

const failures: string[] = [];
test.afterEach(() => { expect(failures.splice(0), 'requests that failed').toEqual([]); });

async function open(browser: Browser, url: string, role: Role, width: number) {
  const phone = width < 1024;
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 768 }, hasTouch: phone, isMobile: phone, deviceScaleFactor: SHOTS ? 2 : 1, reducedMotion: 'reduce' });
  await page.addInitScript(([token, tenantId]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
  }, [sessions[role].token, sessions[role].tenantId]);
  page.on('response', (r) => { if (r.url().includes('/api/v1/') && r.status() >= 400) failures.push(`${r.status()} ${r.request().method()} ${r.url()}`); });
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  return page;
}
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
/** The button of the window that is open, not one of the same name behind it. */
const inWindow = (page: Page, name: string | RegExp) => button(page, name).filter({ visible: true }).last();
const shot = async (page: Page, name: string) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), 'no sideways scrolling').toBeLessThanOrEqual(0);
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};
/** Presses it, and waits for what it saves. */
async function save(page: Page, name: string | RegExp, url: RegExp, twice = false) {
  const [response] = await Promise.all([page.waitForResponse((r) => url.test(r.url()) && r.request().method() === 'POST'), twice ? inWindow(page, name).dblclick() : inWindow(page, name).click()]);
  expect(response.ok(), url.source).toBe(true);
  await page.waitForLoadState('networkidle');
}

async function history(browser: Browser, name: string, role: Role, width: number) {
  const page = await open(browser, '/payments', role, width);
  await page.getByPlaceholder(/^Search by name/i).fill(name);
  await page.getByRole('button', { name: `View payment history for ${name}` }).filter({ visible: true }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.waitForLoadState('networkidle');
  return page;
}
/** Opens "..." of the payment with this amount and chooses something there. */
async function choose(page: Page, amount: string, item: string) {
  const all = page.getByRole('button', { name: 'Payment actions' }).filter({ visible: true });
  const at = await all.evaluateAll((els, amount) => els.findIndex((el) => {
    let box: Element | null = el;
    while (box && !box.textContent!.includes('$')) box = box.parentElement;
    return box!.textContent!.includes(amount);
  }), amount);
  expect(at, amount).toBeGreaterThanOrEqual(0);
  await all.nth(at).click();
  await page.waitForTimeout(420); // a second press on the same spot is swallowed for a moment
  await page.getByRole('menuitem', { name: item, exact: true }).or(button(page, item)).filter({ visible: true }).last().click();
}

for (const [i, role] of (['owner', 'admin', 'staff'] as const).entries())
  for (const [j, width] of [390, 1366].entries())
    test.describe(`${role}, ${width}px`, () => {
      const who = `${role[0].toUpperCase()}${role.slice(1)}${width}`;
      const student = `Lock ${who}`;
      const asks = role === 'staff';

      test('a payment, a fee paid, and one while booking', async ({ browser }) => {
        const page = await open(browser, '/payments', role, width);
        await page.getByPlaceholder(/^Search by name/i).fill(student);
        await page.getByRole('button', { name: `View payment history for ${student}` }).filter({ visible: true }).first().click();
        await button(page, 'Record payment').or(button(page, 'Record Payment')).filter({ visible: true }).last().click();
        await page.locator('[name=amount]').fill('25');
        await button(page, 'Check').click();
        await page.locator('[name=notes]').fill('Marked note');
        await shot(page, `${who}-1-record`);
        await page.waitForTimeout(420); // this button is where the one was that opened the window: as in choose()
        await save(page, 'Record Payment', /\/payments$/, true);
        await expect(page.getByText('Payment recorded').first()).toBeVisible();
        await shot(page, `${who}-2-recorded`);

        await page.goto(`/students/${ids[student]}`);
        await page.locator('main').getByRole('button', { name: `More actions for ${student}` }).last().click();
        await page.getByRole('dialog', { name: /^More actions/ }).getByRole('button', { name: 'Mark paid' }).click();
        await expect(page.getByRole('dialog', { name: /Mark fees paid/ })).toBeVisible();
        await page.getByRole('dialog', { name: /Mark fees paid/ }).locator('label').filter({ hasText: 'Cash' }).click();
        await shot(page, `${who}-3-fee`);
        await save(page, 'Mark paid', /\/fee-flags\/mark-paid$/);

        await page.getByRole('button', { name: /^Book a lesson/ }).filter({ visible: true }).first().click();
        const times = page.locator('[data-time]');
        await expect(times.first()).toBeVisible();
        for (let n = 0; n < 1 + i * 2 + j; n += 1) { // a week of its own, as they run side by side
          await button(page, 'The week after').click();
          await expect(page.getByTestId('times-busy')).toHaveCount(0);
        }
        await pressTime(page, times.first());
        const next = button(page, 'Continue');
        if (await next.isVisible()) await next.click();
        await expect(page.getByText('Getting the price and what is owed.')).toHaveCount(0);
        await page.getByTestId('lesson-payment').locator('label').filter({ has: page.getByRole('radio', { name: 'Zelle' }) }).click();
        await shot(page, `${who}-4-book`);
        await save(page, /^Record \$.* and book$/, /\/lessons$/, true);
        await expect(page.getByRole('heading', { name: 'Lesson booked' })).toBeVisible();
        await shot(page, `${who}-5-booked`);
        await page.close();
      });

      test(asks ? 'asks for a refund, a void, a correction and a credit refund, and the owner approves' : 'a refund, a void, a correction and a refund of credit', async ({ browser }) => {
        const to = asks ? /\/approvals$/ : /\/(adjustments|correct|refund-credit)$/;
        const page = await history(browser, student, role, width);
        await choose(page, '$100.00', asks ? 'Request refund' : 'Refund');
        await page.locator('#refund-amount').fill('40');
        await page.locator('#refund-note').fill('Marked note');
        await shot(page, `${who}-6-refund`);
        await save(page, asks ? /^Ask to refund/ : /^Refund \$40/, to, true);
        await expect(page.getByRole('dialog', { name: /refund/i })).toHaveCount(0);
        await choose(page, '$60.00', asks ? 'Request void' : 'Void');
        await save(page, asks ? /^Ask to void/ : /^Void \$60/, to);
        await choose(page, '$70.00', asks ? 'Request correction' : 'Correct');
        await page.locator('#correct-amount').fill('75');
        await page.locator('#correct-note').fill('Marked note');
        await shot(page, `${who}-7-correct`);
        await save(page, asks ? 'Send for approval' : 'Correct payment', to);
        await shot(page, `${who}-8-history`);
        await page.close();

        const credits = await open(browser, asks ? `/students/${ids[`Credit ${who}`]}` : '/payments', role, width);
        if (asks) {
          // On a computer it is open already.
          if (width < 1024) await credits.getByRole('button', { name: /^Payments/ }).filter({ visible: true }).last().click();
          await button(credits, 'Request credit refund').click();
        } else {
          await credits.getByRole('button', { name: `More actions for Credit ${who}` }).filter({ visible: true }).click();
          await credits.getByRole('menuitem', { name: 'Refund credit' }).or(button(credits, 'Refund credit')).click();
        }
        await expect(credits.getByRole('dialog', { name: /credit/i })).toBeVisible();
        await credits.waitForLoadState('networkidle');
        await shot(credits, `${who}-9-credit`);
        await save(credits, /^(Refund|Ask to refund) \$/, to);
        await credits.close();

        if (!asks) return;
        const owner = await open(browser, '/approvals', 'owner', width);
        const waiting = owner.getByRole('article').filter({ hasText: who });
        await expect(waiting).toHaveCount(4);
        await shot(owner, `${who}-10-approvals`);
        for (let left = 4; left > 0; left -= 1) {
          await Promise.all([owner.waitForResponse((r) => /\/approve$/.test(r.url())), waiting.first().getByRole('button', { name: 'Approve' }).click()]);
          await expect(waiting).toHaveCount(left - 1);
        }
        await owner.close();
      });
    });
