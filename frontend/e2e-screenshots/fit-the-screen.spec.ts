import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { pressTime } from './whoTeaches';

/**
 * "Fit the screen" (docs/ARCHITECTURE.md §131, TESTING.md §2.173) in a real
 * browser, by measured positions: a calendar ends inside the screen with no empty
 * space under it, lists scroll, and the main button is always in view. Each size
 * with the TEST bar and without it.
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000.
 * The calendars and Home get their lessons, open times, instructors and clock from
 * here, on their way to the page; the booking window uses the local data, after
 * booking-several-fill.sql. Writes nothing.
 *   psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/booking-several-fill.sql
 *   npx playwright test -c playwright.fit-the-screen.config.ts --trace off
 * E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
const LAPTOPS = [[1280, 593], [1366, 641], [1440, 789], [1536, 730], [1920, 945], [2560, 1300], [1024, 768]] as const;
const PHONES = [[375, 667], [390, 664], [420, 912], [768, 1024]] as const;
/** What the page keeps free beside and under a calendar. */
const PADDING = 24;
/** The line "No lessons this month", under the card. */
const NONE_LINE = 28;

const people = (many: number) => Array.from({ length: many }, (_, i) => ({ id: `i${i}`, fullName: `Test Teacher${String(i + 1).padStart(2, '0')}`, status: 'active' }));
interface School { today: string; many?: number; perDay?: number; toMark?: number; free?: number }
const add = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
const START = ['08:00', '10:15', '12:30', '14:45'];
const END = ['10:00', '12:15', '14:30', '16:45'];
/** The first `perDay` of the times on a day are lessons and the next `free` are open. The last days before today are still to mark. */
function lessonsOn(day: string, { today, many = 5, perDay = 0, toMark = 2 }: School) {
  return Array.from({ length: Math.min(perDay, many * 4) }, (_, n) => ({
    id: `l-${day}-${n}`, tenantId: 't', studentId: `s${n}`, studentName: `Test Student${n}`, instructorId: `i${n % many}`, instructorName: `Test Teacher${String((n % many) + 1).padStart(2, '0')}`,
    enrollmentId: `e${n}`, vehicleId: null, date: day, startTime: `${START[Math.floor(n / many)]}:00`, endTime: `${END[Math.floor(n / many)]}:00`, duration: '120.00', cost: '150.00',
    lessonType: 'behind_wheel', lessonNumber: 1, pickupAddress: '1 Test St, Testville, CA 90001', status: day >= today || (day >= add(today, -6) && n < toMark) ? 'scheduled' : 'completed',
    notes: null, cancelReason: null, instructorNote: null,
  }));
}

let session: { token: string; tenantId: string };
test.beforeAll(async ({ request }) => {
  const { logins } = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json'), 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const { email, password } = logins.find((l) => l.role === 'owner')!;
  session = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
});

interface Look { size: readonly [number, number]; bar?: boolean; scheme?: 'light' | 'dark'; text?: number; clock?: boolean; school?: School; holdOpen?: Promise<void> }
async function newPage(browser: Browser, { size, bar = false, scheme = 'light', text = 100, clock = false, school, holdOpen }: Look) {
  const phone = size[0] < 1024;
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, colorScheme: scheme, hasTouch: phone, isMobile: phone, reducedMotion: 'reduce', deviceScaleFactor: SHOTS ? 2 : 1 });
  await page.addInitScript(([token, tenantId, percent]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    if (percent !== '100') document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${percent}%`; });
  }, [session.token, session.tenantId, String(text)]);
  // The TEST bar is there in a staging build: its answer is changed on the way to the page.
  if (bar) {
    await page.route(/\/src\/config\/appEnv\.ts/, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/(function isStagingBuild\(\)[^{]*\{)/, '$1 return true;') });
    });
  }
  // The strip of the clock and the line at the bottom, of an app opened from an iPhone's home screen.
  if (clock) await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });
  await page.route('**/api/v1/tenant/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    body.data.onboardingCompletedAt ??= '2026-01-01T00:00:00.000Z';
    // Classroom has a page only when the school turned it on.
    body.data.enableDriverEducation = true;
    if (school) (body.data.tenantNow ? body.data : body).tenantNow = { ...(body.data.tenantNow ?? body.tenantNow), today: school.today, tomorrow: add(school.today, 1), currentTime: '13:15' };
    await route.fulfill({ response, json: body });
  });
  if (school) {
    const answer = (glob: string | RegExp, data: (url: URL, body: string) => unknown, wait?: Promise<void>) =>
      page.route(glob, async (route) => {
        if (route.request().method() === 'OPTIONS') return route.continue();
        await wait;
        await route.fulfill({ json: { success: true, data: data(new URL(route.request().url()), route.request().postData() ?? '{}') }, headers: { 'access-control-allow-origin': '*' } });
      });
    const days = (from: string, to: string) => { const all: string[] = []; for (let d = from; d <= to; d = add(d, 1)) all.push(d); return all; };
    const { many = 5, free = 4, perDay = 0 } = school;
    await answer(/\/lessons\/date-range\?/, (url) => days(url.searchParams.get('startDate')!, url.searchParams.get('endDate')!).flatMap((d) => lessonsOn(d, school)));
    await answer(/\/api\/v1\/lessons\?/, () => days(add(school.today, -14), add(school.today, 14)).flatMap((d) => lessonsOn(d, school)));
    await answer(/\/api\/v1\/instructors$/, () => people(many));
    await answer(/\/availability\/all/, () => people(many).flatMap((i) => [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ id: `${i.id}${dayOfWeek}`, instructorId: i.id, dayOfWeek, startTime: '08:00:00', endTime: '17:00:00', isActive: true }))));
    await answer(/\/availability\/instructor\//, () => []);
    await answer(/\/availability\/find-slots$/, (_url, body) => {
      const { startDate, endDate } = JSON.parse(body) as { startDate: string; endDate: string };
      return days(startDate.slice(0, 10), endDate.slice(0, 10)).filter((d) => d > school.today && new Date(`${d}T00:00:00Z`).getUTCDay() !== 0).flatMap((d) =>
        Array.from({ length: Math.min(free, many * 4 - perDay) }, (_, at) => at + perDay).map((n) => ({ instructorId: `i${n % many}`, date: d, startTimeLocal: START[Math.floor(n / many)], endTimeLocal: END[Math.floor(n / many)], duration: 120, available: true }))
      );
    }, holdOpen);
  }
  return page;
}
const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(200);
};
async function calendar(browser: Browser, view: 'Month' | 'Week' | 'Day' | 'List', look: Look) {
  const page = await newPage(browser, look);
  await page.goto('/lessons');
  await page.getByRole('button', { name: view, exact: true }).click();
  if (view === 'Month') await expect(page.getByRole('main').getByRole('table')).toBeVisible();
  if (!look.holdOpen) await settle(page);
  return page;
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
/** How far <main> can scroll, down and sideways. */
const scrolls = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main')!;
    return { down: main.scrollHeight - main.clientHeight, side: Math.max(main.scrollWidth - main.clientWidth, document.documentElement.scrollWidth - innerWidth) };
  });
const STILL = { down: 0, side: 0 };
const nextSize = async (page: Page, [width, height]: readonly [number, number]) => {
  await page.setViewportSize({ width, height });
  await page.waitForTimeout(150);
};

/** The month as it is on the screen. */
const monthLook = (page: Page) =>
  page.evaluate(() => {
    const table = document.querySelector('main table')!;
    const card = table.closest('.page-card')!.getBoundingClientRect();
    const box = (el: Element) => el.getBoundingClientRect();
    const days = [...table.querySelectorAll('tbody button')];
    const wrong: string[] = [];
    for (const day of days) {
      const cell = box(day.closest('td')!);
      const name = day.getAttribute('aria-label')!.split(',')[1];
      const parts = [...day.querySelectorAll('[data-line], [data-level], span[class*="h-[5px]"]')].filter((e) => box(e).width > 0 && box(e).height > 0);
      for (const part of parts) {
        const at = box(part);
        if (at.bottom > cell.bottom + 0.5 || at.top < cell.top - 0.5 || at.right > cell.right + 0.5 || at.left < cell.left - 0.5) wrong.push(`${name}: "${part.textContent}" sticks out`);
      }
      const lines = [...day.querySelectorAll('[data-line]')].map(box);
      lines.forEach((a, i) => lines.slice(i + 1).forEach((b) => { if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 1.5 && b.top < a.bottom - 1.5) wrong.push(`${name}: words over each other`); }));
    }
    /** The lines of a day, from the top down. Two that start at one height are one. */
    const forms = days.map((day) => new Set([...day.querySelectorAll('[data-line]')].slice(0, 2).map((l) => Math.round(box(l).left - box(day).left))).size);
    return {
      below: Math.round(innerHeight - card.bottom),
      right: Math.round(document.documentElement.clientWidth - card.right),
      rows: [...table.querySelectorAll('tbody tr')].map((r) => Math.round(box(r).height)),
      inside: Math.round(card.bottom - box(table).bottom),
      form: table.querySelector('tbody')!.getAttribute('data-form'),
      forms: new Set(forms).size,
      sizes: Object.fromEntries([['number', 'button > [data-line]'], ['count', 'button > [data-line]:nth-of-type(2)']].map(([k, q]) => [k, parseFloat(getComputedStyle(table.querySelector(`tbody ${q}`)!).fontSize)])),
      wrong,
    };
  });

const MONTHS = [['4 weeks', '2026-02-10', 4], ['5 weeks', '2027-03-10', 5], ['6 weeks', '2027-01-14', 6]] as const;
for (const [weeks, today, count] of MONTHS)
  for (const busy of [false, true])
    for (const bar of [false, true])
      test(`Month, ${weeks}, ${busy ? 'busy' : 'empty'}, ${bar ? 'with' : 'without'} the TEST bar: fills the screen and no more`, async ({ browser }) => {
        const page = await calendar(browser, 'Month', { size: LAPTOPS[0], bar, scheme: bar === busy ? 'dark' : 'light', school: { today, perDay: busy ? 12 : 0, free: 9, toMark: 12, many: busy ? 6 : 5 } });
        for (const size of LAPTOPS) {
          await nextSize(page, size);
          const at = `${size.join('x')}`;
          expect.soft(await scrolls(page), `${at}: the page doesn't scroll`).toEqual(STILL);
          const look = await monthLook(page);
          expect.soft(look.below, `${at}: the same space under it as beside it`).toBeLessThanOrEqual(PADDING + (busy ? 0 : NONE_LINE));
          expect.soft(look.below, `${at}: it ends inside the screen`).toBeGreaterThanOrEqual(PADDING);
          expect.soft(look.right, at).toBe(PADDING);
          expect.soft(look.rows.length, at).toBe(count);
          expect.soft(Math.max(...look.rows) - Math.min(...look.rows), `${at}: every week as high`).toBeLessThanOrEqual(1);
          expect.soft(look.inside, `${at}: the last week ends at the end of the card`).toBeLessThanOrEqual(12);
          expect.soft(look.forms, `${at}: one form for all days`).toBe(1);
          expect.soft(look.wrong, `${at}: nothing cut off`).toEqual([]);
          expect.soft(look.sizes, `${at}: text as large as before`).toEqual({ number: 14, count: busy ? 15 : 14 });
          if (busy) await expect.soft(page.getByText('12 to mark').first(), at).toBeInViewport({ ratio: 1 });
          await shot(page, `month-${count}-${busy ? 'busy' : 'empty'}-${bar ? 'bar' : 'none'}-${at}`);
        }
        await page.close();
      });

test('Month: three lines where there is room, two where there is not', async ({ browser }) => {
  const page = await calendar(browser, 'Month', { size: [1920, 945], bar: true, school: { today: '2027-01-14', perDay: 12, free: 9, many: 6 } });
  expect((await monthLook(page)).form).toBe('three-lines');
  for (const size of [[1280, 593], [1366, 641]] as const) {
    await nextSize(page, size);
    expect((await monthLook(page)).form).toBe('two-lines');
    const day = page.getByRole('button', { name: /^Friday, January 15, 2027/ });
    const [number, words, open] = await day.locator('[data-line]').evaluateAll((all) => all.map((l) => { const r = l.getBoundingClientRect(); return { text: l.textContent, y: r.top + r.height / 2, left: r.left, right: r.right, bottom: r.bottom, top: r.top }; }));
    expect([number.text, words.text, open.text]).toEqual(['15', '12 lessons', '9 open']);
    expect(Math.abs(number.y - open.y), 'on the line of the number').toBeLessThan(3);
    expect(open.left).toBeGreaterThan(number.right);
    expect(words.top).toBeGreaterThanOrEqual(open.bottom);
  }
  // And back.
  await nextSize(page, [1920, 945]);
  expect((await monthLook(page)).form).toBe('three-lines');
  await page.close();
});

for (const size of [[1366, 641], [1920, 945]] as const)
  test(`Month at ${size.join('x')}: nothing moves when the open times arrive`, async ({ browser }) => {
    let release = () => {};
    const holdOpen = new Promise<void>((done) => (release = done));
    const page = await calendar(browser, 'Month', { size, bar: true, holdOpen, school: { today: '2027-01-14', perDay: 12, free: 9, toMark: 12, many: 6 } });
    const where = () => page.locator('main tbody').evaluate((body) => [...body.querySelectorAll('button, button > [data-line]')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(); }));
    await expect(page.getByText('12 lessons').first()).toBeVisible();
    await page.waitForTimeout(300);
    const before = await where();
    await expect(page.getByText('9 open')).toHaveCount(0);
    release();
    await expect(page.getByText('9 open').first()).toBeVisible();
    await page.waitForTimeout(200);
    expect(await where()).toEqual(before);
    await page.close();
  });

test('Month that can\'t fit (200% text, or a very low window): the page scrolls, and nothing is cut off', async ({ browser }) => {
  for (const [size, text] of [[[1024, 768], 200], [[1024, 768], 150], [[1366, 641], 200], [[1920, 945], 200], [[1280, 400], 100]] as const) {
    const page = await calendar(browser, 'Month', { size, bar: true, text, school: { today: '2027-01-14', perDay: 12, free: 10, toMark: 12, many: 6 } });
    const { down, side } = await scrolls(page);
    // A big monitor has room for it even so.
    if (size[0] < 1920) expect(down).toBeGreaterThan(0);
    expect(side).toBeLessThanOrEqual(0);
    await page.getByRole('main').evaluate((m) => { m.scrollTop = m.scrollHeight; });
    const look = await monthLook(page);
    expect(look.wrong).toEqual([]);
    expect(look.below).toBeGreaterThanOrEqual(PADDING - 1);
    await page.close();
  }
});

for (const bar of [false, true])
  for (const view of ['Week', 'Day'] as const)
    for (const many of [3, 16])
      test(`${view}, ${many} instructors, ${bar ? 'with' : 'without'} the TEST bar: ends inside the screen, and more rows scroll in the card`, async ({ browser }) => {
        const page = await calendar(browser, view, { size: LAPTOPS[0], bar, scheme: bar ? 'dark' : 'light', school: { today: '2027-01-14', perDay: many, free: 2, many } });
        const card = view === 'Week' ? page.getByRole('main').locator('.page-card').filter({ has: page.getByRole('table') }) : page.getByTestId('day-grid').locator('xpath=ancestor::*[contains(@class,"page-card")][1]');
        for (const size of LAPTOPS) {
          await nextSize(page, size);
          const at = size.join('x');
          expect.soft(await scrolls(page), `${at}: the page doesn't scroll`).toEqual(STILL);
          const box = (await card.boundingBox())!;
          expect.soft(size[1] - box.y - box.height, `${at}: ends inside the screen`).toBeGreaterThanOrEqual(PADDING - 1);
          expect.soft(size[1] - box.y - box.height, `${at}: no empty space under it`).toBeLessThanOrEqual(PADDING + 1);
          await shot(page, `${view}-${many}-${bar ? 'bar' : 'none'}-${at}`);
          if (many < 16) continue;
          // To the last one, with the headings and the names still there.
          const moved = await card.evaluate((c) => { const s = [c, ...c.querySelectorAll('*')].find((e) => /auto|scroll/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1); if (!s) return 0; s.scrollTop = s.scrollHeight; return s.scrollTop; });
          if (size[1] < 1300) expect.soft(moved, `${at}: it scrolls in itself`).toBeGreaterThan(0);
          await expect.soft(card.getByText('Test Teacher16').first(), at).toBeInViewport({ ratio: 1 });
          if (view === 'Week') await expect.soft(card.getByRole('columnheader').nth(2), at).toBeInViewport({ ratio: 1 });
          await card.evaluate((c) => [c, ...c.querySelectorAll('*')].forEach((e) => { if (e.scrollTop) e.scrollTop = 0; }));
        }
        await page.close();
      });

test("Day with a lesson's details beside it: both end inside the screen, and the details scroll in themselves", async ({ browser }) => {
  const page = await calendar(browser, 'Day', { size: LAPTOPS[0], bar: true, school: { today: '2027-01-14', perDay: 5, free: 2 } });
  await page.getByRole('main').locator('[data-lesson]').first().click();
  const panel = page.getByRole('region', { name: 'Lesson details' });
  await expect(panel.getByRole('button', { name: 'Completed' })).toBeAttached();
  await settle(page);
  for (const size of LAPTOPS.filter(([width]) => width >= 1280)) {
    await nextSize(page, size);
    const at = size.join('x');
    expect.soft(await scrolls(page), at).toEqual(STILL);
    const box = (await panel.boundingBox())!;
    expect.soft(size[1] - box.y - box.height, at).toBeGreaterThanOrEqual(PADDING - 1);
    const longer = await panel.evaluate((p) => p.scrollHeight - p.clientHeight > 4);
    await expect.soft(panel.locator('..').getByTestId('more-below'), `${at}: a sign when there is more`).toHaveCount(longer ? 1 : 0);
    await panel.getByRole('button').last().scrollIntoViewIfNeeded();
    await expect.soft(panel.getByRole('button').last(), at).toBeInViewport({ ratio: 1 });
    await panel.evaluate((p) => { p.scrollTop = 0; });
  }
  await page.close();
});

for (const bar of [false, true])
  for (const [name, school] of [['an ordinary day', { perDay: 6, many: 5, toMark: 3 }], ['a very busy day', { perDay: 30, many: 14, toMark: 30 }]] as const)
    test(`Home, ${name}, ${bar ? 'with' : 'without'} the TEST bar: the page fits, and long lists scroll in their card`, async ({ browser }) => {
      const page = await newPage(browser, { size: LAPTOPS[0], bar, scheme: bar ? 'dark' : 'light', school: { today: '2027-01-14', free: 3, ...school } });
      await page.goto('/dashboard');
      await expect(page.getByTestId('day-grid').first()).toBeVisible();
      await settle(page);
      for (const size of LAPTOPS) {
        await nextSize(page, size);
        await page.waitForTimeout(150);
        const at = size.join('x');
        expect.soft(await scrolls(page), `${at}: the page doesn't scroll`).toEqual(STILL);
        const parts = await page.getByRole('main').evaluate((main) =>
          [...main.querySelectorAll('h2')].map((h) => {
            const card = h.closest('section')?.querySelector('.page-card');
            const [a, b] = [h.getBoundingClientRect(), card?.getBoundingClientRect()];
            return { name: h.textContent!, seen: a.top >= 0 && a.bottom <= innerHeight, high: b ? Math.round(b.height) : null, below: b ? Math.round(innerHeight - b.bottom) : null };
          })
        );
        expect.soft(parts.map((p) => p.name).join(), `${at}: nothing is taken away`).toContain('To mark');
        for (const p of parts) {
          expect.soft(p.seen, `${at}: the heading of ${p.name} is in view`).toBe(true);
          if (p.below !== null) expect.soft(p.below, `${at}: ${p.name} ends inside the screen`).toBeGreaterThanOrEqual(PADDING - 1);
        }
        await shot(page, `home-${school.many}-${bar ? 'bar' : 'none'}-${at}`);
      }
      await page.close();
    });

/** Scrolled to its end, `last` is above the floating bar. */
async function clearOfBar(page: Page, last: ReturnType<Page['locator']>, what: string) {
  await page.getByRole('main').evaluate((m) => { m.scrollTop = m.scrollHeight; });
  await page.waitForTimeout(100);
  const [row, floating] = [(await last.boundingBox())!, (await page.locator('.frame-bar').boundingBox())!];
  expect.soft(row.y + row.height, `${what}: clear of the bar`).toBeLessThanOrEqual(floating.y);
}
for (const size of PHONES)
  for (const bar of [false, true])
    test(`phone ${size.join('x')}, ${bar ? 'with' : 'without'} the TEST bar: the last row can be scrolled clear of the bar`, async ({ browser }) => {
      const look = { size, bar, clock: size[0] === 420, scheme: bar ? 'dark' : 'light', school: { today: '2027-01-14', perDay: 12, free: 9, many: 6, toMark: 12 } } as const;
      const month = await calendar(browser, 'Month', look);
      expect.soft((await scrolls(month)).side).toBeLessThanOrEqual(0);
      await shot(month, `phone-month-${bar ? 'bar' : 'none'}-${size.join('x')}`);
      await clearOfBar(month, month.locator('main tbody tr').last(), 'the last week');
      await month.getByRole('button', { name: 'List', exact: true }).click();
      await settle(month);
      expect.soft((await scrolls(month)).side).toBeLessThanOrEqual(0);
      await clearOfBar(month, month.locator('main li, main tr, main button').last(), 'the last of the list');
      await month.close();
      const home = await newPage(browser, look);
      await home.goto('/dashboard');
      await settle(home);
      expect.soft((await scrolls(home)).side).toBeLessThanOrEqual(0);
      await clearOfBar(home, home.locator('main .page-card').last(), 'the last card of Home');
      await home.close();
    });

/** Opens the form for Olga, who has seven lessons to book and nothing else to say, and picks `count` times. */
async function booking(browser: Browser, look: Look, count: number) {
  const page = await newPage(browser, look);
  await page.goto('/lessons');
  await page.getByRole('button', { name: /^Book a lesson/ }).first().click();
  await page.getByRole('searchbox', { name: 'Find a student' }).fill('Olga Sixfold');
  await page.getByRole('dialog').getByRole('button', { name: /^Olga Sixfold/ }).click();
  await expect(page.locator('[data-time]').first()).toBeVisible();
  await page.getByRole('button', { name: 'The week after', exact: true }).click();
  await expect(page.getByTestId('times-busy')).toHaveCount(0);
  await page.waitForTimeout(300);
  const days = await page.locator('[data-time]').evaluateAll((all) => [...new Set(all.map((e) => (e as HTMLElement).dataset.time!.slice(0, 10)))]);
  for (const day of days.slice(0, count)) {
    await pressTime(page, page.locator(`[data-time^="${day}"]`).first());
    await expect(page.getByTestId('times-busy')).toHaveCount(0);
  }
  await expect(page.getByTestId('lesson-payment').getByRole('radio', { name: 'PayPal' })).toBeAttached();
  await page.waitForTimeout(200);
  return page;
}
const payPart = (page: Page) =>
  page.evaluate(() => {
    const win = document.querySelector('[data-booking-window]')!.getBoundingClientRect();
    const part = document.querySelector('[data-testid=lesson-payment]')!;
    let at = part.parentElement!;
    while (!/auto|scroll/.test(getComputedStyle(at).overflowY)) at = at.parentElement!;
    const room = at.getBoundingClientRect();
    const seen = (e: Element) => { const r = e.getBoundingClientRect(); return r.top >= room.top - 0.5 && r.bottom <= room.bottom + 0.5 ? 'whole' : r.top >= room.bottom ? 'below' : 'cut'; };
    const buttons = [...at.closest('section')!.querySelectorAll('button')].slice(-2).map((b) => b.getBoundingClientRect());
    return {
      boxes: Object.fromEntries([...part.querySelectorAll('label')].map((l) => [l.innerText.replace('\n', ' '), seen(l)])),
      high: Math.min(...[...part.querySelectorAll('label'), ...at.closest('section')!.querySelectorAll('button')].map((l) => l.getBoundingClientRect().height)),
      buttonsIn: buttons.every((b) => b.top >= room.bottom - 0.5 && b.bottom <= innerHeight),
      sign: Boolean(document.querySelector('[data-testid=more-below]')),
      checked: part.querySelectorAll('[data-payment=method] input:checked').length,
      top: win.top, bottom: innerHeight - win.bottom,
      side: at.scrollWidth - at.clientWidth,
    };
  });
for (const count of [1, 2, 3])
  for (const bar of [false, true])
    test(`the booking window with ${count} picked, ${bar ? 'with' : 'without'} the TEST bar: every amount, method and button in sight`, async ({ browser }) => {
      const page = await booking(browser, { size: [1366, 641], bar, scheme: bar ? 'dark' : 'light' }, count);
      for (const size of [[1366, 641], [1440, 789], [1536, 730], [1920, 945], [1280, 593]] as const) {
        await nextSize(page, size);
        const at = size.join('x');
        const look = await payPart(page);
        await shot(page, `booking-${count}-${bar ? 'bar' : 'none'}-${at}`);
        const boxes = Object.entries(look.boxes);
        expect.soft(boxes.map(([name]) => name).slice(-6), at).toEqual(['Cash', 'Card', 'Zelle', 'Venmo', 'Check', 'PayPal']);
        expect.soft(boxes, at).toHaveLength(6 + (count === 1 ? 3 : 4));
        const hidden = boxes.filter(([, seen]) => seen !== 'whole');
        // Lower than 641px the panel may scroll: then it says so.
        if (size[1] > 593) expect.soft(hidden, `${at}: all in sight`).toEqual([]);
        else if (hidden.length) expect.soft(look.sign, `${at}: a sign that there is more below`).toBe(true);
        expect.soft(look.buttonsIn, `${at}: both buttons`).toBe(true);
        expect.soft(look.high, `${at}: high enough to press`).toBeGreaterThanOrEqual(43.5);
        expect.soft(look.side, at).toBeLessThanOrEqual(0);
        expect.soft(look.checked, `${at}: nothing chosen yet`).toBe(0);
        expect.soft(look.top, `${at}: clear of the TEST bar`).toBeGreaterThanOrEqual((bar ? 28 : 0) + 8);
        expect.soft(look.bottom, at).toBeGreaterThanOrEqual(8);
      }
      await page.close();
    });

test('the booking window at 200% text: the panel scrolls, and every method can be reached', async ({ browser }) => {
  const page = await booking(browser, { size: [1366, 641], bar: true, text: 200 }, 1);
  const paypal = page.getByTestId('lesson-payment').locator('label', { hasText: 'PayPal' });
  await paypal.scrollIntoViewIfNeeded();
  await expect(paypal).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: 'Book without payment' })).toBeInViewport({ ratio: 1 });
  await page.close();
});

/** One student is side by side with the list on a big monitor, and there only its own parts scroll (§115). */
const PAGES = ['/students', '/payments', '/certificates', '/certificates?section=stock', '/instructors', '/vehicles', '/approvals', '/review-queue', '/scheduling', '/classroom', '/archive', '/notifications', '/settings'];
for (const size of [[1280, 593], [1366, 641], [1920, 945], [1024, 768], [768, 1024], [375, 667]] as const)
  test(`the other pages at ${size.join('x')}, with the TEST bar: nothing sideways, and the end can be scrolled to`, async ({ browser }) => {
    test.slow();
    const page = await newPage(browser, { size, bar: true });
    const { data } = await (await page.request.get(`${API}/students/overview?limit=1`, { headers: { Authorization: `Bearer ${session.token}` } })).json();
    for (const where of [...PAGES, `/students/${data[0].id}`]) {
      await page.goto(where);
      await settle(page);
      expect.soft((await scrolls(page)).side, where).toBeLessThanOrEqual(0);
      const outside = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
      expect.soft(outside, `${where}: only <main> scrolls`).toBeLessThanOrEqual(0);
    }
    await page.close();
  });
