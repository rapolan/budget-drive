import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * fix/pickup-zip (docs/ARCHITECTURE.md §102, TESTING.md §2.140): the
 * booking wizard reads the ZIP, not a 5-digit street number, and a ZIP from
 * a previous address never sticks after the address changes. Point-in-time
 * screenshots, not a regression suite.
 *
 * Runs against `npm run local-env` (fake data, backend :4100, frontend
 * :5273). Uses the fake student Marcus Lee (saved ZIP 90001). WRITES: one
 * lesson per viewport for Marcus Lee, picked up at the fake address
 * "12345 Poway Rd, Poway, CA 92064". Logs in as the local owner; the
 * password is read from the launcher's own summary file, never written here.
 *
 *   npx playwright test -c playwright.pickup-zip.config.ts
 */

const STUDENT_NAME = 'Marcus Lee';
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

async function openBookingWizard(page: Page) {
  await page.goto('/students');
  await page.getByPlaceholder(/search students and guardians/i).fill(STUDENT_NAME);
  await page.getByText(STUDENT_NAME, { exact: true }).first().click();
  // The student modal's own header button: "Book" on a phone, "Book Lesson" wider.
  await page.getByRole('button', { name: /^Book( Lesson)?$/ }).click();
  await page.getByText('Smart Booking').waitFor({ state: 'visible' });
}

const pickup = (page: Page) => page.getByPlaceholder(/enter pickup address/i);

async function shoot(page: Page, name: string, focus: ReturnType<Page['locator']>) {
  await focus.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300); // let the hint settle after typing
  await page.screenshot({ path: `${OUT}-${name}.png` });
}

for (const [label, viewport] of [
  ['375', { width: 375, height: 812 }],
  ['desktop', { width: 1280, height: 900 }],
] as const) {
  test(`booking with a 5-digit street number, then an address with no ZIP (${label})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await signIn(page);
    await openBookingWizard(page);

    // 1. Street number 12345, ZIP 92064: the ZIP is read, not the street number.
    await pickup(page).fill('12345 Poway Rd, Poway, CA 92064');
    await expect(page.getByText('Zip code detected: 92064')).toBeVisible();
    await expect(page.getByText('Zip code detected: 12345')).toHaveCount(0);
    await shoot(page, `1-street-number-${label}`, pickup(page));

    // 2. Ranked times for that pickup.
    await page.getByRole('button', { name: /find available/i }).click();
    await page.getByText(/available time slots/i).waitFor();
    await page.locator('button', { hasText: /available slots/i }).first().click();
    const times = page.getByText(/\d{1,2}:\d{2} (AM|PM) - \d{1,2}:\d{2} (AM|PM)/i);
    await times.first().waitFor();
    await page.screenshot({ path: `${OUT}-2-ranked-${label}.png` });

    // 3. Book it (the last offered time - least likely to be taken already).
    await times.last().click();
    await page.getByText('Booking Summary').waitFor();
    await expect(page.getByText('12345 Poway Rd, Poway, CA 92064').first()).toBeVisible();
    await page.getByRole('button', { name: /confirm booking/i }).click();
    await page.getByText('Lesson Booked!').waitFor();
    await page.screenshot({ path: `${OUT}-3-booked-${label}.png` });

    // 4. Book another, and change the pickup to an address with no ZIP: the
    //    old 92064 must not stay - it falls back to Marcus's saved 90001.
    await page.getByRole('button', { name: /book another lesson/i }).click();
    await pickup(page).waitFor();
    await pickup(page).fill('12345 Poway Rd, Poway, CA 92064');
    await expect(page.getByText('Zip code detected: 92064')).toBeVisible();
    await pickup(page).fill('10500 Main St, Poway');
    await expect(page.getByText('Zip code detected: 90001')).toBeVisible();
    await expect(page.getByText('Zip code detected: 92064')).toHaveCount(0);
    await shoot(page, `4-no-zip-falls-back-${label}`, pickup(page));

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}
