import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { accountItem, accountPanel, avatar } from './frame';

/**
 * One browser, two people (docs/ARCHITECTURE.md §101, TESTING.md §2.139)
 * against `npm run local-env` (fake data only), with real browser tabs, at
 * 375px and desktop. Nothing is saved except the viewer's password, changed
 * and changed back. Passwords come from the launcher's own summary file, never
 * from here.
 *
 *   npx playwright test shared-browser --trace off
 */
const OUT = 'e2e-screenshots/__screenshots__/shared-browser';
const SIZES = { 375: { width: 375, height: 812 }, desktop: { width: 1366, height: 900 } } as const;
const CONTINUE = 'Continue as the person now signed in';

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

/** Who the page says is signed in, from the account menu. */
async function expectPerson(page: Page, role: string) {
  await avatar(page).click();
  await expect(accountPanel(page)).toContainText(login(role).email);
  await page.keyboard.press('Escape');
}

/** Two tabs of one browser, both on the sign-in page. */
async function twoTabs(context: BrowserContext) {
  const [one, two] = [await context.newPage(), await context.newPage()];
  for (const page of [one, two]) await page.goto('/login');
  return [one, two];
}

async function fillPayment(page: Page) {
  await page.goto('/payments');
  await page.getByRole('button', { name: 'Record Payment', exact: true }).first().click();
  const form = page.locator('form').filter({ has: page.getByRole('group', { name: 'Payment method' }) });
  await form.locator('select').first().selectOption({ index: 1 });
  await form.locator('input.text-5xl').fill('80');
  await form.getByRole('group', { name: 'Payment method' }).getByRole('button', { name: /cash/i }).click();
  return form.locator('button[type="submit"]');
}

const shoot = (page: Page, name: string) => page.screenshot({ path: `${OUT}/${name}.png` });
const isWrite = (method: string) => !['GET', 'OPTIONS', 'HEAD'].includes(method);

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

for (const size of Object.keys(SIZES) as unknown as (keyof typeof SIZES)[]) {
  test.describe(`${size}`, () => {
    test.use({ viewport: SIZES[size], deviceScaleFactor: 2, colorScheme: 'light' });

    for (const [first, second] of [['owner', 'staff'], ['staff', 'owner']] as const) {
      for (const told of [true, false]) {
        test(`${first} in tab 1, ${second} signs in from tab 2, ${told ? 'tab 1 is told' : 'tab 1 is not told'}`, async ({ context }) => {
          // A browser that never tells tab 1: its own listeners come too late.
          if (!told)
            await context.addInitScript(() => {
              for (const name of ['storage', 'focus', 'pageshow', 'visibilitychange'])
                window.addEventListener(name, (e) => e.stopImmediatePropagation(), true);
            });
          const [one, two] = await twoTabs(context);
          await one.bringToFront();
          await signIn(one, first);
          const submit = await fillPayment(one);
          if (told && first === 'owner') await shoot(one, `1-owner-typing-a-payment-${size}`);

          const writes: string[] = [];
          // find-slots is a POST that only reads: Home asks it for the next free times.
          one.on('request', (r) => isWrite(r.method()) && !r.url().endsWith('/find-slots') && writes.push(`${r.method()} ${r.url()}`));
          await signIn(two, second);
          if (!told) {
            await expect(submit).toBeVisible(); // still shows the first person
            await submit.click();
          }

          const box = one.getByRole('alertdialog', { name: 'Someone else signed in on this browser' });
          await expect(box).toBeVisible();
          expect(writes).toEqual([]);
          await expect(one.getByRole('button')).toHaveCount(1);
          await one.bringToFront();
          await expect(one.getByRole('button', { name: CONTINUE })).toBeFocused();
          for (const key of ['Tab', 'Tab', 'Shift+Tab', 'Escape']) await one.keyboard.press(key);
          await expect(box).toBeVisible();
          for (const role of [first, second]) await expect(one.locator('body')).not.toContainText(login(role).email);
          expect(await one.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
          if (told) await shoot(one, `2-message-${first}-then-${second}-${size}`);

          await one.getByRole('button', { name: CONTINUE }).click();
          await expectPerson(one, second);
          await expect(box).toHaveCount(0);
          await one.waitForLoadState('networkidle');
          if (told) await shoot(one, `3-continued-as-${second}-${size}`);
          expect(writes).toEqual([]);
          await expectPerson(two, second); // and tab 2 was never disturbed
        });
      }
    }

    for (const [first, second] of [['owner', 'instructor'], ['staff', 'owner']] as const) {
      test(`${first} signs out, ${second} signs in on the same tab over a slow connection`, async ({ page }) => {
        await page.goto('/login');
        await signIn(page, first);
        const list = page.waitForResponse((r) => /\/api\/v1\/students\/overview\?/.test(r.url()) && r.request().method() === 'GET');
        await page.goto('/students');
        const names = ((await (await list).json()).data as { fullName: string }[]).map((s) => s.fullName);
        await page.waitForLoadState('networkidle');
        const shown = await page.evaluate(() => document.body.innerText);
        expect(names.some((name) => shown.includes(name))).toBe(true);
        await shoot(page, `4-${first}-students-${size}`);
        await avatar(page).click();
        await accountItem(page, 'Log out').click();
        await page.waitForURL('**/login');

        // Everything the screen shows from here on, and an API that takes 2 s.
        await page.evaluate(() => {
          const w = window as unknown as { seen: string[] };
          w.seen = [];
          new MutationObserver(() => w.seen.push(document.body.innerText)).observe(document, { childList: true, subtree: true, characterData: true });
        });
        await page.route('**/api/v1/**', async (route) => {
          await new Promise((r) => setTimeout(r, 2000));
          await route.fallback();
        });
        await signIn(page, second);
        if (second === 'owner') await page.evaluate(() => (history.pushState({}, '', '/students'), dispatchEvent(new PopStateEvent('popstate'))));
        await page.waitForTimeout(1000); // no answer but the sign-in check has come back yet
        const loading = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
        await shoot(page, `5-${second}-after-${first}-loading-${size}`);
        expect(loading.length).toBeGreaterThan(0);
        for (const text of [login(first).email, ...names]) expect(loading.join('\n')).not.toContain(text);

        await expect(page.locator('.animate-spin, .animate-pulse')).toHaveCount(0, { timeout: 20_000 });
        await page.waitForLoadState('networkidle');
        await expectPerson(page, second);
        await shoot(page, `6-${second}-after-${first}-loaded-${size}`);
        const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
        expect(seen.join('\n')).not.toContain(login(first).email);
        await page.unrouteAll({ behavior: 'ignoreErrors' });
      });
    }
  });
}

test('the same person signs in again and changes their password in tab 2: tab 1 carries on', async ({ context }) => {
  const [one, two] = await twoTabs(context);
  await signIn(one, 'viewer');
  await signIn(two, 'viewer');
  await expectPerson(one, 'viewer');

  const { password } = login('viewer');
  const change = async (from: string, to: string) => {
    await two.goto('/profile');
    const boxes = two.locator('input[autocomplete="current-password"], input[autocomplete="new-password"]');
    await boxes.nth(0).fill(from);
    await boxes.nth(1).fill(to);
    await boxes.nth(2).fill(to);
    const answered = two.waitForResponse((r) => r.url().endsWith('/auth/change-password') && r.request().method() === 'POST');
    await two.getByRole('button', { name: /change password|update password/i }).click();
    expect((await answered).status()).toBe(200);
  };
  await change(password, `${password}-2`);
  try {
    const refreshed = one.waitForResponse((r) => r.url().endsWith('/tenant/settings') && r.request().method() === 'GET');
    await one.evaluate(() => void window.dispatchEvent(new Event('focus')));
    expect((await refreshed).status()).toBe(200);
    await expect(one.getByRole('alertdialog')).toHaveCount(0);
    await expectPerson(one, 'viewer');
  } finally {
    await change(`${password}-2`, password);
  }
});
