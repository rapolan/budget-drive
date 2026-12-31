import { test, expect, type Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { accountItem, avatar } from './frame';

/**
 * "My look" (docs/ARCHITECTURE.md §100, TESTING.md §2.138) against
 * `npm run local-env` (fake data only), at 375px and desktop: the card in light
 * and dark with Violet and #FACC15, two people signing in one after the other,
 * an instructor, reloading in dark mode, and a receipt printed from dark mode.
 * Nothing is written to the database. Passwords come from the launcher's own
 * summary file, never from here.
 *
 *   npx playwright test my-look --trace off
 */
const OUT = 'e2e-screenshots/__screenshots__/my-look';
const SIZES = { 375: { width: 375, height: 812 }, desktop: { width: 1366, height: 900 } } as const;
const VIOLET = '124 58 237';
const YELLOW = '250 204 21';

function login(role: string) {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    logins: { role: string; email: string; password: string }[];
  };
  const found = logins.find((l) => l.role === role);
  if (!found) throw new Error(`No local ${role} login`);
  return found;
}

async function signIn(page: Page, role: string) {
  const { email, password } = login(role);
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

async function signOut(page: Page) {
  await avatar(page).click();
  await accountItem(page, 'Log out').click();
  await page.waitForURL('**/login');
}

/** The card on Profile; an instructor has a window for it (§28). */
const card = (page: Page) => page.locator('#my-look').or(page.getByRole('dialog', { name: 'Look' }));

async function openCard(page: Page) {
  await avatar(page).click();
  await accountItem(page, 'My look').click();
  await expect(card(page)).toBeInViewport({ ratio: 0.5 });
}

// The fake school never finished the setup wizard, which has no menus; the
// answer is changed on its way to the page, not in the database.
test.beforeEach(async ({ context }) => {
  await context.route('**/tenant/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    if (body.data) body.data.onboardingCompletedAt ??= '2026-01-01T00:00:00.000Z';
    await route.fulfill({ response, json: body });
  });
});

const choose = (page: Page, name: string) => card(page).locator('label').filter({ hasText: name }).click();

const shown = (page: Page) =>
  page.evaluate(() => ({
    dark: document.documentElement.classList.contains('dark'),
    accent: document.documentElement.style.getPropertyValue('--accent-raw-rgb'),
  }));

/** Sideways scrolling, and targets in the card smaller than 44px. */
const layoutProblems = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('html, main, #my-look'))
      if (el.scrollWidth > el.clientWidth) out.push(`sideways scroll in ${el.tagName}`);
    for (const el of document.querySelectorAll<HTMLElement>('#my-look label, #my-look input[type=color]')) {
      const r = el.getBoundingClientRect();
      if (r.height < 44 || r.width < 44) out.push(`small target: ${el.innerText} ${r.width}x${r.height}`);
      if (el.scrollWidth > el.clientWidth + 1) out.push(`clipped: ${el.innerText}`);
    }
    return out;
  });

async function shoot(page: Page, name: string) {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(350);
  expect(await layoutProblems(page)).toEqual([]);
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

for (const size of Object.keys(SIZES) as unknown as (keyof typeof SIZES)[]) {
  test.describe(`${size}`, () => {
    test.use({ viewport: SIZES[size], deviceScaleFactor: 2, colorScheme: 'light' });

    test('two people, one after the other', async ({ page }) => {
      await page.goto('/login');
      await signIn(page, 'owner');
      await openCard(page);
      await shoot(page, `owner-default-${size}`);

      const requests: string[] = [];
      page.on('request', (r) => requests.push(r.url()));
      await choose(page, 'Dark');
      await choose(page, 'Violet');
      expect(requests).toEqual([]);
      expect(await shown(page)).toEqual({ dark: true, accent: VIOLET });
      await shoot(page, `owner-dark-violet-${size}`);
      await choose(page, 'Light');
      await shoot(page, `owner-light-violet-${size}`);
      await choose(page, 'Dark');

      await signOut(page);
      expect((await shown(page)).dark).toBe(false);
      await shoot(page, `signed-out-${size}`);

      await signIn(page, 'staff');
      await openCard(page);
      expect((await shown(page)).accent).not.toBe(VIOLET);
      await page.getByLabel('Pick another color').fill('#facc15');
      expect(await shown(page)).toEqual({ dark: false, accent: YELLOW });
      await shoot(page, `staff-light-yellow-${size}`);
      await choose(page, 'Dark');
      await shoot(page, `staff-dark-yellow-${size}`);
      await signOut(page);

      await signIn(page, 'owner');
      await expect.poll(() => shown(page)).toEqual({ dark: true, accent: VIOLET });
      await shoot(page, `owner-back-${size}`);
    });

    test('instructor, keyboard, device and reload', async ({ page }) => {
      await page.goto('/login');
      await signIn(page, 'instructor');
      await openCard(page);
      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.getByText('Your device is using dark right now.')).toBeVisible();
      expect((await shown(page)).dark).toBe(true);
      await page.emulateMedia({ colorScheme: 'light' });
      await expect.poll(async () => (await shown(page)).dark).toBe(false);

      await card(page).getByRole('radio', { checked: true }).first().focus();
      await page.keyboard.press('ArrowUp'); // Match my device -> Dark
      await expect.poll(async () => (await shown(page)).dark).toBe(true);
      await page.keyboard.press('Tab');
      for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowDown'); // School color -> Violet
      expect(await shown(page)).toEqual({ dark: true, accent: VIOLET });
      await shoot(page, `instructor-dark-violet-${size}`);

      // Reload with the app's own code held back: already dark, no fade.
      await page.route('**/src/main.tsx*', async (route) => {
        await new Promise((r) => setTimeout(r, 1000));
        await route.continue();
      });
      await page.reload({ waitUntil: 'commit' });
      await page.waitForFunction(() => document.body !== null);
      expect(await page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(true);
      expect(await page.evaluate(() => document.querySelector('#root')?.childElementCount)).toBe(0);
      await expect(page.getByRole('heading', { name: 'Profile', level: 1 })).toBeVisible();
      expect(await shown(page)).toEqual({ dark: true, accent: VIOLET });
    });

    test('a receipt printed from dark mode', async ({ page }) => {
      await page.addInitScript(() => (window.print = () => undefined));
      await page.goto('/login');
      await signIn(page, 'owner');
      await openCard(page);
      await choose(page, 'Dark');
      await choose(page, 'Violet');
      const token = await page.evaluate(() => localStorage.getItem('auth_token'));
      const answer = await page.request.get(`${process.env.E2E_API_URL || 'http://localhost:4100/api/v1'}/payments`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const { data } = (await answer.json()) as { data: { id: string }[] };
      await page.goto(`/payments/${data[0].id}/receipt`);
      await page.waitForLoadState('networkidle');
      await expect(page.getByRole('heading', { name: 'Payment Receipt' })).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/receipt-screen-${size}.png` });
      await page.emulateMedia({ media: 'print' });
      const css = await page.evaluate(() => {
        const s = getComputedStyle(document.documentElement);
        const get = (n: string) => s.getPropertyValue(n).trim();
        return { page: get('--bg-base'), text: get('--text-primary'), accent: get('--color-primary-rgb'), school: get('--accent-print-text-rgb'), own: get('--accent-light-text-rgb') };
      });
      expect(css.page).toBe('#ffffff');
      expect(css.text).toBe('#0b1220');
      expect(css.accent).toBe(css.school);
      expect(css.accent).not.toBe(css.own);
      await page.screenshot({ path: `${OUT}/receipt-print-${size}.png` });
    });
  });
}
