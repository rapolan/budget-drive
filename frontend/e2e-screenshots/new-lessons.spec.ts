import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';

/**
 * The Lessons calendar (docs/ARCHITECTURE.md §105, TESTING.md §2.143) on a busy
 * fake week, as owner, staff and viewer, light and dark, at five sizes: no
 * refused call, no sideways page scroll, 44px targets, 4.5:1 text. Then the
 * writes: book from an open time, mark, reschedule, cancel.
 *
 * Runs against `npm run local-env` only; E2E_DB_URL must point at
 * bdp_local_test, where new-lessons-busy-week.sql and lessons-list-fill.sql are
 * run first; the Month tests at the end also run lessons-month-fill.sql. WRITES. Once in 15 minutes (--grep "^List" is a run of its own), or after restarting the backend: a second run passes the API's
 * 500 requests per user, and pages stay empty.
 *
 *   npx playwright test -c playwright.new-lessons.config.ts --trace off
 */
const OUT = 'e2e-screenshots/__screenshots__/new-lessons';
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const DB_URL = process.env.E2E_DB_URL || '';
const SIZES = { 320: [320, 640], 375: [375, 812], 390: [390, 844], 768: [768, 1024], 1024: [1024, 768], 1366: [1366, 768], 1920: [1920, 1080] } as const;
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

  await fill('new-lessons-busy-week.sql', 'lessons-list-fill.sql');
});

async function fill(...files: string[]) {
  expect(DB_URL, 'E2E_DB_URL (bdp_local_test only)').toMatch(/\/bdp_local_test$/);
  const { Client } = createRequire(path.resolve(process.cwd(), '../backend/package.json'))('pg');
  const client = new Client({ connectionString: DB_URL });
  await client.connect();
  try {
    for (const file of files) {
      const sql = fs.readFileSync(`e2e-screenshots/${file}`, 'utf8');
      await client.query(sql.replaceAll(":'tenant'", `'${sessions.owner.tenantId}'`));
    }
  } finally {
    await client.end();
  }
}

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
  page.on('pageerror', (e) => bad.push(e.message));
  await page.goto('/lessons');
  return { page, bad };
}

const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(350);
};
const main = (page: Page) => page.getByRole('main');

/** What breaks the look: sideways scroll, small targets, weak text. */
const problems = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('html, main, .frame-main'))
      if (el.scrollWidth > el.clientWidth) out.push(`sideways scroll in ${el.tagName}`);
    for (const el of document.querySelectorAll<HTMLElement>('main button, main input, main a')) {
      // Links inside a line of details, on a laptop only: as tall as the line.
      if (el.matches('dd a')) continue;
      const { width, height } = el.getBoundingClientRect();
      // Week's one-line lessons are the exception: 24px, and apart.
      const line = el.closest('td li, td') && el.closest('table[aria-label^="Lessons, "]');
      // Month's days are as wide as a seventh of the table, whatever that is.
      const day = el.closest('td') && !line;
      if (width && ((width < 43.5 && !day) || height < (line ? 24 : 43.5))) out.push(`small target: ${el.innerText} ${width}x${height}`);
    }
    // A block's state must be readable in full, even on a one-hour lesson.
    for (const el of document.querySelectorAll<HTMLElement>('[data-testid=block-state]'))
      if (el.scrollWidth > el.clientWidth) out.push(`cut off: ${el.textContent}`);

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

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const firstThree = (texts: string[]) => texts.map((t) => t.trim().slice(0, 3));

const viewButton = (page: Page, view: string) => page.getByRole('group', { name: 'View' }).getByRole('button', { name: view, exact: true });
const lessonOn = (page: Page, name: string) => main(page).getByRole('button', { name: new RegExp(`^${name},`) });

for (const scheme of ['light', 'dark'] as const) {
  for (const role of ['owner', 'staff'] as const) {
    test(`${role}, ${scheme}, every view at every size`, async ({ browser }) => {
      for (const size of [375, 768, 1024, 1366, 1920] as const) {
        const { page, bad } = await open(browser, role, size, scheme);
        const views = size < 1024 ? ['Days', 'Month', 'List'] : ['Week', 'Day', 'Month', 'List'];
        for (const view of views) {
          await viewButton(page, view).click();
          await settle(page);
          expect.soft(await problems(page), `${size} ${view}`).toEqual([]);
          await page.screenshot({ path: `${OUT}/${role}-${size}-${view.toLowerCase()}-${scheme}.png` });
          if (view === 'Days') {
            const days = page.getByRole('group', { name: 'Day' }).getByRole('button');
            expect(firstThree(await days.allInnerTexts())).toEqual(DAYS);
            for (const day of await days.all()) expect((await day.boundingBox())!.width, `${size} day button`).toBeGreaterThanOrEqual(44);
          }
          if (view === 'Week') {
            expect(firstThree(await page.getByRole('columnheader').allInnerTexts()).slice(1)).toEqual(DAYS);
          }
          if (view === 'Week' && size >= 1366) {
            const cut = await page.locator('td li span').evaluateAll((spans) => spans.filter((e) => e.getClientRects().length && e.scrollWidth > e.clientWidth).map((e) => e.parentElement!.innerText));
            expect(cut, 'times, names and states in full').toEqual([]);
            await expect(page.locator('td').getByText('Mark', { exact: true }).first()).toBeVisible();
            await expect(page.locator('td').getByText('Now', { exact: true }).first()).toBeVisible();
          }
          if (view === 'Week' && size === 1366) {
            // The number cards take 74px of it (§132), so the last rows can be further down in the card; the page itself never scrolls.
            const down = await page.locator('.frame-main').evaluate((m) => m.scrollHeight - m.clientHeight);
            expect(down, 'a normal week fits without scrolling the page').toBe(0);
            await page.getByRole('rowheader').last().scrollIntoViewIfNeeded();
            await expect(page.getByRole('rowheader').last()).toBeInViewport({ ratio: 1 });
          }
          if (view === 'Day' && size >= 1024) {
            await lessonOn(page, 'Priya Shah').click();
            await page.getByText('smooth stops').waitFor();
            await settle(page);
            if (size >= 1280) expect.soft(await problems(page), `${size} panel`).toEqual([]);
            await page.screenshot({ path: `${OUT}/${role}-${size}-day-panel-${scheme}.png` });
            await page.getByRole('button', { name: 'Close panel' }).click();
          }
        }
        expect(bad, `${size}`).toEqual([]);
        await page.context().close();
      }
    });
  }

  test(`viewer, ${scheme}: sent home, as before, and nothing is refused`, async ({ browser }) => {
    for (const size of [375, 1366, 1920] as const) {
      const { page, bad } = await open(browser, 'viewer', size, scheme);
      await page.getByRole('heading', { name: 'Needs you' }).waitFor();
      await settle(page);
      await expect(page).not.toHaveURL(/lessons/);
      expect(bad).toEqual([]);
      await page.screenshot({ path: `${OUT}/viewer-${size}-${scheme}.png` });
      await page.context().close();
    }
  });
}

test('readable with a very light, a strong and a very dark school color', async ({ browser }) => {
  for (const color of ['#FDE047', '#DC2626', '#1E1B4B']) {
    for (const scheme of ['light', 'dark'] as const) {
      const { page } = await open(browser, 'owner', 1366, scheme, color);
      await lessonOn(page, 'Priya Shah').first().waitFor();
      await settle(page);
      expect.soft(await problems(page), `${color} ${scheme} week`).toEqual([]);
      await page.screenshot({ path: `${OUT}/color-${color.slice(1)}-week-${scheme}.png` });
      await page.getByRole('button', { name: 'Day', exact: true }).click();
      await lessonOn(page, 'Priya Shah').click();
      await settle(page);
      expect.soft(await problems(page), `${color} ${scheme} day`).toEqual([]);
      await page.screenshot({ path: `${OUT}/color-${color.slice(1)}-day-${scheme}.png` });
      await page.context().close();
    }
  }
});

test('the pictures: week, day and phone', async ({ browser }) => {
  const laptop = await open(browser, 'owner', 1366, 'light');
  await laptop.page.getByText('1 open').first().waitFor();
  await settle(laptop.page);
  await laptop.page.screenshot({ path: `${OUT}/render-week.png` });
  await laptop.page.getByRole('button', { name: 'Day', exact: true }).click();
  await lessonOn(laptop.page, 'Priya Shah').click();
  await laptop.page.getByText('smooth stops').waitFor();
  await laptop.page.mouse.move(700, 760);
  await settle(laptop.page);
  await laptop.page.screenshot({ path: `${OUT}/render-day.png` });
  await laptop.page.context().close();
  const phone = await open(browser, 'owner', 390, 'light');
  await phone.page.getByText('Zoe Adams').waitFor();
  await settle(phone.page);
  await phone.page.screenshot({ path: `${OUT}/render-phone.png` });
  await phone.page.context().close();
});

test("next week's Sunday: open times only for the two who work then", async ({ browser }) => {
  const { page, bad } = await open(browser, 'owner', 1366, 'light');
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(page.getByRole('button', { name: /^Sun \d+, 0 lessons/ })).toBeVisible();
  await page.getByRole('button', { name: /open times? for Luis Ortega on Sunday/ }).waitFor();
  await settle(page);
  const sundays = await page.locator('tbody tr').evaluateAll((rows) => rows.map((row) => `${row.children[0].textContent}: ${row.children[1].textContent}`));
  expect(sundays).toEqual(['Dana Kim: ', 'Devon Ashby: ', 'Luis Ortega: +2 open', 'Marcus Webb: +2 open', 'Renee Cole: ']);
  await page.screenshot({ path: `${OUT}/next-week-sunday.png` });
  expect(bad).toEqual([]);
  await page.context().close();
});

test('book from an open time, mark, reschedule and cancel: the calendar follows', async ({ browser }) => {
  const { page, bad } = await open(browser, 'staff', 1366, 'light');
  const shot = (name: string) => page.screenshot({ path: `${OUT}/action-${name}.png` });
  // Every write to a lesson the page sends, so a second one can't hide.
  const sent: string[] = [];
  page.on('request', (r) => /\/lessons(\/[^/]+)?$/.test(new URL(r.url()).pathname) && /POST|PUT/.test(r.method()) && sent.push(r.method()));
  const table = page.getByRole('table', { name: /^Lessons/ });
  const openTimes = table.getByRole('button', { name: /open times? for/ });
  await openTimes.first().waitFor();
  await settle(page);
  await shot('1-before');
  const before = await openTimes.count();

  // Book: the open time carries instructor, day, start and end into the form.
  // The last one is a later day, past the school's 24 hours' notice.
  const label = (await openTimes.last().getAttribute('aria-label'))!;
  const [, instructor] = label.match(/for (.+?) on /)!;
  await openTimes.last().click();
  const form = page.getByRole('dialog', { name: 'Book a lesson' });
  await form.getByRole('searchbox', { name: 'Find a student' }).fill('Joy');
  await shot('2-book-form');
  await form.getByRole('button', { name: /^Joy Lane/ }).click();
  const check = page.getByRole('dialog', { name: 'Book a lesson for Joy Lane' });
  await expect(check).toContainText(instructor);
  await settle(page);
  await shot('3-book-confirm');
  await check.getByRole('button', { name: 'Book without payment' }).dblclick();
  await expect(check.getByRole('heading', { name: 'Lesson booked' })).toBeVisible();
  await check.getByRole('button', { name: 'Done' }).click();
  await expect(check).toHaveCount(0);
  await expect(table.getByRole('button', { name: new RegExp(`^Joy Lane,.*with ${instructor}, upcoming$`) })).toBeVisible();
  await expect(openTimes).toHaveCount(before - 1);
  await settle(page);
  await shot('4-booked');
  expect(sent, 'a double click books once').toEqual(['POST']);

  // Mark, beside the day.
  await page.getByRole('button', { name: 'Day', exact: true }).click();
  await lessonOn(page, 'Priya Shah').click();
  const panel = page.getByRole('region', { name: 'Lesson details' });
  await panel.getByRole('button', { name: 'Completed' }).click();
  await shot('5-mark-dialog');
  await page.getByRole('button', { name: 'Mark completed' }).click();
  await expect(page.getByRole('button', { name: /^Priya Shah, .*, done$/ })).toBeVisible();
  await settle(page);
  await shot('6-marked');

  // Cancel: its time opens up again.
  await lessonOn(page, 'Chloe Park').click();
  await panel.getByRole('button', { name: 'Cancel lesson' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel lesson' }).click();
  await expect(page.getByRole('button', { name: /^Chloe Park, .*, cancelled$/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Open time, 2:45 PM to 4:45 PM, Devon Ashby/ })).toBeVisible();
  await settle(page);
  await shot('7-cancelled');

  // Reschedule: into the first time the form offers.
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  const moving = table.getByRole('button', { name: /^Joy Lane,.*upcoming$/ });
  const from = (await moving.getAttribute('aria-label'))!;
  await moving.click();
  await page.getByRole('dialog', { name: 'Lesson details' }).getByRole('button', { name: /reschedule/i }).click();
  const move = page.getByRole('dialog', { name: 'Move a lesson for Joy Lane' });
  await expect(move.locator('[data-time]').first()).toBeVisible();
  await settle(page);
  await shot('8-reschedule-times');
  // The next week: the first ones offered may be inside the notice period.
  await move.getByRole('button', { name: 'The week after' }).click();
  await settle(page);
  await move.locator('[data-time]').last().click();
  await shot('8b-reschedule-confirm');
  sent.length = 0;
  await move.getByRole('button', { name: 'Move the lesson' }).dblclick();
  await expect(move).toHaveCount(0);
  await settle(page);
  await expect(page.getByRole('button', { name: from })).toHaveCount(0);
  await shot('9-rescheduled');
  expect(sent, 'a double click moves it once').toEqual(['PUT']);
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(table.getByRole('button', { name: /^Joy Lane,.*upcoming$/ })).toBeVisible();
  await settle(page);
  await shot('10-rescheduled-next-week');
  expect(bad).toEqual([]);
  await page.context().close();
});

test('phone: mark a lesson, reach next week and the list', async ({ browser }) => {
  const { page, bad } = await open(browser, 'owner', 375, 'light');
  await page.getByRole('button', { name: 'Mark Nora Hayes' }).click();
  await page.getByRole('button', { name: 'Completed', exact: true }).click();
  await page.screenshot({ path: `${OUT}/action-phone-mark.png` });
  await page.getByRole('button', { name: 'Mark completed' }).click();
  await expect(page.getByRole('listitem').filter({ hasText: 'Nora Hayes' })).toContainText('Done');
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(page.getByText('No lessons this day')).toBeVisible();
  await page.getByRole('button', { name: 'Search lessons' }).click();
  await page.getByRole('textbox', { name: 'Search lessons' }).fill('priya');
  await expect(page.getByText(/^\d+ lessons?$/)).toBeVisible();
  expect(bad).toEqual([]);
  await page.context().close();
});

// Phone, the switch (docs/TESTING.md §2.166).
const PHONES = [320, 375, 768] as const;
/** Where the title, the switch and its buttons are on the screen, to a tenth of a pixel. */
const switchPlace = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('main h1, main [aria-label=View], main [aria-label=View] button')].map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return `${el.textContent}: ${[x, y, width, height].map((n) => n.toFixed(1)).join(' ')}`;
    })
  );
const chosenView = (page: Page) => page.getByRole('group', { name: 'View' }).locator('[aria-pressed=true]');

for (const scheme of ['light', 'dark'] as const) {
  for (const text of [100, 200]) {
    test(`phone switch: one place and the focus in every view, ${scheme}, ${text}% text`, async ({ browser }) => {
      for (const size of PHONES) {
        const { page, bad } = await open(browser, 'owner', size, scheme);
        if (text === 200) {
          await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%'; }));
          await page.reload();
        }
        await expect(chosenView(page)).toHaveText('Days');
        // The rightmost button first: 200% text makes the switch wider than a 320px screen, and the focus brings it in.
        await viewButton(page, 'List').focus();
        await settle(page);
        const place = await switchPlace(page);
        expect(place).toHaveLength(5);
        const shown = (await page.getByRole('group', { name: 'View' }).boundingBox())!;
        for (const button of await page.getByRole('group', { name: 'View' }).getByRole('button').all()) {
          const { width, height } = (await button.boundingBox())!;
          expect(Math.min(width, height), `${size} target`).toBeGreaterThanOrEqual(44);
        }
        expect(shown.y).toBeGreaterThan((await page.getByRole('heading', { level: 1 }).boundingBox())!.y);
        expect(shown.y + shown.height).toBeLessThan((await page.getByTestId('shown-dates').boundingBox())!.y);
        // Month has no number cards above the switch (§132), so there it stands higher, at one place too.
        let inMonth: string[] | undefined;
        for (const view of ['Month', 'List', 'Days', 'List', 'Month', 'Days']) {
          await viewButton(page, view).focus();
          await page.keyboard.press('Enter');
          await expect(chosenView(page)).toHaveText(view);
          if (view === 'Month') inMonth ??= await switchPlace(page);
          const expected = view === 'Month' ? inMonth : place;
          expect.soft(await switchPlace(page), `${size} ${view}, at once`).toEqual(expected);
          await settle(page);
          expect.soft(await switchPlace(page), `${size} ${view}`).toEqual(expected);
          await expect.soft(viewButton(page, view), `${size} ${view}`).toBeFocused();
          // At 200% the row of dates is wider than a phone, as it was before.
          // Seven day buttons of 44px don't fit in 320px either; they are 62px high.
          if (text === 100) expect.soft((await problems(page)).filter((p) => size > 320 || !/^small target: (Sun|Mon|Tue|Wed|Thu|Fri|Sat)\n/.test(p)), `${size} ${view}`).toEqual([]);
          await page.screenshot({ path: `${OUT}/switch-${size}-${view.toLowerCase()}-${scheme}-${text}.png` });
        }
        expect(bad, `${size}`).toEqual([]);
        await page.context().close();
      }
    });
  }
}

test('phone switch: there while the lessons load, and when they could not be loaded', async ({ browser }) => {
  for (const size of PHONES) {
    const { page } = await open(browser, 'owner', size, 'light');
    await settle(page);
    const place = await switchPlace(page);
    expect(place).toHaveLength(5);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/lessons/date-range*', async (route) => {
      await held;
      await route.fulfill({ status: 500, json: { success: false, message: 'no' } });
    });
    await page.reload();
    await page.getByRole('status', { name: 'Loading lessons' }).waitFor();
    expect(await switchPlace(page), `${size} loading`).toEqual(place);
    release();
    await page.getByRole('alert').filter({ hasText: "The lessons didn't load" }).waitFor();
    expect(await switchPlace(page), `${size} failed`).toEqual(place);
    await page.context().close();
  }
});

test('phone switch: Month and back keeps the day, no open times in Days, and Back leaves Lessons', async ({ browser }) => {
  const { page, bad } = await open(browser, 'owner', 375, 'light');
  const asked: string[] = [];
  page.on('request', (r) => /find-slots/.test(r.url()) && asked.push(r.url()));
  // From Home, so that there is a page to go back to.
  await page.goto('/');
  await page.getByRole('link', { name: 'Lessons', exact: true }).click();
  const days = page.getByRole('group', { name: 'Day', exact: true });
  await page.getByRole('button', { name: 'Next week' }).click();
  await days.getByRole('button').nth(3).click();
  const day = (await days.locator('[aria-pressed=true]').getAttribute('aria-label'))!;
  await settle(page);
  expect(asked, 'the days ask for none').toEqual([]);
  await viewButton(page, 'Month').click();
  await expect(page.getByTestId('shown-dates')).toHaveText(new RegExp(`^${day.match(/, (\w+) /)![1]} \\d{4}$`));
  await settle(page);
  expect(asked).toHaveLength(1);
  await viewButton(page, 'List').click();
  await settle(page);
  await viewButton(page, 'Days').click();
  await expect(days.locator('[aria-pressed=true]')).toHaveAttribute('aria-label', day);
  await settle(page);
  expect(asked).toHaveLength(1);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await page.goForward();
  await expect(chosenView(page)).toHaveText('Days');
  expect(bad).toEqual([]);
  await page.context().close();
});

const region = (page: Page) => page.getByRole('region', { name: 'Lessons', exact: true });
const toList = async (page: Page) => {
  await viewButton(page, 'List').click();
  await region(page).getByText('Today and later').waitFor();
  await settle(page);
};

for (const scheme of ['light', 'dark'] as const) {
  test(`List, ${scheme}: every state at every size`, async ({ browser }) => {
    for (const size of [375, 768, 1024, 1366, 1920] as const) {
      const { page, bad } = await open(browser, 'owner', size, scheme);
      const wide = size >= 1024;
      const shot = async (name: string) => {
        await settle(page);
        expect.soft(await problems(page), `${size} ${name}`).toEqual([]);
        await page.screenshot({ path: `${OUT}/list-${size}-${name}-${scheme}.png` });
      };
      await toList(page);
      await expect(page.getByRole('table')).toHaveCount(wide ? 1 : 0);
      const loose = await page.locator('main select').evaluateAll((all) => all.filter((e) => Math.abs(e.getBoundingClientRect().width - e.parentElement!.getBoundingClientRect().width) > 1).length);
      expect.soft(loose, `${size} arrows inside their boxes`).toBe(0);
      await shot('top');

      // The last row and the pager are clear of the floating bar.
      const last = wide ? page.locator('tbody tr').last() : page.getByRole('button', { name: 'Next page' });
      await page.evaluate(() => document.querySelectorAll('html, main, .frame-main').forEach((el) => el.scrollTo(0, 1e6)));
      await settle(page);
      const reached = await last.evaluate((el) => {
        const { x, y, width, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(x + width / 2, y + height - 3));
      });
      expect.soft(reached, `${size} end of the list`).toBe(true);
      await page.screenshot({ path: `${OUT}/list-${size}-end-${scheme}.png` });

      // Turning a page: the view and the focus at the top of the list.
      await page.getByRole('button', { name: 'Next page' }).click();
      await expect(page.getByText(/^51 to 100 of 1,\d{3}$/)).toBeVisible();
      await expect(region(page)).toBeFocused();
      const top = (await region(page).boundingBox())!.y;
      expect.soft(top, `${size} top of the list`).toBeGreaterThanOrEqual(0);
      expect.soft(top, `${size} top of the list`).toBeLessThan(SIZES[size][1] / 2);
      await shot('page-2');

      await page.getByRole('combobox', { name: 'Date' }).selectOption('custom');
      await shot('custom');
      await page.getByRole('textbox', { name: 'Search lessons' }).fill('nobody at all');
      await page.getByText('No lessons match').waitFor();
      await shot('nothing');
      await page.getByRole('button', { name: 'Clear search and filters' }).click();
      await region(page).getByText('Today and later').waitFor();
      expect(bad, `${size}`).toEqual([]);
      await page.context().close();
    }
  });
}

test('List: find an old lesson, open it, come back, mark one', async ({ browser }) => {
  const { page, bad } = await open(browser, 'staff', 1366, 'light');
  const asked: string[] = [];
  page.on('request', (r) => r.url().includes('/lessons/search') && asked.push(new URL(r.url()).searchParams.get('q') ?? ''));
  await toList(page);
  await page.mouse.move(700, 760);
  await page.screenshot({ path: `${OUT}/render-list.png` });
  await page.getByRole('combobox', { name: 'Status' }).selectOption('cancelled');
  await settle(page);
  asked.length = 0;
  await page.getByRole('textbox', { name: 'Search lessons' }).pressSequentially('mia webb', { delay: 40 });
  await expect(region(page).getByRole('button', { name: 'Mia Torres' }).first()).toBeVisible();
  await settle(page);
  expect(asked, 'one request after fast typing').toEqual(['mia webb']);
  const rows = await region(page).locator('tbody tr:has(td)').allInnerTexts();
  expect(rows.length).toBeGreaterThan(0);
  for (const row of rows) expect(row).toMatch(/Mia Torres[^]*Marcus Webb[^]*Cancelled/);
  await page.screenshot({ path: `${OUT}/list-found.png` });

  await region(page).getByRole('button', { name: 'Mia Torres' }).first().press('Enter');
  const panel = page.getByRole('dialog', { name: 'Lesson details' });
  await expect(panel.getByText(/^Booked by /)).toBeVisible();
  await settle(page);
  await page.screenshot({ path: `${OUT}/list-panel.png` });
  await panel.getByRole('button', { name: 'Close panel' }).click();
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Search lessons' })).toHaveValue('mia webb');

  await page.getByRole('button', { name: 'Clear search' }).click();
  await page.getByRole('combobox', { name: 'Status' }).selectOption('any');
  await page.getByRole('combobox', { name: 'Date' }).selectOption('today');
  const mark = region(page).getByRole('button', { name: /^Mark this, / });
  await mark.first().waitFor();
  await settle(page);
  const before = await mark.count();
  await mark.first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Completed', exact: true }).click();
  await page.screenshot({ path: `${OUT}/list-mark.png` });
  await page.getByRole('button', { name: 'Mark completed' }).click();
  await expect(mark).toHaveCount(before - 1);
  await page.screenshot({ path: `${OUT}/list-marked.png` });
  expect(bad).toEqual([]);
  await page.context().close();
});

test('List: the phone picture', async ({ browser }) => {
  const { page } = await open(browser, 'owner', 390, 'light');
  await toList(page);
  await page.screenshot({ path: `${OUT}/render-list-phone.png` });
  await page.context().close();
});

// Month (docs/TESTING.md §2.147). Last, because the three full months would
// change what the tests above count.
test.describe('Month', () => {
  test.beforeAll(() => fill('new-lessons-busy-week.sql', 'lessons-month-fill.sql'));

  const toMonth = async (page: Page) => {
    await viewButton(page, 'Month').click();
    await page.getByRole('table', { name: /^\w+ \d{4}$/ }).waitFor();
    await settle(page);
  };
  /** Where every row is, to see that nothing moves. */
  const places = (page: Page) => page.locator('tbody tr').evaluateAll((rows) => rows.map((row) => Math.round(row.getBoundingClientRect().top)));
  const scrolls = (page: Page) => page.evaluate(() => [document.documentElement, document.querySelector('.frame-main')!].some((el) => el.scrollHeight > el.clientHeight));

  for (const scheme of ['light', 'dark'] as const) {
    test(`Month, ${scheme}, three months at every size`, async ({ browser }) => {
      for (const size of [320, 375, 768, 1024, 1366, 1920] as const) {
        const { page, bad } = await open(browser, 'owner', size, scheme);
        await toMonth(page);
        for (const [i, name] of ['this', 'next', 'last'].entries()) {
          if (i) {
            for (let n = 0; n < i; n += 1) await page.getByRole('button', { name: i === 1 ? 'Next month' : 'Previous month' }).click();
            await settle(page);
          }
          expect.soft(await problems(page), `${size} ${name} month`).toEqual([]);
          const cut = await page.locator('td [data-line]').evaluateAll((all) => all.filter((e) => {
            const [line, cell] = [e.getBoundingClientRect(), e.closest('td')!.getBoundingClientRect()];
            return line.right > cell.right || line.bottom > cell.bottom || e.getClientRects().length > 1;
          }).map((e) => e.closest('td')!.textContent));
          expect.soft(cut, `${size} ${name}: every line inside its day`).toEqual([]);
          expect.soft(await barProblems(page), `${size} ${name} bars`).toEqual([]);
          if (size >= 1366) expect.soft(await scrolls(page), `${size} ${name}: fits without scrolling`).toBe(false);
          await page.screenshot({ path: `${OUT}/month-${size}-${name}-${scheme}.png`, fullPage: true });
        }
        expect(bad, `${size}`).toEqual([]);
        await page.context().close();
      }
    });
  }

  test('Month: nothing moves when the open times arrive, and Week counts the same', async ({ browser }) => {
    for (const size of [1024, 1366] as const) {
      const { page, bad } = await open(browser, 'staff', size, 'light');
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route('**/find-slots', async (route) => {
        await held;
        await route.continue();
      });
      await page.getByRole('button', { name: 'Month', exact: true }).click();
      await page.getByRole('table', { name: /^\w+ \d{4}$/ }).waitFor();
      await page.waitForTimeout(500);
      await expect(page.getByText(/^\d+ open$/)).toHaveCount(0);
      const before = await places(page);
      release();
      await page.getByText(/^\d+ open$/).first().waitFor();
      await settle(page);
      expect(await places(page)).toEqual(before);

      const openOn = async (cells: string[]) => cells.map((text) => [...text.matchAll(/(\d+) open/g)].reduce((sum, m) => sum + Number(m[1]), 0));
      const row = page.locator('tbody tr').filter({ has: page.locator('[aria-current=date]') });
      const inMonth = await openOn(await row.locator('td').allInnerTexts());
      await page.getByRole('button', { name: 'Week', exact: true }).click();
      await settle(page);
      const inWeek = await page.locator('tbody tr').evaluateAll((rows) => Array.from({ length: 7 }, (_, d) => rows.map((r) => (r.children[d + 1] as HTMLElement).innerText).join(' ')));
      expect(await openOn(inWeek)).toEqual(inMonth);
      expect(inMonth.some((n) => n > 0)).toBe(true);
      expect(bad).toEqual([]);
      await page.context().close();
    }
  });

  test('Month: a day and back, the filter, and a lesson panel that is solid', async ({ browser }) => {
    for (const scheme of ['light', 'dark'] as const) {
      const { page, bad } = await open(browser, 'owner', 1366, scheme);
      await toMonth(page);
      const name = await page.getByTestId('shown-dates').innerText();
      await page.locator('td button').last().click();
      await expect(page.getByRole('button', { name: 'Day', exact: true })).toHaveAttribute('aria-pressed', 'true');
      await page.getByRole('button', { name: 'Month', exact: true }).click();
      await expect(page.getByTestId('shown-dates')).toHaveText(name);
      const texts = () => page.locator('td').allInnerTexts();
      const everyone = await texts();
      await page.getByRole('combobox', { name: 'Instructor' }).selectOption({ label: 'Luis Ortega' });
      await settle(page);
      expect(await texts()).not.toEqual(everyone);
      await page.screenshot({ path: `${OUT}/month-filter-${scheme}.png` });
      await page.getByRole('combobox', { name: 'Instructor' }).selectOption({ label: 'All instructors' });
      await page.getByRole('button', { name: 'Week', exact: true }).click();
      await lessonOn(page, 'Priya Shah').first().click();
      const panel = page.getByRole('dialog', { name: 'Lesson details' });
      await panel.getByRole('button', { name: 'Close panel' }).waitFor();
      await settle(page);
      const ground = await panel.locator('.overflow-y-auto').evaluate((el) => getComputedStyle(el).backgroundColor);
      expect(ground).toMatch(/^rgb\(/);
      await page.screenshot({ path: `${OUT}/panel-${scheme}.png` });
      expect(bad).toEqual([]);
      await page.context().close();
    }
  });

  /** Lessons and open times of one's own, answered in place of the server's: `counts` from `first` on, `open` from `today` on. */
  async function pretend(page: Page, { first, today, counts, open: free, unmarked = {} }: { first: string; today: string; counts: number[]; open: number[]; unmarked?: Record<string, number> }) {
    await toMonth(page);
    const id = await page.locator('select[aria-label=Instructor] option').nth(1).getAttribute('value');
    const dates = counts.map((_, i) => new Date(Date.parse(`${first}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));
    const lessons = dates.flatMap((date, d) => Array.from({ length: counts[d] }, (_, n) => ({
      id: `${date}-${n}`, studentId: 's', studentName: 'A B', instructorId: id, date, startTime: n % 2 && date === today ? '19:00:00' : '06:00:00', endTime: n % 2 && date === today ? '20:00:00' : '07:00:00',
      status: date > today || (n % 2 && date === today) ? 'scheduled' : n / (date === today ? 2 : 1) < (unmarked[date] ?? 0) ? 'scheduled' : 'completed',
    })));
    const slots = free.flatMap((n, d) => Array.from({ length: n }, () => ({ instructorId: id, date: dates[dates.indexOf(today) + d], startTimeLocal: '15:00', endTimeLocal: '17:00' })));
    await page.route('**/lessons/date-range*', (route) => route.fulfill({ json: { success: true, data: lessons } }));
    await page.route('**/find-slots', (route) => route.fulfill({ json: { success: true, data: slots } }));
    await page.context().route('**/tenant/settings', async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.data.onboardingCompletedAt ??= '2026-01-01T00:00:00.000Z';
      Object.assign(body.data.tenantNow ?? body.tenantNow, { today, currentTime: '13:15' });
      await route.fulfill({ response, json: body });
    });
    await page.reload();
    await page.getByRole('table', { name: /^\w+ \d{4}$/ }).waitFor();
    await page.locator('td [data-level]').first().waitFor();
    await settle(page);
  }
  // The numbers of the approved picture.
  const PICTURE = {
    first: '2026-12-27', today: '2027-01-14', unmarked: { '2027-01-09': 1, '2027-01-14': 3 },
    counts: [2, 16, 16, 14, 16, 0, 9, 3, 15, 15, 13, 18, 16, 8, 4, 17, 17, 17, 18, 17, 14, 4, 14, 20, 12, 17, 20, 5, 1, 12, 17, 12, 10, 9, 2, 0, 10, 8, 10, 8, 7, 1],
    open: [2, 3, 0, 0, 6, 0, 8, 3, 0, 9, 3, 8, 3, 8, 10, 11, 12, 0, 10, 12, 10, 12, 13, 13],
  };
  const FOUR = { first: '2026-02-01', today: '2026-02-10', counts: PICTURE.counts.slice(7, 35), open: PICTURE.open.slice(0, 19) };
  const FIVE = { first: '2027-02-28', today: '2027-03-10', counts: PICTURE.counts.slice(7), open: PICTURE.open };

  /** The bars: at least 3:1 on their day, inside it, and only a full one without a gap. */
  const barProblems = (page: Page) =>
    page.evaluate(() => {
      const read = (color: string) => { const [r, g, b, a = 1] = color.match(/[\d.]+/g)!.map(Number); return [r, g, b, a]; };
      const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3])).concat(1);
      const behind = (el: Element): number[] => { const own = read(getComputedStyle(el).backgroundColor); return own[3] === 1 ? own : over(own, behind(el.parentElement!)); };
      const light = (c: number[]) => { const [r, g, b] = c.slice(0, 3).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const out: string[] = [];
      let least = 99;
      for (const track of document.querySelectorAll<HTMLElement>('td [data-level]')) {
        const [cell, fill] = [track.closest('td')!, track.firstElementChild!];
        const [t, f, c] = [track, fill, cell].map((e) => e.getBoundingClientRect());
        const [x, y] = [light(behind(fill)), light(behind(cell))].sort((a, b) => b - a);
        least = Math.min(least, (x + 0.05) / (y + 0.05));
        const say = (what: string) => out.push(`${cell.textContent}: ${what}`);
        if (t.left < c.left || t.right > c.right || t.bottom > c.bottom || t.height < 4) say('not inside its day');
        if (f.width < 4) say(`only ${f.width}px of color`);
        const gap = t.right - f.right;
        if (track.dataset.level === 'full' ? gap > 0.5 : gap < 4) say(`${track.dataset.level} with a gap of ${gap}px`);
      }
      if (least < 3) out.push(`contrast ${least.toFixed(2)}`);
      return out;
    });
  /** Nothing in a day over anything else in it, or over its edge. */
  const crowded = (page: Page, over = 0.5) =>
    page.locator('td').evaluateAll((cells, over) => cells.filter((cell) => {
      const edge = cell.getBoundingClientRect();
      const parts = [...cell.querySelectorAll('[data-line], [data-level]')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
      return parts.some((r, i) => r.bottom > edge.bottom + over || r.right > edge.right + over || r.left < edge.left - over
        || parts.slice(i + 1).some((o) => r.bottom > o.top + 1 && o.bottom > r.top + 1 && r.right > o.left + 1 && o.right > r.left + 1));
    }).map((cell) => cell.textContent), over);

  for (const scheme of ['light', 'dark'] as const) {
    test(`Month: how full, four to six weeks at every size, ${scheme}`, async ({ browser }) => {
      test.setTimeout(240_000);
      for (const size of [320, 375, 768, 1024, 1366, 1920] as const) {
        for (const [weeks, month] of [[6, PICTURE], [5, FIVE], [4, FOUR]] as const) {
          const { page } = await open(browser, 'owner', size, scheme);
          await pretend(page, month);
          const at = `${size}, ${weeks} weeks, ${scheme}`;
          expect(await page.locator('tbody tr').count()).toBe(weeks);
          expect.soft(await problems(page), at).toEqual([]);
          expect.soft(await barProblems(page), at).toEqual([]);
          expect.soft(await crowded(page), at).toEqual([]);
          if (size >= 1366) expect.soft(await scrolls(page), `${at}: fits without scrolling`).toBe(false);
          await page.screenshot({ path: `${OUT}/full-${size}-${weeks}-${scheme}.png`, fullPage: true });
          if (weeks === 6) {
            await page.addStyleTag({ content: 'html { filter: grayscale(1) }' });
            await page.screenshot({ path: `${OUT}/full-${size}-gray-${scheme}.png`, fullPage: true });
          }
          await page.context().close();
        }
      }
    });
  }

  test('Month: how full, with 200% text', async ({ browser }) => {
    for (const size of [320, 375, 768, 1024, 1366, 1920] as const) {
      const { page } = await open(browser, 'owner', size, 'light');
      await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = '200%'; }));
      await pretend(page, PICTURE);
      expect.soft(await barProblems(page), `${size}`).toEqual([]);
      // "No lessons" alone is a few px wider than a day of a 1024px screen.
      expect.soft(await crowded(page, 8), `${size}`).toEqual([]);
      await page.screenshot({ path: `${OUT}/full-${size}-text200.png`, fullPage: true });
      await page.context().close();
    }
  });

  test("Month: the bars on today's tint of a very light, a strong and a very dark school color", async ({ browser }) => {
    for (const color of ['#FDE047', '#DC2626', '#1E1B4B']) {
      for (const scheme of ['light', 'dark'] as const) {
        const { page } = await open(browser, 'owner', 1366, scheme, color);
        await toMonth(page);
        await page.locator('td [data-level]').first().waitFor();
        expect.soft(await barProblems(page), `${color} ${scheme}`).toEqual([]);
        await page.context().close();
      }
    }
  });

  test('Month: on a phone the calendar comes first, and no day moves when the bars come', async ({ browser }) => {
    const { page, bad } = await open(browser, 'owner', 375, 'light');
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    await page.route('**/find-slots', async (route) => {
      asked += 1;
      await held;
      await route.continue();
    });
    await page.waitForTimeout(500);
    expect(asked, 'the days ask for none').toBe(0);
    await viewButton(page, 'Month').click();
    await page.getByRole('table', { name: /^\w+ \d{4}$/ }).waitFor();
    await page.waitForTimeout(300);
    expect(await page.locator('[data-level]').count()).toBe(0);
    const before = await places(page);
    release();
    await page.locator('td [data-level]').first().waitFor();
    await settle(page);
    expect(await places(page)).toEqual(before);
    expect(asked).toBe(1);
    expect(bad).toEqual([]);
    await page.context().close();
  });

  test('Month: the pictures', async ({ browser }) => {
    for (const [size, scheme] of [[1366, 'light'], [390, 'light'], [1366, 'dark'], [390, 'dark']] as const) {
      const { page } = await open(browser, 'owner', size, scheme);
      await pretend(page, PICTURE);
      expect.soft(await problems(page), `${size} ${scheme}`).toEqual([]);
      await page.screenshot({ path: `${OUT}/render-month-${size}-${scheme}.png` });
      await page.context().close();
    }
  });
});
