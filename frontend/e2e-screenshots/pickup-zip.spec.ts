import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { pressTime } from './whoTeaches';

/**
 * fix/pickup-zip (docs/ARCHITECTURE.md §102, TESTING.md §2.140): the
 * booking wizard reads the ZIP, not a 5-digit street number, and a ZIP from
 * a previous address never sticks after the address changes. Point-in-time
 * screenshots, not a regression suite.
 *
 * Runs against `npm run local-env` (fake data, backend :4100, frontend
 * :5273). Uses the fake student Olivia Martin (saved ZIP 90002). WRITES: one
 * lesson per viewport for Olivia Martin, picked up at the fake address
 * "12345 Poway Rd, Poway, CA 92064". Logs in as the local owner; the
 * password is read from the launcher's own summary file, never written here.
 *
 *   npx playwright test -c playwright.pickup-zip.config.ts
 */

const STUDENT_NAME = 'Olivia Martin';
const OUT = 'e2e-screenshots/__screenshots__/pickup-zip';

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

async function openDetails(page: Page) {
  await page.getByRole('button', { name: /lesson details/i }).first().click();
  await page.getByRole('radio', { name: /^Another place/ }).check();
  return page.getByRole('textbox', { name: 'Address of the other place' });
}
const show = async (page: Page) => {
  const asked = page.waitForRequest((r) => r.url().endsWith('/find-slots-ranked'));
  await page.getByRole('button', { name: 'Show times' }).click();
  return (await asked).postDataJSON().pickupZip;
};

for (const [label, viewport] of [
  ['375', { width: 375, height: 812 }],
  ['desktop', { width: 1366, height: 900 }],
] as const) {
  test(`booking with a 5-digit street number, then an address with no ZIP (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signIn(page);
    await page.goto('/lessons');
    await page.getByRole('button', { name: /^Book( a lesson)?$/ }).filter({ visible: true }).first().click();
    await page.getByRole('searchbox', { name: 'Find a student' }).fill(STUDENT_NAME);
    await page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${STUDENT_NAME}`) }).click();
    await page.locator('[data-time]').first().waitFor();

    // 1. Street number 12345, ZIP 92064: the ZIP is what is searched for.
    await (await openDetails(page)).fill('12345 Poway Rd, Poway, CA 92064');
    await page.screenshot({ path: `${OUT}-1-street-number-${label}.png` });
    expect(await show(page)).toBe('92064');
    await page.locator('[data-time]').first().waitFor();

    // 2. No ZIP in the next address: the old 92064 does not stay, it is Olivia's
    //    own again.
    await (await openDetails(page)).fill('10500 Main St, Poway');
    // Another length too: the times for 90002 are known from the start and would not be asked for.
    await page.getByText('1 hour', { exact: true }).click();
    expect(await show(page)).toBe('90002');

    // 3. Book it at the first address.
    await (await openDetails(page)).fill('12345 Poway Rd, Poway, CA 92064');
    await page.getByRole('button', { name: 'Show times' }).click();
    await expect(page.getByTestId('times-busy')).toHaveCount(0);
    await pressTime(page, page.locator('[data-time]').last());
    const next = page.getByRole('button', { name: 'Continue' });
    if (await next.isVisible()) await next.click();
    // On a phone the row of the lesson has the first part only (§129).
    await expect(page.getByText(/12345 Poway Rd/).first()).toBeVisible();
    await page.getByRole('button', { name: 'Book without payment', exact: true }).click();
    await page.getByRole('heading', { name: 'Lesson booked' }).waitFor();
    await page.screenshot({ path: `${OUT}-3-booked-${label}.png` });

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
