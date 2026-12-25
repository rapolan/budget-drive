import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { problems } from './lookProblems';

/**
 * Home (docs/ARCHITECTURE.md §104, TESTING.md §2.142) on a busy fake day, as
 * owner, staff and viewer, light and dark, at six sizes: no refused call, no
 * revenue request, no sideways scroll, 44px targets, 4.5:1 text, the whole day
 * and both lists inside 1366x768. Then other days, an empty one, an open time,
 * and the writes on a laptop. The phone has home-phone.spec.ts.
 *
 * Runs against `npm run local-env` only; E2E_DB_URL must point at
 * bdp_local_test, where new-lessons-busy-week.sql and new-home-busy-day.sql are
 * run first. WRITES. Once in 15
 * minutes: a second run passes the API's 500 requests per user, and pages stay
 * empty.
 *
 *   npx playwright test -c playwright.new-home.config.ts --trace off
 */
const OUT = 'e2e-screenshots/__screenshots__/new-home';
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const DB_URL = process.env.E2E_DB_URL || '';
const SIZES = { 375: [375, 812], 768: [768, 1024], 1024: [1024, 768], 1366: [1366, 768], 1600: [1600, 900], 1920: [1920, 1080] } as const;
type Size = keyof typeof SIZES;
const ROLES = ['owner', 'staff', 'viewer'] as const;
type Role = (typeof ROLES)[number];
const sessions = {} as Record<Role, { token: string; tenantId: string }>;

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  for (const role of ROLES) {
    const { email, password } = logins.find((l) => l.role === role)!;
    const res = await request.post(`${API}/auth/login`, { data: { email, password } });
    expect(res.ok(), `${role} login`).toBeTruthy();
    const { data } = await res.json();
    sessions[role] = { token: data.token, tenantId: data.tenantId };
  }

  expect(DB_URL, 'E2E_DB_URL (bdp_local_test only)').toMatch(/\/bdp_local_test$/);
  const { Client } = createRequire(path.resolve(process.cwd(), '../backend/package.json'))('pg');
  const client = new Client({ connectionString: DB_URL });
  await client.connect();
  try {
    for (const file of ['new-lessons-busy-week.sql', 'new-home-busy-day.sql']) {
      const sql = fs.readFileSync(`e2e-screenshots/${file}`, 'utf8');
      await client.query(sql.replaceAll(":'tenant'", `'${sessions.owner.tenantId}'`));
    }
  } finally {
    await client.end();
  }
});

async function open(browser: Browser, role: Role, size: Size, colorScheme: 'light' | 'dark', schoolColor?: string) {
  const [width, height] = SIZES[size];
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, colorScheme });
  await context.addInitScript(({ token, tenantId }) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
  }, sessions[role]);
  // The fake school never finished the setup wizard, which has no menus; the
  // answer is changed on its way to the page, not in the database.
  await context.route('**/tenant/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    if (body.data) body.data.onboardingCompletedAt ??= '2026-01-01T00:00:00.000Z';
    if (body.data && schoolColor) body.data.primaryColor = schoolColor;
    await route.fulfill({ response, json: body });
  });
  const page = await context.newPage();
  const bad: string[] = [];
  page.on('response', (r) => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`));
  page.on('request', (r) => /period-summary/.test(r.url()) && bad.push(`revenue asked for: ${r.url()}`));
  page.on('pageerror', (e) => bad.push(e.message));
  await page.goto('/');
  await page.getByRole('heading', { name: SIZES[size][0] < 1024 ? 'To do' : 'Needs you' }).waitFor();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(350);
  return { page, bad };
}

/** How far the page goes on below the window. */
const below = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main')!;
    return main.scrollHeight - main.clientHeight;
  });
const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(350);
};
const strip = (page: Page) => page.getByRole('group', { name: 'Days of the week' });

for (const scheme of ['light', 'dark'] as const) {
  for (const role of ROLES) {
    test(`${role}, ${scheme}, at every size`, async ({ browser }) => {
      for (const size of [375, 768, 1024, 1366, 1600, 1920] as const) {
        const { page, bad } = await open(browser, role, size, scheme);
        expect(await problems(page), `${size}`).toEqual([]);
        expect(bad, `${size}`).toEqual([]);
        if (size === 1366 || size === 1920) expect(await below(page), `${size}`).toBeLessThanOrEqual(0);
        await page.screenshot({ path: `${OUT}/${role}-${size}-${scheme}.png` });
        const writes = page.getByRole('main').getByRole('button', { name: /^(Find a student|Take payment|Add a student|Take a payment|Book a lesson|Mark |Completed|No-show:|Cancel:|Dismiss|Open time)/ });
        if (role === 'viewer') await expect(writes).toHaveCount(0);
        else expect(await writes.count()).toBeGreaterThan(2);
        await page.context().close();
      }
    });
  }
}

test('readable with a very light, a strong and a very dark school color', async ({ browser }) => {
  for (const color of ['#FDE047', '#DC2626', '#1E1B4B']) {
    for (const scheme of ['light', 'dark'] as const) {
      const { page } = await open(browser, 'owner', 1366, scheme, color);
      expect(await problems(page), `${color} ${scheme}`).toEqual([]);
      await page.screenshot({ path: `${OUT}/color-${color.slice(1)}-${scheme}.png` });
      await page.context().close();
    }
  }
});

test('laptop: the 7 PM lesson is in view without a scroll', async ({ browser }) => {
  const { page } = await open(browser, 'owner', 1366, 'light');
  await expect(page.getByRole('button', { name: /^Ruby Chen, 7:00 PM/ })).toBeInViewport({ ratio: 1 });
  await expect(page.getByText(/later lesson/)).toHaveCount(0);
  await page.context().close();
});

for (const scheme of ['light', 'dark'] as const) {
  test(`another day, an empty day and back, ${scheme}`, async ({ browser }) => {
    for (const size of [1024, 1366, 1600, 1920] as const) {
      const { page, bad } = await open(browser, 'owner', size, scheme);
      const title = await page.getByRole('heading', { level: 1 }).innerText();
      const days = strip(page).getByRole('button', { name: /day, / });
      await expect(days).toHaveCount(7);
      const other = (await days.first().getAttribute('aria-pressed')) === 'true' ? days.nth(1) : days.first();
      await other.click();
      await settle(page);
      await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeVisible();
      expect(await problems(page), `${size} another day`).toEqual([]);
      // The name of the day takes a row; both lists still end inside the window.
      if (size === 1366) {
        const bottoms = await page.locator('main .page-card').evaluateAll((cards) => cards.map((card) => card.getBoundingClientRect().bottom));
        expect(Math.max(...bottoms)).toBeLessThanOrEqual(768);
      }
      await page.screenshot({ path: `${OUT}/other-day-${size}-${scheme}.png` });

      // Three weeks on nothing is booked, and everyone has open times.
      for (let i = 0; i < 4; i += 1) await page.getByRole('button', { name: 'Next week' }).click();
      await strip(page).getByRole('button', { name: /^Wednesday/ }).click();
      await expect(page.getByText('No lessons on this day')).toBeVisible();
      await page.getByRole('button', { name: /^Open time/ }).first().waitFor();
      await settle(page);
      expect(await problems(page), `${size} empty day`).toEqual([]);
      await page.screenshot({ path: `${OUT}/empty-day-${size}-${scheme}.png` });
      expect(await page.getByRole('heading', { level: 1 }).innerText()).toBe(title);
      await page.getByRole('button', { name: 'Today', exact: true }).click();
      await expect(page.getByRole('button', { name: /^Ruby Chen, 7:00 PM/ })).toBeVisible();
      await expect(strip(page).locator('[aria-current=date]')).toBeFocused();
      expect(bad, `${size}`).toEqual([]);
      await page.context().close();
    }
  });
}

test('an open time opens the booking form with that time', async ({ browser }) => {
  const { page, bad } = await open(browser, 'staff', 1366, 'light');
  await page.getByRole('button', { name: /^Open time, 2:45 PM to 4:45 PM, Dana Kim/ }).click();
  await expect(page.getByRole('dialog', { name: 'Book a lesson' })).toContainText('2:45 PM to 4:45 PM');
  await settle(page);
  await page.screenshot({ path: `${OUT}/staff-1366-open-time.png` });
  expect(bad).toEqual([]);
  await page.context().close();
});

test('big monitor: tomorrow stands under today, and opens in the card', async ({ browser }) => {
  const { page, bad } = await open(browser, 'owner', 1920, 'light');
  const next = page.getByRole('region', { name: /^(Tomorrow|\w+day), \d+ lessons?$/ });
  await expect(next).toBeVisible();
  await next.getByRole('button', { name: /^Open \w+day$/ }).click();
  await expect(next).toHaveCount(0);
  await expect(strip(page).locator('[aria-pressed=true]')).toBeFocused();
  await settle(page);
  await page.screenshot({ path: `${OUT}/owner-1920-tomorrow-opened.png` });
  expect(bad).toEqual([]);
  await page.context().close();
});

test('laptop: find a student, open a lesson, mark one', async ({ browser }) => {
  const { page, bad } = await open(browser, 'staff', 1366, 'light');
  await page.getByRole('combobox', { name: 'Find a student' }).fill('foster');
  await expect(page.getByRole('option', { name: /Eli Foster/ })).toBeVisible();
  await page.screenshot({ path: `${OUT}/staff-1366-search.png` });
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: /^Jordan Vance/ }).click();
  await expect(page.getByRole('dialog', { name: 'Lesson details' }).getByRole('button', { name: /Reschedule/ })).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `${OUT}/staff-1366-details.png` });
  await page.getByRole('button', { name: 'Close panel' }).click();

  await page.getByRole('button', { name: 'No-show: Zoe Adams' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mark as a no-show?' });
  await expect(dialog).toContainText('Zoe Adams');
  expect(await page.getByTestId('mark-backdrop').boundingBox()).toEqual({ x: 0, y: 0, width: 1366, height: 768 });
  await page.screenshot({ path: `${OUT}/staff-1366-confirm.png` });
  await dialog.getByRole('button', { name: 'Mark no-show' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'No-show: Zoe Adams' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Zoe Adams, .*, no-show$/ })).toBeVisible();
  expect(bad).toEqual([]);
  await page.context().close();
});
