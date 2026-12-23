import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * fix/certificate-completion-dates (docs/ARCHITECTURE.md §97, TESTING.md
 * §2.134): an evening completion shows the SCHOOL's day everywhere on the
 * Certificates page. Point-in-time screenshots, not a regression suite.
 *
 * Runs against `npm run local-env` (fake data, backend :4100, frontend
 * :5273) after two fake evening completions are added: Evelyn Eveningtest
 * (BTW) and Dana Duskonline (online DE), both completed 5:30 PM on
 * 2026-12-21 in Los Angeles (stored 2026-12-22 01:30 UTC). Logs in as the
 * local owner; the password is read from the launcher's own summary file,
 * never written here.
 *
 *   BDP_BASE_URL=http://localhost:5273 npx playwright test \
 *     e2e-screenshots/certificate-completion-dates.spec.ts --project=chromium --no-deps
 */

const BASE_URL = process.env.BDP_BASE_URL ?? 'http://localhost:5273';
const SERIAL = 'LOCALEVE0001';
const OUT = 'e2e-screenshots/__screenshots__/certificate-completion-dates';

test.use({ baseURL: BASE_URL, storageState: { cookies: [], origins: [] } });
test.describe.configure({ mode: 'serial' });

function ownerLogin(): { email: string; password: string } {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const summary = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const owner = summary.logins.find((l) => l.role === 'owner');
  if (!owner) throw new Error('No local owner login in the local-env summary');
  return owner;
}

async function signIn(page: Page) {
  const { email, password } = ownerLogin();
  await page.goto('/login');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: /sign in/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

for (const [label, viewport] of [
  ['375', { width: 375, height: 812 }],
  ['desktop', { width: 1280, height: 900 }],
] as const) {
  test(`both worklists and the pre-filled issue date show December 21 (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signIn(page);
    await page.goto('/certificates');

    const btwRow = page.locator('div.px-5.py-3').filter({ hasText: 'Evelyn Eveningtest' }).first();
    await expect(btwRow).toContainText('Completed Mon, Dec 21');
    await btwRow.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}-btw-list-${label}.png`, fullPage: true });

    await btwRow.getByRole('button', { name: /record certificate/i }).first().click();
    await expect(btwRow.getByLabel(/issue date/i)).toHaveValue('2026-12-21');
    await btwRow.getByLabel(/issue date/i).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${OUT}-btw-issue-date-${label}.png` });
    await btwRow.getByRole('button', { name: /cancel/i }).first().click();

    await page.getByRole('tab', { name: /driver education/i }).click();
    const deRow = page.locator('div.px-5.py-3').filter({ hasText: 'Dana Duskonline' }).first();
    await expect(deRow).toContainText('Completed Mon, Dec 21');
    await deRow.getByRole('button', { name: /record certificate/i }).first().click();
    await expect(deRow.getByLabel(/issue date/i)).toHaveValue('2026-12-21');
    await page.screenshot({ path: `${OUT}-de-list-${label}.png`, fullPage: true });
  });
}

test('record the BTW certificate, then view and print-preview it: Completed December 21, 2026', async ({ page, context }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.goto('/certificates');

  const btwRow = page.locator('div.px-5.py-3').filter({ hasText: 'Evelyn Eveningtest' }).first();
  await btwRow.getByRole('button', { name: /record certificate/i }).first().click();
  await btwRow.getByLabel(/serial number/i).fill(SERIAL);
  await expect(btwRow.getByLabel(/issue date/i)).toHaveValue('2026-12-21'); // the default, accepted as-is
  await btwRow.getByRole('button', { name: /^record$/i }).click();
  await expect(page.getByText('Evelyn Eveningtest')).toHaveCount(1, { timeout: 10_000 }); // gone from the worklist, in the log

  await page.getByRole('button', { name: 'Card view' }).click();
  const card = page.locator('div').filter({ hasText: SERIAL }).filter({ has: page.getByRole('button', { name: /view certificate/i }) }).last();
  await card.getByRole('button', { name: /view certificate/i }).click();
  await expect(page.getByText('Completed: December 21, 2026')).toBeVisible();
  await page.screenshot({ path: `${OUT}-view-desktop.png`, fullPage: true });

  const [printPage] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('button', { name: /print/i }).click(),
  ]);
  await printPage.waitForLoadState();
  await printPage.emulateMedia({ media: 'print' });
  await expect(printPage.getByText('Completed: December 21, 2026')).toBeVisible();
  await printPage.screenshot({ path: `${OUT}-print-preview.png`, fullPage: true });

  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: `${OUT}-view-375.png`, fullPage: true });
});
