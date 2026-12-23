import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * fix/payments-all-time (docs/ARCHITECTURE.md §98, TESTING.md §2.136): the
 * Payments page's All Time, Custom, failed-load and CSV export, against
 * `npm run local-env` (fake data). Every downloaded CSV is opened, added up
 * by the summary's own rules, and compared with the amounts on screen.
 * Point-in-time screenshots, not a regression suite. Writes nothing.
 *
 * Add two old fake payments first, so All Time differs from recent months:
 * see TESTING.md §2.136. Signs in as the local owner; the password is read
 * from the launcher's own summary file, never written here.
 *
 *   npx playwright test -c playwright.payments-all-time.config.ts
 */

const OUT = 'e2e-screenshots/__screenshots__/payments-all-time';

function ownerLogin(): { email: string; password: string } {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const summary = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    logins: { role: string; email: string; password: string }[];
  };
  const owner = summary.logins.find((l) => l.role === 'owner');
  if (!owner) throw new Error('No local owner login in the local-env summary');
  return owner;
}

async function openPayments(page: Page) {
  const { email, password } = ownerLogin();
  await page.goto('/login');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
  await page.goto('/payments');
}

const chip = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const exportButton = (page: Page) => page.getByRole('button', { name: 'Export CSV' });

/** The amount and (count) on one of the period cards. */
async function card(page: Page, label: RegExp) {
  const text = page.getByText(label).first();
  const amount = await text.locator('xpath=preceding-sibling::p').innerText();
  const count = (await text.innerText()).match(/\((\d+)\)/);
  return { amount: Number(amount.replace(/[$,]/g, '')), count: count ? Number(count[1]) : null };
}
async function screenTotals(page: Page) {
  await expect(page.getByText(/^Collected \(\d+\)$/)).toBeVisible();
  return {
    collected: await card(page, /^Collected \(\d+\)$/),
    refunded: await card(page, /^Refunded \(\d+\)$/),
    net: (await card(page, /^Net$/)).amount,
    outstanding: (await card(page, /^Outstanding$/)).amount,
    credit: (await card(page, /^Paid, Not Yet Scheduled$/)).amount,
  };
}

async function exportTotals(page: Page) {
  const [download] = await Promise.all([page.waitForEvent('download'), exportButton(page).click()]);
  const text = fs.readFileSync(await download.path(), 'utf8');
  // Amount and Status are never quoted; split only outside quotes.
  const rows = text
    .split('\r\n')
    .slice(1)
    .filter(Boolean)
    .map((line) => line.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/))
    .map(([type, date, , amount, , status]) => ({ type, date, amount: Number(amount), status }));
  const collected = rows.filter((r) => r.type === 'payment' && r.status === 'confirmed');
  const refunded = rows.filter((r) => r.type === 'adjustment' || r.status === 'refunded');
  const sum = (list: typeof rows) => Math.round(list.reduce((t, r) => t + r.amount, 0) * 100) / 100;
  return {
    name: download.suggestedFilename(),
    rows: rows.length,
    dates: [rows[0]?.date, rows[rows.length - 1]?.date],
    totals: {
      collected: { amount: sum(collected), count: collected.length },
      refunded: { amount: sum(refunded), count: refunded.length },
      net: Math.round((sum(collected) - sum(refunded)) * 100) / 100,
    },
  };
}

for (const [label, viewport] of [
  ['375', { width: 375, height: 812 }],
  ['desktop', { width: 1280, height: 900 }],
] as const) {
  test.describe(label, () => {
    test.use({ viewport, deviceScaleFactor: 2 });
    const shot = async (page: Page, name: string) => {
      await page.mouse.move(0, 0);
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}-${name}-${label}.png` });
    };

    test(`periods and exports (${label})`, async ({ page }) => {
      const asked: string[] = [];
      page.on('request', (r) => {
        if (/\/payments\/(period-summary|export)/.test(r.url()) && r.method() === 'GET') {
          asked.push(new URL(r.url()).search);
        }
      });
      await openPayments(page);

      // Opens on This Month; All Time is not asked for on the way.
      await expect(chip(page, 'This Month')).toHaveClass(/bg-primary/);
      const month = await screenTotals(page);
      expect(asked.some((q) => q.includes('all='))).toBe(false);
      await shot(page, 'this-month');
      const monthCsv = await exportTotals(page);
      expect(monthCsv.name).toMatch(/^payments-\d{4}-\d{2}-01-to-\d{4}-\d{2}-\d{2}\.csv$/);
      expect(monthCsv.totals).toEqual({ collected: month.collected, refunded: month.refunded, net: month.net });

      // All Time
      asked.length = 0;
      await chip(page, 'All Time').click();
      const all = await screenTotals(page);
      expect(asked).toEqual(['?all=true']);
      expect(all.collected.amount).toBeGreaterThan(month.collected.amount);
      expect([all.outstanding, all.credit]).toEqual([month.outstanding, month.credit]);
      await shot(page, 'all-time');
      const allCsv = await exportTotals(page);
      expect(allCsv.name).toBe('payments-all-time.csv');
      expect(allCsv.totals).toEqual({ collected: all.collected, refunded: all.refunded, net: all.net });
      console.log(label, JSON.stringify({ month, monthCsv, all, allCsv }));

      // Custom: nothing, half filled, back to front, then complete
      asked.length = 0;
      await chip(page, 'Custom').click();
      await page.getByTitle('Start date').fill('2027-02-10');
      await expect(page.getByText('Choose a start and end date')).toBeVisible();
      await expect(exportButton(page)).toBeDisabled();
      await shot(page, 'custom-half');
      await page.getByTitle('End date').fill('2026-10-01');
      await expect(page.getByText('The end date is before the start date')).toBeVisible();
      await expect(exportButton(page)).toBeDisabled();
      await shot(page, 'custom-backwards');
      expect(asked).toEqual([]);
      await page.getByTitle('End date').fill('');
      await page.getByTitle('Start date').fill('2026-10-01');
      await page.getByTitle('End date').fill('2026-11-30');
      const custom = await screenTotals(page);
      expect(asked).toEqual(['?start=2026-10-01&end=2026-11-30']);
      await shot(page, 'custom-complete');
      const customCsv = await exportTotals(page);
      expect(customCsv.name).toBe('payments-2026-10-01-to-2026-11-30.csv');
      expect(customCsv.totals).toEqual({ collected: custom.collected, refunded: custom.refunded, net: custom.net });
      console.log(label, JSON.stringify({ custom, customCsv }));
    });

    test(`forced errors (${label})`, async ({ page }) => {
      await openPayments(page);
      await screenTotals(page);

      await page.route(/\/payments\/period-summary\?all=true/, (route) => route.abort());
      await chip(page, 'All Time').click();
      const alert = page.getByRole('alert').filter({ hasText: 'Could not load the payment totals.' });
      await expect(alert).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText(/^Collected( \(|$)/)).toHaveCount(0);
      await shot(page, 'error');

      await page.unroute(/\/payments\/period-summary\?all=true/);
      await page.getByRole('button', { name: 'Retry' }).click();
      expect((await screenTotals(page)).collected.amount).toBeGreaterThan(0);
      await expect(alert).toHaveCount(0);

      await page.route(/\/payments\/export/, (route) => route.abort());
      await exportButton(page).click();
      await expect(page.getByText('Could not export payments')).toBeVisible();
      await shot(page, 'export-error');
    });
  });
}
