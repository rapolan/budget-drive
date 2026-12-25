import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { problems } from './lookProblems';

/**
 * Home below 1024px (docs/ARCHITECTURE.md §104, TESTING.md §2.148): a busy fake
 * day of 18 lessons in the morning, at midday and in the evening, and an empty
 * one, at five widths, light and dark. No refused call, no sideways scroll, 44px
 * targets, 4.5:1 text, nothing cut off. Then large text, the search, marking one
 * after another, Back, and coming back to the same place.
 *
 * Runs against `npm run local-env` only; E2E_DB_URL must point at
 * bdp_local_test. WRITES, and passes the API's 500 requests per user: start
 * local-env with RATE_LIMIT_MAX_REQUESTS=100000.
 *
 *   npx playwright test -c playwright.home-phone.config.ts --trace off
 */
const OUT = 'e2e-screenshots/__screenshots__/home-phone';
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const DB_URL = process.env.E2E_DB_URL || '';
const SIZES = [[320, 640], [375, 812], [390, 844], [430, 932], [768, 1024]] as const;
const ROLES = ['owner', 'staff', 'viewer'] as const;
type Role = (typeof ROLES)[number];
type Scheme = 'light' | 'dark';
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
});

/** The pictures' day, with the school's clock at `hour`; then `more`. */
async function theDay(hour: number, more = '') {
  expect(DB_URL, 'E2E_DB_URL (bdp_local_test only)').toMatch(/\/bdp_local_test$/);
  const { Client } = createRequire(path.resolve(process.cwd(), '../backend/package.json'))('pg');
  const client = new Client({ connectionString: DB_URL });
  await client.connect();
  try {
    for (const file of ['new-lessons-busy-week.sql', 'new-home-busy-day.sql']) {
      const sql = fs.readFileSync(`e2e-screenshots/${file}`, 'utf8').replace('select 13 -', `select ${hour} -`);
      await client.query(sql.replaceAll(":'tenant'", `'${sessions.owner.tenantId}'`));
    }
    if (more) await client.query(more.replaceAll(":'tenant'", `'${sessions.owner.tenantId}'`));
  } finally {
    await client.end();
  }
}
const TODAY = `(select (now() at time zone timezone)::date from tenant_settings where tenant_id=:'tenant')`;
const NOW = `(select (now() at time zone timezone)::time from tenant_settings where tenant_id=:'tenant')`;
const MORNING = `update lessons set status='scheduled' where tenant_id=:'tenant' and date=${TODAY} and end_time>${NOW};`;
const EVENING = `update lessons set status='completed' where tenant_id=:'tenant' and date=${TODAY} and end_time<='14:30';`;
/** Three more to mark, from days before; six in all at midday. */
const OLDER = `update lessons set status='scheduled' where id in (select id from lessons where tenant_id=:'tenant' and date<${TODAY} and date>${TODAY}-7 and status='completed' order by date desc, start_time limit 3);`;
const EMPTY = `delete from lessons where tenant_id=:'tenant' and date=${TODAY};`;

async function open(browser: Browser, { role = 'owner' as Role, size = [390, 844] as readonly [number, number], scheme = 'light' as Scheme, text = 1 } = {}) {
  const context = await browser.newContext({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 2, colorScheme: scheme });
  await context.addInitScript(
    ({ token, tenantId, zoom }) => {
      localStorage.setItem('auth_token', token);
      localStorage.setItem('tenant_id', tenantId);
      if (zoom !== 1) document.addEventListener('DOMContentLoaded', () => (document.documentElement.style.fontSize = `${zoom * 100}%`));
    },
    { ...sessions[role], zoom: text }
  );
  // The fake school never finished the setup wizard; answered on the way to the page.
  await context.route('**/tenant/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    if (body.data) body.data.onboardingCompletedAt ??= '2026-01-01T00:00:00.000Z';
    await route.fulfill({ response, json: body });
  });
  const page = await context.newPage();
  const bad: string[] = [];
  page.on('response', (r) => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`));
  page.on('request', (r) => /period-summary|availability/.test(r.url()) && bad.push(`not needed: ${r.url()}`));
  page.on('pageerror', (e) => bad.push(e.message));
  await page.goto('/');
  await page.getByRole('heading', { name: 'To do' }).waitFor();
  await settle(page);
  return { page, bad };
}
const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(450);
};
const height = (page: Page) => page.evaluate(() => document.querySelector('main')!.scrollHeight);
/** The whole page in one picture: the window is made as high as it is. */
async function picture(page: Page, name: string) {
  const { width, height: before } = page.viewportSize()!;
  await page.setViewportSize({ width, height: Math.max(before, await height(page)) });
  await page.waitForTimeout(100);
  await page.screenshot({ path: `${OUT}/${name}.png` });
  await page.setViewportSize({ width, height: before });
}
/** Words that don't fit in what holds them. */
const cutOff = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main section span, main section p, main section h2, main button, [role=dialog] p, [role=dialog] h2, [role=dialog] button')]
      .filter((el) => el.clientWidth > 1 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')
      .map((el) => el.innerText)
  );
const openAll = async (page: Page) => {
  for (const name of [/^Next at/, /^Later/, /^Earlier/, / more$/]) {
    const button = page.getByRole('button', { name });
    if (await button.count()) await button.click();
  }
};

for (const [when, hour, more] of [['morning', 9, MORNING], ['midday', 13, OLDER], ['evening', 18, EVENING], ['empty', 13, EMPTY]] as const) {
  test(`${when}, at every width, light and dark`, async ({ browser }) => {
    await theDay(hour, more);
    for (const scheme of ['light', 'dark'] as const) {
      for (const size of SIZES) {
        const at = `${when}-${size[0]}-${scheme}`;
        const { page, bad } = await open(browser, { size, scheme });
        expect(await problems(page), at).toEqual([]);
        expect(await cutOff(page), at).toEqual([]);
        if (size[0] === 390 && when !== 'empty') {
          // The bar starts 84px above the bottom.
          for (const row of [page.getByRole('list', { name: /^(Now|Next)$/ }), page.getByRole('region', { name: 'To do' }).getByRole('listitem').nth(1)]) {
            const box = (await row.boundingBox())!;
            expect(box.y + box.height, at).toBeLessThanOrEqual(844 - 84);
          }
        }
        console.log(at, 'height', await height(page));
        await picture(page, at);
        await openAll(page);
        expect(await problems(page), `${at} open`).toEqual([]);
        expect(await cutOff(page), `${at} open`).toEqual([]);
        await picture(page, `${at}-open`);
        // The last line is clear of the bar.
        await page.evaluate(() => document.querySelector('main')!.scrollTo(0, 99999));
        const last = (await page.locator('main .page-card').last().boundingBox())!;
        const bar = (await page.locator('.frame-bar').boundingBox())!;
        expect(last.y + last.height, at).toBeLessThanOrEqual(bar.y);
        expect(bad, at).toEqual([]);
        await page.context().close();
      }
    }
  });
}

test('large text and long names: wrapped, one tile per row, never cut off', async ({ browser }) => {
  await theDay(13, `update students set full_name='Maximiliana Featherstonehaugh-Cholmondeley' where tenant_id=:'tenant' and full_name='Omar Reed';`);
  try {
    for (const [size, text] of [[[320, 640], 1], [[320, 640], 2], [[390, 844], 1.5], [[390, 844], 1]] as const) {
      const { page, bad } = await open(browser, { size, text });
      const at = `long-${size[0]}-${text}`;
      expect(await problems(page), at).toEqual([]);
      expect(await cutOff(page), at).toEqual([]);
      await openAll(page);
      expect(await problems(page), `${at} open`).toEqual([]);
      expect(await cutOff(page), `${at} open`).toEqual([]);
      // Never one letter to a line.
      const names = page.getByRole('list', { name: 'Earlier' }).locator('span.block');
      for (const name of await names.all()) expect((await name.boundingBox())!.width, at).toBeGreaterThan(90 * text);
      await picture(page, at);
      expect(bad).toEqual([]);
      await page.context().close();
    }
  } finally {
    await theDay(13, `update students set full_name='Omar Reed' where tenant_id=:'tenant' and full_name like 'Maximiliana%';`);
  }
});

test('staff and viewer', async ({ browser }) => {
  for (const role of ['staff', 'viewer'] as const) {
    const { page, bad } = await open(browser, { role });
    expect(await problems(page), role).toEqual([]);
    const writes = page.getByRole('main').getByRole('button', { name: /^(Find a student|Take payment|Mark \d|Dismiss)/ });
    if (role === 'viewer') await expect(writes).toHaveCount(0);
    else expect(await writes.count()).toBeGreaterThan(2);
    await picture(page, role);
    expect(bad, role).toEqual([]);
    await page.context().close();
  }
});

test('the search fills the screen, and stays usable above the keyboard', async ({ browser }) => {
  for (const scheme of ['light', 'dark'] as const) {
    const { page, bad } = await open(browser, { role: 'staff', scheme });
    await page.getByRole('button', { name: 'Find a student' }).click();
    const box = page.getByRole('combobox', { name: 'Find a student' });
    await expect(box).toBeFocused();
    await box.fill('foster');
    await expect(page.getByRole('option', { name: /Eli Foster/ })).toBeVisible();
    // A keyboard of 336px, the way an iPhone reports it.
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport, 'height', { configurable: true, value: 844 - 336 });
      viewport.dispatchEvent(new Event('resize'));
    });
    const dialog = page.getByRole('dialog', { name: 'Find a student' });
    await expect.poll(async () => (await dialog.boundingBox())!.height).toBe(508);
    const add = (await page.getByRole('button', { name: 'Add a student' }).boundingBox())!;
    expect(add.y + add.height).toBeLessThanOrEqual(508);
    await page.screenshot({ path: `${OUT}/search-${scheme}.png` });
    await page.getByRole('option', { name: /Eli Foster/ }).click();
    await expect(page).toHaveURL(/\/students$/);
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'To do' })).toBeVisible();
    await expect(dialog).toHaveCount(0);
    expect(bad).toEqual([]);
    await page.context().close();
  }
});

test('Back brings the same place, with the same lines open', async ({ browser }) => {
  const { page } = await open(browser);
  await page.getByRole('button', { name: /^Earlier/ }).click();
  await page.evaluate(() => (document.querySelector('main')!.scrollTop = 260));
  await page.getByRole('button', { name: /^Permit expiring/ }).click();
  await expect(page).toHaveURL(/\/students$/);
  await settle(page);
  await page.goBack();
  await expect(page.getByRole('button', { name: /^Earlier/ })).toHaveAttribute('aria-expanded', 'true');
  expect(await page.evaluate(() => document.querySelector('main')!.scrollTop)).toBe(260);
  await page.context().close();
});

test('marking six, one after another', async ({ browser }) => {
  await theDay(13, OLDER);
  const { page, bad } = await open(browser);
  const region = page.getByRole('region', { name: 'To do' });
  await region.getByRole('button', { name: 'Mark 6 lessons' }).click();
  const panel = page.getByRole('dialog', { name: 'Mark lessons' });
  await settle(page);
  const problemsIn = () => page.evaluate(() => {
    const box = document.querySelector('[role=dialog]')!;
    return [...box.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().height < 43.5).map((b) => b.innerText).concat(box.scrollWidth > box.clientWidth ? ['sideways'] : []);
  });
  expect(await problemsIn()).toEqual([]);
  const place = async () => (await panel.getByRole('button', { name: 'Completed' }).boundingBox())!.y;
  const y = await place();

  // A real double tap marks nothing.
  await panel.getByRole('button', { name: 'Completed' }).dblclick();
  await expect(panel.getByRole('heading', { name: 'Mark as completed?' })).toBeVisible();
  expect(await panel.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await settle(page);
  await page.screenshot({ path: `${OUT}/mark-confirm-light.png` });
  await panel.getByRole('button', { name: 'Mark completed' }).dblclick();
  await expect(panel).toContainText('2 of 6');
  await settle(page);
  await page.screenshot({ path: `${OUT}/mark-light.png` });
  expect(await place()).toBe(y);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/mark-dark.png` });
  await page.emulateMedia({ colorScheme: 'light' });

  await panel.getByRole('button', { name: 'Skip for now' }).click();
  await expect(panel).toContainText('3 of 6');
  await page.waitForTimeout(450);
  await panel.getByRole('button', { name: 'No-show' }).click();
  await page.waitForTimeout(450);
  await expect(panel).toContainText(/no-show fee/);
  await page.screenshot({ path: `${OUT}/mark-no-show.png` });

  // The phone's Back closes it, on Home.
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  await expect(region.getByRole('button', { name: 'Mark 5 lessons' })).toBeFocused();

  await region.getByRole('button', { name: 'Mark 5 lessons' }).click();
  for (let left = 5; left > 0; left -= 1) {
    await page.waitForTimeout(450);
    await panel.getByRole('button', { name: 'Completed' }).click();
    await page.waitForTimeout(450);
    await panel.getByRole('button', { name: 'Mark completed' }).click();
    await expect(panel).toContainText(left > 1 ? `${7 - left} of 5` : 'All done');
  }
  await page.waitForTimeout(450);
  await page.screenshot({ path: `${OUT}/mark-all-done.png` });
  await panel.getByRole('button', { name: 'Close' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'To do' })).toBeFocused();
  await expect(region.getByText(/to mark/)).toHaveCount(0);
  expect(bad).toEqual([]);
  await page.context().close();
});

test('the marking panel on a low screen, and without motion', async ({ browser }) => {
  await theDay(13, OLDER);
  const { page } = await open(browser, { size: [640, 340] });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Mark 6 lessons' }).click();
  const panel = page.getByRole('dialog', { name: 'Mark lessons' });
  expect(await panel.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
  expect(await panel.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await panel.getByRole('button', { name: 'Skip for now' }).scrollIntoViewIfNeeded();
  await expect(panel.getByRole('button', { name: 'Skip for now' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: `${OUT}/mark-low.png` });
  await page.context().close();
});
