import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';

/**
 * Home (docs/ARCHITECTURE.md §104, TESTING.md §2.142) on a busy fake day, as
 * owner, staff and viewer, light and dark, at six sizes: no refused call, no
 * revenue request, no sideways scroll, 44px targets, 4.5:1 text, the whole day
 * and both lists inside 1366x768. Then other days, an empty one, an open time,
 * and the writes, on a phone and a laptop.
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
  await page.getByRole('heading', { name: 'Needs you' }).waitFor();
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(350);
  return { page, bad };
}

/** What breaks the look: sideways scroll, small targets, weak text. */
const problems = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('html, main, .frame-main'))
      if (el.scrollWidth > el.clientWidth) out.push(`sideways scroll in ${el.tagName}`);
    for (const el of document.querySelectorAll<HTMLElement>('main button, main input, main a')) {
      const { width, height } = el.getBoundingClientRect();
      if (width && (width < 43.5 || height < 43.5)) out.push(`small target: ${el.innerText} ${width}x${height}`);
    }
    // A block's state must be readable in full, even on a one-hour lesson.
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid=block-state]'))
      if (el.scrollWidth > el.clientWidth) out.push(`cut off: ${el.textContent}`);
    for (const el of document.querySelectorAll<HTMLElement>('[data-lesson]'))
      if (el.scrollHeight > el.clientHeight + 1) out.push(`too low: ${el.textContent} ${el.scrollHeight} > ${el.clientHeight}`);
    // The whole day fits from 1366px, the 7 PM lesson too.
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid=day-grid]'))
      if (window.innerWidth >= 1366 && el.scrollWidth > el.clientWidth) out.push(`the day scrolls: ${el.scrollWidth} > ${el.clientWidth}`);

    type Rgba = [number, number, number, number];
    const read = (color: string): Rgba => {
      const [r, g, b, a = 1] = color.match(/[\d.]+/g)!.map(Number);
      return [r, g, b, a];
    };
    const over = (top: Rgba, under: Rgba): Rgba => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1) as Rgba;
    const behind = (el: Element | null): Rgba => {
      if (!el) return read(getComputedStyle(document.body).backgroundColor);
      const own = read(getComputedStyle(el).backgroundColor);
      return own[3] === 1 ? own : over(own, behind(el.parentElement));
    };
    const light = (c: Rgba) => {
      const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const el of document.querySelectorAll<HTMLElement>('main *')) {
      if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) || !el.getClientRects().length) continue;
      const ground = behind(el);
      const [a, b] = [light(over(read(getComputedStyle(el).color), ground)), light(ground)].sort((x, y) => y - x);
      const ratio = (a + 0.05) / (b + 0.05);
      if (ratio < 4.5) out.push(`contrast ${ratio.toFixed(2)}: ${el.textContent}`);
    }
    return [...new Set(out)];
  });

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
        const writes = page.getByRole('main').getByRole('button', { name: /^(Add a student|Take a payment|Book a lesson|Mark |Completed|No-show:|Cancel:|Dismiss|Open time)/ });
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

test('phone: Mark opens the sheet, and one choice saves', async ({ browser }) => {
  const { page, bad } = await open(browser, 'owner', 375, 'dark');
  await page.getByRole('button', { name: 'Mark Nora Hayes' }).click();
  await page.screenshot({ path: `${OUT}/owner-375-sheet.png` });
  await page.getByRole('button', { name: 'Completed', exact: true }).click();
  await page.getByRole('button', { name: 'Mark completed' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('listitem').filter({ hasText: 'Nora Hayes' })).toContainText('Done');
  await page.getByRole('button', { name: /Alerts$/ }).click();
  await expect(page.getByRole('heading', { name: 'Needs you' })).toBeInViewport();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/owner-375-needs-you.png` });
  expect(bad).toEqual([]);
  await page.context().close();
});
