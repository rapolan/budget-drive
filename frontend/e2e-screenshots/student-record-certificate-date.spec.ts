import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * fix/student-record-certificate-date (docs/ARCHITECTURE.md §97.1,
 * TESTING.md §2.135): on the student record, "Record certificate"
 * pre-fills the SCHOOL's completion day. Point-in-time screenshots, not a
 * regression suite.
 *
 * Runs against `npm run local-env` (fake data, backend :4100, frontend
 * :5273) after three fake evening completions are added to the Los Angeles
 * school: Remy Prefilltest and Rowan Recordtest (behind-the-wheel; Rowan's
 * certificate is recorded here) and Sam Sunsetde (online driver
 * education), all completed 5:30 PM on 2026-12-21 in Los Angeles
 * (stored 2026-12-22 01:30 UTC). Logs in as the local owner; the password
 * is read from the launcher's own summary file, never written here.
 *
 *   npx playwright test -c playwright.student-record-certificate-date.config.ts
 */

const SERIAL = 'LOCALREC0003';
const OUT = 'e2e-screenshots/__screenshots__/student-record-certificate-date';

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

async function openStudentEnrollments(page: Page, name: string) {
  await page.goto('/students');
  await page.getByRole('group', { name: 'Student status' }).getByRole('button', { name: /^Completed/ }).click();
  await page.getByRole('tablist', { name: 'Program' }).getByRole('tab', { name: /^All/ }).click();
  await page.getByPlaceholder(/search students and guardians/i).fill(name);
  await page.getByText(name, { exact: true }).first().click();
  await page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: 'Enrollments' }).click();
}

function issueDate(page: Page) {
  return page.getByPlaceholder('CS7218767').locator('xpath=ancestor::div[contains(@class,"grid")][1]').locator('input[type="date"]');
}

for (const [label, viewport] of [
  ['375', { width: 375, height: 812 }],
  ['desktop', { width: 1280, height: 900 }],
] as const) {
  test(`student record: Record certificate pre-fills December 21 (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signIn(page);

    await openStudentEnrollments(page, 'Remy Prefilltest');
    await page.getByRole('button', { name: /record certificate/i }).first().click();
    await expect(issueDate(page)).toHaveValue('2026-12-21');
    await issueDate(page).scrollIntoViewIfNeeded();
    await page.waitForTimeout(500); // let the modal finish opening
    await page.screenshot({ path: `${OUT}-btw-${label}.png` });

    await openStudentEnrollments(page, 'Sam Sunsetde');
    await page.getByRole('button', { name: /record certificate/i }).first().click();
    await expect(issueDate(page)).toHaveValue('2026-12-21');
    await issueDate(page).scrollIntoViewIfNeeded();
    await page.waitForTimeout(500); // let the modal finish opening
    await page.screenshot({ path: `${OUT}-de-${label}.png` });

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1);
  });
}

test('record it from the student record, then view it: issue date and Completed are December 21, 2026', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);

  await openStudentEnrollments(page, 'Rowan Recordtest');
  await page.getByRole('button', { name: /record certificate/i }).first().click();
  await page.getByPlaceholder('CS7218767').fill(SERIAL);
  await expect(issueDate(page)).toHaveValue('2026-12-21'); // the default, accepted as-is
  const recordButtons = page.getByRole('button', { name: /^record certificate$/i });
  await recordButtons.last().click();
  const badge = page.getByText('Certificate issued').first();
  await expect(badge).toBeVisible({ timeout: 10_000 });
  // The tooltip shows the stored DATE as the API sends it (2026-12-21T00:00:00.000Z) - the day is what matters here.
  await expect(badge).toHaveAttribute('title', new RegExp(`^Serial ${SERIAL}, issued 2026-12-21`));
  await page.screenshot({ path: `${OUT}-recorded-desktop.png`, fullPage: true });

  await page.goto('/certificates');
  await page.getByRole('button', { name: 'Card view' }).click();
  const card = page.locator('div').filter({ hasText: SERIAL }).filter({ has: page.getByRole('button', { name: /view certificate/i }) }).last();
  await card.getByRole('button', { name: /view certificate/i }).click();
  await expect(page.getByText('Completed: December 21, 2026')).toBeVisible();
  await expect(page.getByText(/December 21, 2026/).first()).toBeVisible();
  await page.screenshot({ path: `${OUT}-view-desktop.png`, fullPage: true });

  await page.setViewportSize({ width: 375, height: 812 });
  await page.screenshot({ path: `${OUT}-view-375.png`, fullPage: true });
});
