import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { formProblems as problems } from './formProblems';
import { asks, changes, enterOnTime, people, pressTime } from './whoTeaches';

/**
 * Booking on a phone (docs/ARCHITECTURE.md §129, TESTING.md §2.171) in a real
 * browser. What is imitated, as no iPhone runs here: the keyboard (only
 * window.visualViewport gets smaller, and moves), the strip of the clock at the
 * top (Chromium's own override of env(safe-area-inset-top)) and the staging
 * build (its one answer, isStagingBuild, is changed on the way to the browser).
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000,
 * after booking-phone-fill.sql:
 *   psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/booking-phone-fill.sql
 *   npx playwright test -c playwright.booking-phone.config.ts --trace off
 * WRITES: students of its own, with their lessons and payments. For a second run
 * start the local copy again. E2E_SHOTS=<folder> saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
const CLOCK = 59;
type Role = 'owner' | 'staff';
const sessions = {} as Record<Role, { token: string; tenantId: string; id: string }>;
const headers = () => ({ Authorization: `Bearer ${sessions.owner.token}` });

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  for (const role of ['owner', 'staff'] as const) {
    const { email, password } = logins.find((l) => l.role === role)!;
    const { data } = await (await request.post(`${API}/auth/login`, { data: { email, password } })).json();
    sessions[role] = { token: data.token, tenantId: data.tenantId, id: data.user.id };
  }
});

interface Look { width?: number; height?: number; scheme?: 'light' | 'dark'; text?: number; role?: Role; bar?: boolean; clock?: boolean }
async function openPage(browser: Browser, { width = 390, height = 664, scheme = 'light', text = 100, role = 'owner', bar = false, clock = false }: Look, at = '/') {
  const phone = width < 1024;
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: scheme, hasTouch: phone, isMobile: phone, deviceScaleFactor: SHOTS ? 2 : 1, reducedMotion: 'reduce' });
  await page.addInitScript(([token, tenantId, size]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${size}%`; });
  }, [sessions[role].token, sessions[role].tenantId, String(text)]);
  if (bar) await page.route(/\/src\/config\/appEnv\.ts/, async (route) => {
    const answer = await route.fetch();
    const body = (await answer.text()).replace(/(function isStagingBuild\(\)[^{]*\{)/, '$1 return true;');
    expect(body).toContain('return true;');
    await route.fulfill({ response: answer, body });
  });
  if (clock) await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride' as never, { insets: { top: CLOCK, bottom: 34 } } as never);
  await page.goto(at);
  return page;
}
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const dialog = (page: Page) => page.getByRole('dialog', { name: /a lesson/ });
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name });
const field = (page: Page) => dialog(page).getByRole('searchbox', { name: 'Find a student' });
const times = (page: Page) => page.locator('[data-time]');
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const quiet = (page: Page) => expect(page.getByTestId('times-busy')).toHaveCount(0);
const choose = (page: Page, name: string | RegExp) => page.getByTestId('lesson-payment').locator('label').filter({ has: page.getByRole('radio', { name }) }).click();
/** Home, and the black button. */
async function openForm(browser: Browser, look: Look = {}) {
  const page = await openPage(browser, look);
  await page.getByRole('button', { name: 'Book', exact: true }).click();
  await expect(heading(page, 'Book a lesson')).toBeVisible();
  await expect(page.getByTestId('ready-loading')).toHaveCount(0);
  return page;
}
async function find(page: Page, name: string) {
  await field(page).fill(name);
  await dialog(page).getByRole('button', { name: new RegExp(`^${name}`) }).click();
  await expect(times(page).first()).toBeVisible();
}
const first = async (page: Page, nth = 0) => { await quiet(page); const who = await pressTime(page, times(page).first(), nth); await quiet(page); return who; };
const addNext = async (page: Page, n: number, nth = 0) => {
  await button(page, `Add lesson ${n}`).click();
  await expect(page.locator('[data-day-heading]')).toBeFocused();
  return first(page, nth);
};
const goOn = async (page: Page) => {
  const next = button(page, 'Continue');
  if (await next.count()) await next.click();
  await expect(page.getByTestId('lesson-payment')).toBeVisible();
  await expect(page.getByText('Getting the price and what is owed.')).toHaveCount(0);
};

/** The phone's keyboard, as iOS does it: the page keeps its size, only what is visible of it gets smaller, and it moves up. */
async function keyboard(page: Page, covers: number, moved = 0) {
  await page.evaluate(([c, m]) => {
    const seen = window.visualViewport!;
    Object.defineProperty(seen, 'height', { get: () => innerHeight - c, configurable: true });
    Object.defineProperty(seen, 'offsetTop', { get: () => m, configurable: true });
    seen.dispatchEvent(new Event('resize'));
    seen.dispatchEvent(new Event('scroll'));
  }, [covers, moved]);
  await page.waitForTimeout(80);
}
/** Where the page behind can be seen: nothing solid of the form, or the TEST bar, is over it there. Two pixels apart is every gap. */
const gaps = (page: Page) => page.evaluate(() => {
  const out: string[] = [];
  const solid = (el: Element | null) => { for (let at = el; at; at = at.parentElement) { const [, , , a = '1'] = getComputedStyle(at).backgroundColor.match(/[\d.]+/g) ?? []; if (at.closest('[data-modal], [role=status]') && a === '1') return true; } return false; };
  for (const x of [3, innerWidth / 2, innerWidth - 3])
    for (let y = 1; y < innerHeight; y += 2) if (!document.elementsFromPoint(x, y).slice(0, 40).some((el) => el.closest('[data-modal], [role=status]') && solid(el))) out.push(`${x},${y}`);
  return out;
});
const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())!;
const wholeInside = async (l: ReturnType<Page['locator']>, from: number, to: number) => { const b = await l.boundingBox(); return b !== null && b.y >= from - 0.5 && b.y + b.height <= to + 0.5; };

// ---- Nothing is cut off, whatever the phone ---------------------------------------

const KEYS: Record<number, number> = { 664: 300, 553: 260, 568: 253 };
for (const [width, height] of [[390, 664], [375, 553], [320, 568]])
  for (const bar of [false, true])
    for (const clock of [false, true])
      for (const text of [100, 200])
        for (const scheme of ['light', 'dark'] as const)
          test(`${width}x${height}, ${bar ? 'TEST bar' : 'no bar'}, ${clock ? 'a clock over the page' : 'no clock'}, ${text}%, ${scheme}`, async ({ browser }) => {
            const page = await openForm(browser, { width, height, bar, clock, text, scheme });
            const name = `${width}-${bar ? 'bar' : 'nobar'}-${clock ? 'clock' : 'noclock'}-${text}-${scheme}`;
            const keys = KEYS[height];
            const words = page.getByText('TEST ENVIRONMENT');
            const top = (clock ? CLOCK : 0) + (bar ? 28 * (text / 100) : 0);

            // Who: the keyboard stays shut, and the top is right.
            await expect(heading(page, 'Book a lesson')).toBeFocused();
            expect(await gaps(page)).toEqual([]);
            expect(await problems(page), 'who').toEqual([]);
            const start = await box(button(page, 'Close'));
            expect(start.y - top).toBeGreaterThanOrEqual(10);
            expect(start.y - top).toBeLessThanOrEqual(28 * (text / 100));
            if (bar) {
              // Its words stand below the clock.
              const range = await words.evaluate((el) => { const r = document.createRange(); r.selectNodeContents(el); const b = r.getBoundingClientRect(); return [b.top, b.bottom]; });
              expect(range[0]).toBeGreaterThanOrEqual(clock ? CLOCK - 1 : -1);
              if (text === 100) expect(range[1]).toBeLessThanOrEqual(top + 1);
            }
            await shot(page, `who-${name}`);

            // The keyboard is open, first in place and then with the page moved up under it, as iOS does.
            await field(page).click();
            await expect(field(page)).toBeFocused();
            await field(page).pressSequentially('dan');
            for (const moved of [0, 64]) {
              await keyboard(page, keys, moved);
              expect(await gaps(page), `keyboard, moved ${moved}`).toEqual([]);
              const end = moved + height - keys;
              await expect(field(page)).toBeFocused();
              expect(await wholeInside(field(page), moved + top, end), 'the field is in sight').toBe(true);
              if (bar) expect((await box(words)).y).toBeCloseTo(moved, 0);
              const found = dialog(page).getByRole('list', { name: 'Students' }).getByRole('button');
              await expect(found.nth(4)).toBeAttached();
              if (text === 100 && !clock && !bar) {
                const whole = (await Promise.all([0, 1, 2, 3].map((i) => wholeInside(found.nth(i), moved, end)))).filter(Boolean).length;
                expect(whole).toBeGreaterThanOrEqual(height === 664 ? 4 : 3);
              }
              if (moved) await shot(page, `typing-${name}`);
            }
            expect(await problems(page), 'typing').toEqual([]);

            // Shut again: everything is back in its place.
            await keyboard(page, 0);
            await field(page).fill('');
            await expect(heading(page, /^Ready to book/)).toBeVisible();
            expect((await box(button(page, 'Close'))).y).toBeCloseTo(start.y, 0);
            expect(await page.evaluate(() => scrollY)).toBe(0);

            // The details, with somebody typing in them.
            await find(page, 'Hannah Lane');
            await button(page, 'Change the lesson details').click();
            await page.locator('label').filter({ hasText: 'Another place' }).click();
            await keyboard(page, keys, 40);
            expect(await gaps(page), 'details').toEqual([]);
            // Nothing of the form behind it shows under it either.
            expect(await page.evaluate((y) => document.elementFromPoint(innerWidth / 2, y)!.className, height - 20)).toMatch(/bg-surface/);
            const sheet = await box(page.getByRole('dialog', { name: 'Lesson details' }));
            expect(sheet.y).toBeGreaterThanOrEqual(top + 40);
            expect(sheet.y + sheet.height).toBeLessThanOrEqual(height - keys + 40 + 0.5);
            await keyboard(page, 0);
            await page.locator('label').filter({ hasText: 'Home' }).click();
            await button(page, 'Show times').click();

            // Three lessons, and the check.
            await first(page);
            await addNext(page, 2);
            expect(await problems(page), 'the times').toEqual([]);
            await shot(page, `times-${name}`);
            await addNext(page, 3);
            await goOn(page);
            expect(await gaps(page)).toEqual([]);
            expect(await problems(page), 'check and book').toEqual([]);
            await shot(page, `check-${name}`);
            // Of the times and the choices something is always left to see, and at the end the buttons cover nothing.
            await page.getByTestId('booking-bar').evaluate((el) => { el.parentElement!.scrollTop = 99999; });
            const last = await box(page.getByTestId('lesson-payment').locator('label').filter({ hasText: 'PayPal' }));
            expect(last.y + last.height).toBeLessThanOrEqual((await box(page.getByTestId('booking-bar').locator('.glass'))).y);
            await page.close();
          });

// ---- "Check and book" fits ----------------------------------------------------------

for (const [height, width] of [[664, 390], [553, 375]])
  for (const bar of [false, true])
    for (const student of ['Hannah Lane', 'Uma Four'])
      test(`check and book, ${width}x${height}, ${bar ? 'TEST bar' : 'no bar'}, ${student}: what there is to choose is in sight`, async ({ browser }) => {
        const page = await openForm(browser, { width, height, bar });
        await find(page, student);
        for (const n of [1, 2, 3]) {
          if (n === 1) await first(page);
          else await addNext(page, n);
          await goOn(page);
          const { y: edge } = await box(page.getByTestId('booking-bar').locator('.glass'));
          const boxes = page.getByTestId('lesson-payment').locator('label');
          const count = await boxes.count();
          const tops: number[] = [];
          for (let i = 0; i < count; i += 1) { const b = await box(boxes.nth(i)); tops.push(height === 664 ? b.y + b.height : b.y + 20); }
          expect(count).toBe(6 + (student === 'Uma Four' ? (n === 1 ? 3 : 4) : n === 1 ? 2 : 3));
          // 664: all of it. 553: the amounts, and enough of the first methods to see that there are more.
          const seen = height === 664 ? count : count - 5;
          expect(Math.max(...tops.slice(0, seen)), `${n} lessons`).toBeLessThanOrEqual(edge);
          for (const b of ['Choose how they paid', 'Book without payment']) await expect(button(page, b)).toBeInViewport({ ratio: 1 });
          await shot(page, `fits-${width}-${bar ? 'bar' : 'nobar'}-${student.split(' ')[0]}-${n}`);
          await button(page, 'Back').click();
        }
        await page.close();
      });

test('a small phone: something is picked, and the times are still in sight', async ({ browser }) => {
  const page = await openForm(browser, { width: 375, height: 553 });
  await find(page, 'Hannah Lane');
  await first(page);
  await button(page, 'Add lesson 2').click();
  await expect(page.locator('[data-day-heading]')).toBeFocused();
  const { y } = await box(page.getByTestId('booking-bar').locator('.glass'));
  const t = await box(times(page).first());
  expect(t.y + t.height).toBeLessThanOrEqual(y);
  await shot(page, 'small-375');
  await page.close();
});

// ---- The page behind ------------------------------------------------------------------

for (const width of [390, 1366])
  test(`${width}px: the page behind stands still, and is where it was`, async ({ browser }) => {
    const page = await openPage(browser, { width, height: width === 390 ? 664 : 500 }, '/students');
    const main = page.locator('main');
    await expect(page.locator('main li').nth(8)).toBeAttached();
    await main.evaluate((el) => { el.scrollTop = 120; });
    const was = await main.evaluate((el) => [el.scrollTop, el.clientWidth]);
    await page.locator('main').getByRole('button', { name: /^Book/ }).first().evaluate((el) => (el as HTMLElement).click());
    await expect(heading(page, /^Book /)).toBeVisible();
    for (const y of [5, 250]) { await page.mouse.move(4, y); await page.mouse.wheel(0, 400); }
    await page.waitForTimeout(150);
    expect(await main.evaluate((el) => el.scrollTop)).toBe(was[0]);
    await button(page, 'Close').click();
    await expect(dialog(page)).toHaveCount(0);
    expect(await main.evaluate((el) => [el.scrollTop, el.clientWidth])).toEqual(was);
    expect(await main.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
    await page.close();
  });

for (const bar of [false, true])
  test(`the panel a student is edited in, ${bar ? 'TEST bar' : 'no bar'}: nothing shows through the keyboard`, async ({ browser, request }) => {
    const { data } = await (await request.get(`${API}/students/overview?step=book&limit=100`, { headers: headers() })).json();
    const id = (data as { id: string; fullName: string }[]).find((s) => s.fullName === 'Hannah Lane')!.id;
    const page = await openPage(browser, { bar, clock: true }, `/students/${id}`);
    await page.getByRole('button', { name: /^Contact and address/ }).click();
    await page.getByRole('button', { name: 'Edit contact and address' }).click();
    const panel = page.locator('[data-modal]').getByRole('dialog');
    await panel.getByRole('textbox').first().click();
    await keyboard(page, 300, 50);
    const wholePanel = await box(panel);
    expect(wholePanel.y + wholePanel.height).toBe(664);
    expect(await gaps(page)).toEqual([]);
    const save = await box(panel.getByRole('button', { name: 'Save' }));
    expect(save.y + save.height).toBeLessThanOrEqual(664 - 300 + 50);
    expect((await box(panel.getByRole('heading').first())).y).toBeGreaterThanOrEqual(50 + CLOCK + (bar ? 28 : 0));
    await shot(page, `panel-${bar ? 'bar' : 'nobar'}`);
    await page.close();
  });

for (const bar of [false, true])
  test(`the app itself with a clock over it, ${bar ? 'TEST bar' : 'no bar'}: Home, the search, Students and the login page`, async ({ browser }) => {
    const page = await openPage(browser, { bar, clock: true });
    const top = CLOCK + (bar ? 28 : 0);
    const clear = async (l: ReturnType<Page['locator']>) => { const { y } = await box(l); expect(y).toBeGreaterThanOrEqual(top + 8); expect(y).toBeLessThanOrEqual(top + 40); };
    await clear(page.locator('main h1').first());
    await clear(page.getByRole('button', { name: /^Account menu/ }));
    await shot(page, `home-${bar ? 'bar' : 'nobar'}`);
    await page.getByRole('button', { name: 'Find a student' }).click();
    await clear(page.getByRole('combobox', { name: 'Find a student' }));
    await page.goto('/students');
    await clear(page.locator('main h1').first());
    await page.close();
  });

// ---- As in the pictures, and by keyboard ------------------------------------------------

for (const scheme of ['light', 'dark'] as const)
  test(`as in the pictures, ${scheme}`, async ({ browser }) => {
    const page = await openForm(browser, { scheme });
    await expect(dialog(page).getByRole('list', { name: 'Ready to book' }).getByRole('button')).toHaveCount(20);
    await expect(button(page, 'Search for anybody else')).toBeAttached();
    await shot(page, `pic-1-who-${scheme}`);
    await field(page).click();
    await field(page).pressSequentially('an');
    await expect(dialog(page).getByRole('list', { name: 'Students' })).toBeVisible();
    await keyboard(page, 300);
    await shot(page, `pic-1b-typing-${scheme}`);
    await keyboard(page, 0);
    await find(page, 'Mia Anders');
    await first(page);
    await expect(dialog(page)).toContainText('Lesson 1 of 3 picked');
    await expect(dialog(page)).toContainText('Tap another day for lesson 2.');
    await shot(page, `pic-2-first-${scheme}`);
    await addNext(page, 2);
    await addNext(page, 3);
    await expect(dialog(page)).toContainText('3 of 3 lessons picked');
    await shot(page, `pic-3-three-${scheme}`);
    await goOn(page);
    await shot(page, `pic-4-check-${scheme}`);
    await page.close();

    const extra = await openForm(browser, { scheme });
    await find(extra, 'Olga Sanders');
    await first(extra);
    await addNext(extra, 2);
    await expect(extra.getByTestId('booking-extra')).toHaveText('Olga has 1 lesson left. Lesson 2 is an extra one.');
    await shot(extra, `pic-3b-extra-${scheme}`);
    await extra.close();
  });

test('a laptop: the search has the focus, and three at most', async ({ browser }) => {
  const page = await openPage(browser, { width: 1366, height: 768 }, '/students');
  await page.locator('main').getByRole('button', { name: /^Book/ }).first().click();
  await expect(times(page).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.goto('/');
  await page.getByRole('button', { name: /^Book a lesson$/ }).first().click();
  await expect(field(page)).toBeFocused();
  await page.waitForTimeout(200);
  expect(await problems(page)).toEqual([]);
  await shot(page, 'laptop-who');
  await find(page, 'Olga Sanders');
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
  const days = [...new Set(await times(page).evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.time!.slice(0, 10))))];
  for (const d of days.slice(0, 3)) { await pressTime(page, page.locator(`[data-time^="${d}"]`).first()); await quiet(page); }
  if (days.length >= 3) {
    await expect(page.getByTestId('booking-extra')).toHaveText('Olga has 1 lesson left. Lessons 2 and 3 are extra ones.');
    expect(await problems(page)).toEqual([]);
    await shot(page, 'laptop-three');
  }
  await page.close();
});

test('the keyboard alone, on a phone\'s width: from the list to the button that books', async ({ browser }) => {
  const page = await openForm(browser, {});
  const press = async (key: string, n = 1) => { for (let i = 0; i < n; i += 1) await page.keyboard.press(key); };
  const at = () => page.evaluate(() => document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.textContent);
  const until = async (words: RegExp) => { for (let i = 0; i < 40; i += 1) { if (words.test((await at()) ?? '')) return; await press('Tab'); } throw new Error(`never at ${words}`); };
  await press('Tab');
  await expect(field(page)).toBeFocused();
  await press('Tab');
  await expect(dialog(page).getByRole('list', { name: 'Ready to book' }).getByRole('button').first()).toBeFocused();
  // Not whoever is first: with an arrangement or credit the last button is another one.
  await press('Shift+Tab');
  await page.keyboard.type('Hannah Lane');
  await expect(dialog(page).getByRole('list', { name: 'Students' }).getByRole('button')).toHaveCount(1);
  await press('ArrowDown');
  await press('Enter');
  await expect(times(page).first()).toBeVisible();
  await until(/instructor|\d+:\d\d [AP]M/i);
  await until(/^\d+:\d\d [AP]M/);
  await enterOnTime(page);
  expect(await at()).toMatch(/picked, lesson 1, \w+ \w+$/);
  await quiet(page);
  await until(/^Add lesson 2$/);
  await press('Enter');
  await expect(page.locator('[data-day-heading]')).toBeFocused();
  await until(/^\d+:\d\d [AP]M/);
  await enterOnTime(page);
  await quiet(page);
  await until(/^Continue$/);
  await press('Enter');
  await expect(heading(page, 'Check and book')).toBeFocused();
  // Until the numbers are there it can't be pressed.
  await expect(button(page, 'Book without payment')).toBeEnabled();
  await until(/^Book without payment$/);
  await page.close();
});

// ---- "Who teaches?" (§130) ------------------------------------------------------------------

/** What is wrong with the card: past the edge, cut off, sticking out, or too small to press. */
const badCard = (card: ReturnType<Page['locator']>) => card.evaluate((el) => {
  const out: string[] = [];
  const wide = innerWidth >= 1280;
  const c = el.getBoundingClientRect();
  const w = wide ? document.querySelector('[data-booking-window]')!.getBoundingClientRect() : new DOMRect(0, 0, innerWidth, innerHeight);
  if (c.left < w.left + 7.5 || c.right > w.right - 7.5 || c.top < w.top + 7.5 || c.bottom > w.bottom - 7.5) out.push(`past the edge: ${JSON.stringify([c, w])}`);
  for (const e of el.querySelectorAll<HTMLElement>('*')) {
    if (e.closest('svg')) continue;
    const r = e.getBoundingClientRect();
    const name = `${e.tagName} ${e.getAttribute('aria-label') ?? e.textContent}`.slice(0, 60);
    if (r.left < c.left - 1 || r.right > c.right + 1) out.push(`sticks out: ${name}`);
    if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') out.push(`cut off: ${name}`);
    if (e.matches('button') && (r.height < 43.5 || r.width < 43.5)) out.push(`small: ${name}`);
  }
  // What must be in sight, whole, whatever the list does.
  for (const e of el.querySelectorAll<HTMLElement>('h2, h2 + p, [aria-label=Close], button[data-choice]:not(li *)')) {
    const r = e.getBoundingClientRect();
    if (r.top < c.top || r.bottom > c.bottom) out.push(`out of sight: ${e.textContent}`);
  }
  return out;
});
const askingTimes = (page: Page) => page.locator('[data-time][aria-haspopup]:not([aria-label*="picked"])');
const placesOf = (page: Page) => times(page).evaluateAll((all) => all.map((t) => { const r = t.getBoundingClientRect(); return [Math.round(r.x), Math.round(r.y)]; }));

const SIZES = [[320, 568], [375, 553], [390, 664], [420, 844], [768, 1024], [1024, 768], [1280, 641], [1366, 641], [1366, 768], [1920, 1080]] as const;
for (const [width, height] of SIZES)
  for (const text of [100, 200])
    for (const scheme of ['light', 'dark'] as const)
      test(`who teaches, ${width}x${height}, ${text}%, ${scheme}: whole and in reach, at every edge`, async ({ browser }) => {
        const page = await openPage(browser, { width, height, text, scheme });
        await page.getByRole('button', { name: width < 1024 ? 'Book' : /^Book a lesson$/, exact: true }).first().click();
        await find(page, 'Hannah Lane');
        await button(page, 'The week after').click();
        await quiet(page);
        const count = await askingTimes(page).count();
        expect(count).toBeGreaterThan(0);
        const name = `ask-${width}-${height}-${text}-${scheme}`;
        // The corners and the middle of what can be pressed.
        for (const n of [...new Set([0, Math.floor(count / 2), count - 1])]) {
          await askingTimes(page).nth(n).scrollIntoViewIfNeeded();
          const before = await placesOf(page);
          await askingTimes(page).nth(n).click();
          expect(await badCard(asks(page)), `time ${n}`).toEqual([]);
          expect(await placesOf(page), 'the times stand where they were').toEqual(before);
          if (n === 0) await shot(page, name);
          await page.keyboard.press('Escape');
          await expect(asks(page)).toHaveCount(0);
          // The next one can be scrolled to the same spot, where so soon it would be a double tap.
          await page.waitForTimeout(420);
        }
        const last = askingTimes(page).last();
        await last.scrollIntoViewIfNeeded();
        const id = (await last.getAttribute('data-time'))!;
        await pressTime(page, last, 1);
        await quiet(page);
        await page.locator(`[data-time="${id}"]`).click();
        expect(await badCard(changes(page))).toEqual([]);
        await expect(people(changes(page)).nth(1)).toHaveAccessibleName(/, chosen$/);
        await shot(page, `${name}-change`);
        await page.close();
      });

for (const [width, height] of [[390, 664], [1366, 768]] as const)
  test(`who teaches, ${width}x${height}, as in the pictures: one is picked, and the next one says who has it`, async ({ browser }) => {
    const page = await openPage(browser, { width, height });
    await page.getByRole('button', { name: width < 1024 ? 'Book' : /^Book a lesson$/, exact: true }).first().click();
    await find(page, 'Hannah Lane');
    await button(page, 'The week after').click();
    await quiet(page);
    const id = (await askingTimes(page).nth(1).getAttribute('data-time'))!;
    const name = await pressTime(page, askingTimes(page).nth(1), 1);
    await quiet(page);
    await expect(page.locator(`[data-time="${id}"]`)).toContainText(name!);
    await shot(page, `ask-${width}-picked`);
    if (width < 1024) await button(page, 'Add lesson 2').click();
    await quiet(page);
    await askingTimes(page).last().click();
    await expect(people(asks(page)).filter({ hasText: name! })).toHaveAccessibleName(/teaches lesson 1$/);
    await shot(page, `ask-${width}-next`);
    await page.close();
  });

for (const [width, height] of [[390, 664], [844, 390], [1366, 641]] as const)
  test(`who teaches, ${width}x${height}, twelve instructors: the list scrolls, the rest stays`, async ({ browser }) => {
    const page = await openPage(browser, { width, height });
    await page.route('**/find-slots-ranked', async (route) => {
      // The made-up ones can't be sent back as picked: the server doesn't know them.
      const answer = await route.fetch({ postData: { ...route.request().postDataJSON(), picked: undefined } });
      const body = await answer.json();
      const slots = body.data as { date: string; startTimeLocal: string; instructorId: string; instructorName: string }[];
      const seen = new Set<string>();
      body.data = slots.filter((s) => !seen.has(s.date + s.startTimeLocal) && seen.add(s.date + s.startTimeLocal))
        .flatMap((s) => Array.from({ length: 12 }, (_, i) => ({ ...s, instructorId: `x${i}`, instructorName: `${i % 3 ? 'Testa' : 'Bartholomew-Alexander'} Number${i + 1}` })));
      await route.fulfill({ response: answer, json: body });
    });
    await page.getByRole('button', { name: width < 1024 ? 'Book' : /^Book a lesson$/, exact: true }).first().click();
    await find(page, 'Hannah Lane');
    await pressTime(page, askingTimes(page).first(), 11);
    await quiet(page);
    await page.locator('[data-time][aria-label*="picked"]').click();
    const card = changes(page);
    expect(await badCard(card)).toEqual([]);
    await people(card).last().scrollIntoViewIfNeeded();
    for (const what of [card.getByRole('heading', { name: 'Lesson 1' }), card.getByRole('button', { name: 'Close', exact: true }), card.getByRole('button', { name: 'Remove this lesson' }), people(card).last()]) await expect(what).toBeInViewport({ ratio: 0.99 });
    await shot(page, `ask-many-${width}`);
    await page.close();
  });

for (const width of [390, 1366])
  test(`who teaches, ${width}px: a fast double press chooses nobody; X, a press outside and Back close only it`, async ({ browser }) => {
    const page = await openPage(browser, { width, height: width === 390 ? 664 : 768 });
    await page.getByRole('button', { name: width === 390 ? 'Book' : /^Book a lesson$/, exact: true }).first().click();
    await find(page, 'Hannah Lane');
    await button(page, 'The week after').click();
    await quiet(page);
    // Where a name will be, on a phone: the last of the times.
    const time = askingTimes(page).last();
    await time.scrollIntoViewIfNeeded();
    const b = await box(time);
    const [x, y] = [b.x + 30, b.y + b.height / 2];
    if (width === 390) { await page.touchscreen.tap(x, y); await page.touchscreen.tap(x, y); } else await time.dblclick();
    await expect(asks(page)).toBeVisible();
    await expect(page.locator('[data-time][aria-label*="picked"]')).toHaveCount(0);
    await page.waitForTimeout(450);
    const id = (await time.getAttribute('data-time'))!;
    const same = page.locator(`[data-time="${id}"]`);
    for (const how of ['X', 'outside', 'Back', 'Escape']) {
      if (!(await asks(page).count())) await same.click();
      await expect(asks(page)).toBeVisible();
      await page.waitForTimeout(450);
      if (how === 'X') await asks(page).getByRole('button', { name: 'Close', exact: true }).click();
      else if (how === 'outside') await page.mouse.click(8, 8);
      else if (how === 'Back') await page.goBack();
      else await page.keyboard.press('Escape');
      await expect(asks(page)).toHaveCount(0);
      await expect(heading(page, 'Book Hannah Lane'), how).toBeVisible();
      await expect(same, how).toBeFocused();
      await expect(page.locator('[data-time][aria-label*="picked"]')).toHaveCount(0);
      await page.waitForTimeout(450);
    }
    await page.close();
  });

for (const bar of [false, true])
  test(`who teaches, ${bar ? 'TEST bar' : 'no bar'}, a clock over the page: the dark reaches every edge, also under them`, async ({ browser }) => {
    const page = await openForm(browser, { bar, clock: true });
    await find(page, 'Hannah Lane');
    await askingTimes(page).first().click();
    expect(await box(page.getByTestId('menu-veil'))).toEqual({ x: 0, y: 0, width: 390, height: 664 });
    expect(await page.getByTestId('menu-veil').evaluate((el) => getComputedStyle(el).backdropFilter)).toBe('blur(6px)');
    const card = await box(asks(page));
    expect(card.y).toBeGreaterThanOrEqual(CLOCK + (bar ? 28 : 0));
    // Above the strip at the bottom of an iPhone.
    expect(card.y + card.height).toBeLessThanOrEqual(664 - 34);
    await shot(page, `ask-clock-${bar ? 'bar' : 'nobar'}`);
    await page.close();
  });

// ---- For real -----------------------------------------------------------------------------

let made = 0;
async function newStudent(request: APIRequestContext, name: string) {
  const run = `${Date.now()}`.slice(-6) + ++made + Math.floor(Math.random() * 90 + 10);
  const res = await request.post(`${API}/students`, { headers: headers(), data: { fullName: `${name} Run${run}`, email: `phone${run}@example.com`, phone: '(555) 010-0042', dateOfBirth: '1995-01-01', addressLine1: '1 Test St', city: 'Los Angeles', state: 'CA', zipCode: '90001' } });
  expect(res.status()).toBe(201);
  const { data } = await res.json();
  return { id: data.id as string, name: `${name} Run${run}` };
}
const get = async (request: APIRequestContext, url: string) => (await (await request.get(`${API}${url}`, { headers: headers() })).json()).data;

for (const [i, role] of (['owner', 'staff'] as const).entries())
  for (const [j, width] of [390, 1366].entries())
    for (const count of [1, 2, 3])
      test(`${role}, ${width}px: ${count} booked and paid for real, with somebody who isn't the first in the list`, async ({ browser, request }) => {
        const { id, name } = await newStudent(request, 'Pat');
        const page = await openPage(browser, { width, height: width === 390 ? 664 : 768, role });
        if (width === 390) await page.getByRole('button', { name: 'Book', exact: true }).click();
        else await page.getByRole('button', { name: /^Book a lesson$/ }).first().click();
        // By now the list knows them too; the search is the surer way.
        const posts: { url: string; body: Record<string, unknown> }[] = [];
        page.on('request', (r) => { if (r.method() === 'POST' && /\/lessons(\/several)?$/.test(r.url())) posts.push({ url: r.url().replace(/.*\/api\/v1/, ''), body: r.postDataJSON() }); });
        await find(page, name);
        // Weeks of its own, as they run side by side.
        for (let w = 0; w < 1 + (i * 2 + j) * 3 + count; w += 1) { await button(page, 'The week after').click(); await quiet(page); }
        const who: (string | null)[] = [];
        if (width === 390) {
          who.push(await first(page, -1));
          for (let n = 2; n <= count; n += 1) who.push(await addNext(page, n, -1));
        } else {
          const days = [...new Set(await times(page).evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.time!.slice(0, 10))))];
          for (const d of days.slice(0, count)) { who.push(await pressTime(page, page.locator(`[data-time^="${d}"]`).first(), -1)); await quiet(page); }
        }
        await goOn(page);
        await choose(page, 'Zelle');
        await shot(page, `real-${role}-${width}-${count}-check`);
        const owed = 150 * count;
        await button(page, `Record $${owed} and book${count > 1 ? ` ${count} lessons` : ''}`).dblclick();
        await expect(heading(page, count > 1 ? `${count} lessons booked` : 'Lesson booked')).toBeFocused();
        expect(posts).toHaveLength(1);
        expect(posts[0].url).toBe(count > 1 ? '/lessons/several' : '/lessons');
        expect(Object.keys(posts[0].body).sort()).toEqual(count > 1
          ? ['cost', 'duration', 'lessons', 'notes', 'payment', 'studentId']
          : ['cost', 'date', 'duration', 'endTime', 'instructorId', 'lessonNumber', 'lessonType', 'payment', 'pickupAddress', 'startTime', 'studentId', 'vehicleId']);
        const lessons = (await get(request, `/lessons/student/${id}`)) as { cost: string; date: string; instructorId: string }[];
        const staff = (await get(request, '/instructors')) as { id: string; fullName: string }[];
        const payments = (await get(request, `/payments/student/${id}`)) as { amount: string; paymentMethod: string; createdBy: string }[];
        expect(lessons.map((l) => l.cost)).toEqual(Array(count).fill('150.00'));
        // Who was pressed is who was saved, and they weren't all the only one.
        expect(who.some((name) => name !== null)).toBe(true);
        const saved = [...lessons].sort((a, b) => a.date.localeCompare(b.date)).map((l) => staff.find((s) => s.id === l.instructorId)?.fullName);
        who.forEach((name, n) => name && expect(saved[n]).toBe(name));
        expect(payments.map((p) => [p.amount, p.paymentMethod, p.createdBy])).toEqual([[`${owed}.00`, 'zelle', sessions[role].id]]);
        await page.waitForTimeout(150);
        expect(await problems(page)).toEqual([]);
        await shot(page, `real-${role}-${width}-${count}-booked`);
        await button(page, 'Book another').click();
        await expect(times(page).first()).toBeVisible();
        await button(page, 'Close').or(button(page, 'Back')).first().click();
        await page.close();
      });
