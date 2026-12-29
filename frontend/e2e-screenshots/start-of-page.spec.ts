import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type APIRequestContext, type Browser, type Locator, type Page } from '@playwright/test';
import { pressTime } from './whoTeaches';

/**
 * After a lesson is booked or moved the page under the form opens at its start
 * (docs/ARCHITECTURE.md §120, TESTING.md §2.161), in a real browser: jsdom
 * doesn't scroll.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000. WRITES: students until there are 60 to book
 * for, and one or two lessons for each test, so give it a fresh copy.
 *
 *   npx playwright test -c playwright.start-of-page.config.ts --project chromium --trace off
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const MANY = 60;
const PHONE = 390;
let session: { token: string; tenantId: string };
const headers = () => ({ Authorization: `Bearer ${session.token}` });

interface Made { id: string; fullName: string }
async function student(request: APIRequestContext): Promise<Made> {
  const run = `${Date.now()}${Math.random()}`.replace(/\D/g, '').slice(5, 18);
  const res = await request.post(`${API}/students`, {
    headers: headers(),
    data: {
      fullName: `Testa Start${run}`, email: `start${run}@example.com`, phone: '(555) 010-0042', dateOfBirth: '1995-01-01',
      addressLine1: '1 Test St', city: 'Los Angeles', state: 'CA', zipCode: '90001', notes: 'A long note.\n'.repeat(12),
    },
  });
  expect(res.status()).toBe(201);
  return (await res.json()).data;
}

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const { email, password } = logins.find((l) => l.role === 'admin')!;
  session = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  // A long list of students to book for; the workers make them together.
  const { counts } = await (await request.get(`${API}/students/overview?limit=1`, { headers: headers() })).json();
  for (let i = 0; i < (MANY - counts.toBook) / test.info().config.workers; i += 1) await student(request);
});

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).filter({ visible: true });
const times = (page: Page) => page.locator('[data-time]');
/** The booking form, or a dialog like it: the dialog around it has no size of its own. */
const form = (page: Page) => page.locator('[data-modal]');
/** Requests that aren't answered yet, by page. */
const waiting = new WeakMap<Page, Set<unknown>>();

async function newPage(browser: Browser, width: number, height = width === PHONE ? 844 : 768) {
  const phone = width === PHONE;
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: phone, isMobile: phone });
  await page.addInitScript(([token, tenantId]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
  }, [session.token, session.tenantId]);
  const asked = new Set<unknown>();
  waiting.set(page, asked);
  page.on('request', (r) => void (r.url().includes('/api/v1/') && asked.add(r)));
  for (const end of ['requestfinished', 'requestfailed'] as const) page.on(end as 'requestfinished', (r) => void asked.delete(r));
  return page;
}

/** What goes to its start: the page, or in Side by side the student. */
const place = (page: Page) =>
  page.evaluate(() => Math.round((document.querySelector('[data-testid=side-student]') ?? document.querySelector('main'))!.scrollTop * 100) / 100);
const scrollTo = async (page: Page, part: number) => {
  await page.evaluate((part) => {
    const area = (document.querySelector('[data-testid=side-student]') ?? document.querySelector('main'))!;
    area.scrollTop = Math.round((area.scrollHeight - area.clientHeight) * part);
  }, part);
  return place(page);
};
/** Everything that was asked for is there, and nothing more is asked. */
const loaded = async (page: Page) => {
  let quiet = 0;
  await expect.poll(() => (quiet = waiting.get(page)!.size ? 0 : quiet + 1), { intervals: [60], timeout: 20_000 }).toBeGreaterThan(5);
  await expect(page.locator('main .animate-pulse')).toHaveCount(0);
};
/** Pressed where it is: Playwright's own click would scroll it into view first. */
const press = async (at: Locator) => {
  const box = await at.boundingBox();
  const { height } = at.page().viewportSize()!;
  if (box && box.y >= 0 && box.y + box.height <= height) await at.click();
  else await at.evaluate((el: HTMLElement) => el.click());
};
/** The first one that is on the screen now. */
const inView = async (all: Locator) => {
  const { height } = all.page().viewportSize()!;
  for (const one of await all.all()) {
    const box = await one.boundingBox();
    if (box && box.y > 100 && box.y + box.height < height - 110) return one;
  }
  throw new Error('None of them is on the screen');
};

/** From the open form to "Lesson booked". Each worker has a week of its own, so that they don't take each other's times. */
async function chooseTime(page: Page) {
  await expect(times(page).first()).toBeVisible();
  for (let i = 0; i <= test.info().parallelIndex || (await times(page).count()) === 0; i += 1) {
    await button(page, 'The week after').click();
    await expect(page.getByTestId('times-busy')).toHaveCount(0);
  }
  await pressTime(page, times(page).last());
}
async function book(page: Page, who: Made) {
  const search = page.getByRole('searchbox', { name: 'Find a student' });
  await expect(search.or(times(page).first())).toBeVisible();
  if (await search.isVisible()) {
    await search.fill(who.fullName);
    await button(page, new RegExp(`^${who.fullName}`)).click();
  }
  const booked = page.getByRole('heading', { name: 'Lesson booked' });
  const refused = page.getByText(/^Nothing was booked\./).filter({ visible: true }).first();
  // The tests beside this one book too: when the time or the car was just taken, another one.
  for (let tries = 0; tries < 5; tries += 1) {
    await chooseTime(page);
    if (await button(page, 'Continue').isVisible()) await button(page, 'Continue').click();
    await button(page, 'Book without payment').click();
    await expect(booked.or(refused).first()).toBeVisible();
    if (await booked.isVisible()) break;
  }
  await expect(booked).toBeFocused();
}

type Way = 'Done' | 'the X' | 'Escape' | 'Back';
const leave = async (page: Page, way: Way) => {
  if (way === 'Escape') await page.keyboard.press('Escape');
  else if (way === 'Back') {
    // The form takes its earlier steps out of the history first. A Back in that instant is used up by it (ARCHITECTURE.md §120, known limit).
    await page.waitForFunction(() => window.history.state?.usr?.over === 1);
    await page.evaluate(() => window.history.back());
  }
  else await button(page, way === 'Done' ? 'Done' : 'Close').click();
};

/** From now on: every place that is drawn without the form, what gets the focus, and what is read out. */
const watch = (page: Page) =>
  page.evaluate(() => {
    const open = () => document.querySelector('[data-modal]') !== null;
    const seen = { places: [] as number[], focused: [] as string[], said: [] as string[] };
    Object.assign(window, { seen });
    const look = () => {
      const area = document.querySelector('[data-testid=side-student]') ?? document.querySelector('main')!;
      if (!open() && seen.places[seen.places.length - 1] !== area.scrollTop) seen.places.push(area.scrollTop);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    document.addEventListener('focusin', ({ target }) => {
      const el = target as HTMLElement;
      if (!el.closest('[role=dialog]')) seen.focused.push(`${el.tagName} ${el.textContent!.slice(0, 40)}`);
    });
    const live = '[role=status], [role=alert], [aria-live]';
    const words = () => [...document.querySelectorAll(live)].map((el) => el.textContent!).filter((t) => /lesson (booked|moved|rescheduled)/i.test(t));
    let before = words();
    new MutationObserver(() => {
      const now = words();
      seen.said.push(...now.filter((t) => !before.includes(t)));
      before = now;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
const watched = (page: Page) => page.evaluate(() => (window as unknown as { seen: { places: number[]; focused: string[]; said: string[] } }).seen);

/** The form is gone and everything has loaded: the page is at its start, always was, and the focus is on its heading. */
async function atItsStart(page: Page, before: number, { heading, focus = 'H1', says, byKey }: { heading: string | RegExp; focus?: string; says?: RegExp; byKey?: boolean }) {
  await expect(form(page)).toHaveCount(0);
  await loaded(page);
  const after = await place(page);
  test.info().annotations.push({ type: 'place', description: `${before} -> ${after}` });
  const seen = await watched(page);
  expect.soft(after, 'where the page is').toBe(0);
  expect.soft(seen.places, 'every place that was drawn').toEqual([0]);
  const at = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement;
    const { boxShadow, outlineStyle, outlineColor } = getComputedStyle(el);
    return { tag: el.tagName, words: el.textContent!, ring: [boxShadow.replace(/rgba\(0, 0, 0, 0\)( 0px){4}(, )?/g, '') || 'none', outlineStyle === 'none' || outlineColor === 'rgba(0, 0, 0, 0)' ? 'none' : outlineStyle] };
  });
  expect.soft(at.tag, 'what has the focus').toBe(focus);
  expect.soft(at.words).toMatch(heading);
  if (!byKey) expect.soft(at.ring, 'no ring').toEqual(['none', 'none']);
  expect.soft(seen.focused.length, `read out: ${seen.focused.join(' | ')}`).toBe(1);
  expect.soft(seen.said.length, `announced: ${seen.said.join(' | ')}`).toBe(says ? 1 : 0);
  if (says) expect.soft(seen.said.join()).toMatch(says);
}

// ---- Every page the form opens from ---------------------------------------------

interface From {
  name: string;
  url: (who: Made) => string;
  heading: RegExp;
  focus?: string;
  /** "Lesson booked", where the page says it. */
  says?: RegExp;
  /** The view of Students. */
  students?: 'list';
  /** What is chosen on the page first. */
  choose?: (page: Page) => Promise<void>;
  open: (page: Page) => Promise<void>;
}
const bar = (page: Page) => button(page, 'Book').click();
const bookALesson = (page: Page) => press(button(page, /^Book a lesson/).first());
const cards = (page: Page) => page.getByRole('button', { name: /^Book Testa Start/ });
const card = async (page: Page) => (await inView(cards(page))).click();
/** Well down the page, with somebody to book for in view. */
const down = async (page: Page, from?: From) => {
  if (from?.open !== card) return scrollTo(page, 0.7);
  await cards(page).nth(9).evaluate((el) => el.scrollIntoView({ block: 'center' }));
  return place(page);
};
/** Another view, other dates or another filter than the page opens with. */
const choose = (...pressed: (string | RegExp)[]) => async (page: Page) => {
  for (const name of pressed) await button(page, name).first().click();
};
const OF_STUDENT = { url: (who: Made) => `/students/${who.id}`, heading: /^Testa Start/, says: /^Lesson booked$/, open: bookALesson };

const PAGES: Record<number, From[]> = {
  [PHONE]: [
    { name: 'a student', ...OF_STUDENT },
    { name: 'Students, Book in the bar', url: () => '/students', heading: /^Students$/, open: bar },
    { name: 'Students, a row', url: () => '/students', heading: /^Students$/, says: /^Lesson booked$/, choose: choose(/^To book/), open: card },
    { name: 'Lessons, days', url: () => '/lessons', heading: /^Lessons$/, choose: choose('Next week'), open: bar },
    { name: 'Lessons, month', url: () => '/lessons', heading: /^Lessons$/, choose: choose('Month', 'Next month'), open: bar },
    { name: 'Lessons, list', url: () => '/lessons', heading: /^Lessons$/, choose: choose('List'), open: bar },
    { name: 'Home', url: () => '/', heading: /day$/, open: bar },
    { name: 'Payments', url: () => '/payments', heading: /^Payments/, open: bar },
    { name: 'Settings', url: () => '/settings', heading: /^Settings$/, open: bar },
  ],
  1366: [
    { name: 'a student', ...OF_STUDENT },
    { name: 'Students, cards', url: () => '/students', heading: /^Students$/, says: /^Lesson booked$/, choose: choose(/^To book/), open: card },
    { name: 'Students, list', url: () => '/students', heading: /^Students$/, says: /^Lesson booked$/, students: 'list' as const, choose: choose(/^To book/), open: card },
    ...[['Day', 'Next day'], ['Week', 'Next week'], ['Month', 'Next month'], ['List']].map((pressed) => ({
      name: `Lessons, ${pressed[0].toLowerCase()}`, url: () => '/lessons', heading: /^Lessons$/, says: /Lesson booked successfully!/, choose: choose(...pressed), open: bookALesson,
    })),
    { name: 'Home', url: () => '/', heading: /day$/, open: bookALesson },
  ],
};
const HEIGHT: Record<number, number> = { [PHONE]: 844, 1366: 640 };

async function start(browser: Browser, width: number, from: From, who: Made, height = HEIGHT[width]): Promise<{ page: Page; before: number }> {
  const page = await newPage(browser, width, height);
  if (from.students) await page.addInitScript((view) => localStorage.setItem('students_view', view), from.students);
  await page.goto(from.url(who));
  // "less than a minute ago" becomes "1 minute ago" during the test: on one line, so that no row gets another height.
  if (from.students) await page.addStyleTag({ content: 'main td:last-child span { white-space: nowrap !important }' });
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await loaded(page);
  await from.choose?.(page);
  await loaded(page);
  const before = await down(page, from);
  if (before > 20) return { page, before };
  // A day with few lessons fits on the screen: then on a smaller one. Opened anew, as a window that gets shorter looks like a keyboard that opens.
  expect(height, 'there is something to scroll').toBeGreaterThan(300);
  await page.close();
  return start(browser, width, from, who, height - 60);
}
/** The view, the day or month, the filters and what was searched for. */
const chosen = (page: Page) =>
  page.evaluate(() => [
    ...[...document.querySelectorAll('main [aria-pressed=true], main [aria-current=true]')].map((el) => el.textContent!.replace(/ [\d,]+$/, '')),
    ...[...document.querySelectorAll('main table')].map((el) => el.getAttribute('aria-label')),
    ...[...document.querySelectorAll<HTMLInputElement>('main input, main select')].map((el) => el.value),
  ].join('; '));

for (const width of [PHONE, 1366])
  for (const from of PAGES[width])
    for (const way of ['Done', 'the X', 'Escape', 'Back'] as Way[]) {
      // A phone has no X on "Lesson booked".
      if (width === PHONE && way === 'the X') continue;
      test(`${width}px, ${from.name}: left as it was without booking, at its start after booking, ${way}`, async ({ browser, request }) => {
        const who = await student(request);
        const { page, before } = await start(browser, width, from, who);
        const url = page.url();
        const was = await chosen(page);
        await from.open(page);
        await expect(form(page)).toBeVisible();
        expect.soft(await place(page), 'under the form').toBe(before);
        await leave(page, way === 'Done' ? 'the X' : way);
        await expect(form(page)).toHaveCount(0);
        await loaded(page);
        expect.soft(await place(page), 'closed without booking').toBe(before);

        expect(await down(page, from)).toBeGreaterThan(20);
        await from.open(page);
        await book(page, who);
        await watch(page);
        await leave(page, way);
        await atItsStart(page, before, { ...from, byKey: way === 'Escape' });
        expect([page.url(), await chosen(page)]).toEqual([url, was]);
        await page.close();
      });
    }

// ---- Moving ----------------------------------------------------------------------

/** A lesson of their own, booked by the server itself. */
async function lessonFor(request: APIRequestContext, who: Made) {
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
  // Far from the weeks the forms are booked in.
  let from = 42 + test.info().parallelIndex * 7;
  const find = async () => (await (await request.post(`${API}/availability/find-slots-ranked`, { headers: headers(), data: { studentId: who.id, startDate: day(from), endDate: day(from + 6), duration: 120, pickupZip: '90001' } })).json()).data;
  let found = await find();
  for (; found.length === 0 && from < 90; found = await find()) from += 7;
  const slot = found[Math.floor(Math.random() * found.length)];
  const res = await request.post(`${API}/lessons`, {
    headers: headers(),
    data: { studentId: who.id, instructorId: slot.instructorId, date: slot.date, startTime: `${slot.startTimeLocal}:00`, endTime: `${slot.endTimeLocal}:00`, duration: 120, cost: 70, pickupAddress: '1 Test St, Los Angeles, CA, 90001', lessonType: 'behind_wheel', vehicleId: null, lessonNumber: 1 },
  });
  expect(res.status()).toBe(201);
}
async function move(page: Page) {
  await expect(page.getByText('Now booked')).toBeVisible();
  await chooseTime(page);
  await watch(page);
  await button(page, 'Move the lesson').click();
}
const MOVED = { says: /rescheduled/i };

for (const width of [PHONE, 1366]) {
  test(`${width}px: moved from the lesson details over a student's page`, async ({ browser, request }) => {
    const who = await student(request);
    await lessonFor(request, who);
    const { page } = await start(browser, width, PAGES[width][0], who);
    // Not so far that the lesson is out of sight.
    const before = await scrollTo(page, 0.25);
    expect(before).toBeGreaterThan(20);
    const next = page.locator('main').getByRole('button', { name: /AM|PM/ }).first();
    await press(next);
    await press(button(page, 'Reschedule').last());
    // Closed without moving: as it was.
    await expect(page.getByText('Now booked')).toBeVisible();
    await leave(page, 'the X');
    await expect(form(page)).toHaveCount(0);
    await loaded(page);
    expect.soft(await place(page)).toBe(before);
    await press(next);
    await press(button(page, 'Reschedule').last());
    await move(page);
    await atItsStart(page, before, { heading: /^Testa Start/, ...MOVED });
    await page.close();
  });

  test(`${width}px: moved from Lessons, list`, async ({ browser, request }) => {
    const who = await student(request);
    await lessonFor(request, who);
    const { page, before } = await start(browser, width, PAGES[width].find((p) => p.name === 'Lessons, list')!, who);
    // The search keeps the list short: a small window, so that there is something to scroll.
    await page.setViewportSize({ width, height: 420 });
    await page.getByRole('textbox', { name: 'Search lessons' }).fill(who.fullName);
    const row = page.locator('main').getByRole('button', { name: new RegExp(who.fullName) }).first();
    await expect(row).toBeVisible();
    await loaded(page);
    await scrollTo(page, 1);
    expect(before).toBeGreaterThan(20);
    await press(row);
    await press(button(page, 'Reschedule').last());
    await move(page);
    await atItsStart(page, before, { heading: /^Lessons$/, ...MOVED });
    // What was searched for is still there.
    await expect(page.getByRole('textbox', { name: 'Search lessons' })).toHaveValue(who.fullName);
    await page.close();
  });
}

test("390px: moved from the open Lessons part, which keeps its place; the page under it is at its start", async ({ browser, request }) => {
  const who = await student(request);
  await lessonFor(request, who);
  const { page, before } = await start(browser, PHONE, PAGES[PHONE][0], who);
  await (await inView(page.getByRole('button', { name: /^(Lessons|Notes|Programs)/ }).filter({ hasText: 'Lessons' }))).click();
  const part = page.getByRole('dialog', { name: 'Lessons' });
  await part.getByRole('button', { name: /^Reschedule/ }).click();
  await move(page);
  await expect(form(page)).toHaveCount(0);
  await expect(part).toBeVisible();
  await loaded(page);
  expect(await part.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await watch(page);
  await leave(page, 'Back');
  await expect(part).toHaveCount(0);
  await atItsStart(page, before, { heading: /^Testa Start/ });
  await page.close();
});

// ---- Side by side ------------------------------------------------------------------

for (const width of [1366, 1920])
  test(`${width}px, Side by side: the student goes to the start, the list keeps its place`, async ({ browser }) => {
    const page = await newPage(browser, width, 700);
    await page.addInitScript(() => localStorage.setItem('students_view', 'side'));
    await page.goto('/students');
    const list = page.getByTestId('side-scroll');
    const right = page.getByTestId('side-student');
    await expect(right.getByTestId('who')).toBeVisible();
    await loaded(page);
    const at = () => list.evaluate((el) => el.scrollTop);
    const rows = page.locator('button[data-row]');
    const row = rows.filter({ hasText: 'Testa Start' }).nth(10);
    await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    expect(await at()).toBeGreaterThan(100);
    const id = (await row.getAttribute('data-student'))!;
    const next = await rows.evaluateAll((all, id) => all[all.findIndex((el) => (el as HTMLElement).dataset.student === id) + 1].getAttribute('data-student')!, id);
    await row.click();
    await expect(right.locator('h2').first()).toContainText('Testa Start');
    await loaded(page);
    const before = await scrollTo(page, 0.7);
    expect(before).toBeGreaterThan(20);
    const kept = await at();
    await bookALesson(page);
    await leave(page, 'Escape');
    await expect(form(page)).toHaveCount(0);
    await loaded(page);
    expect.soft([await place(page), await at()]).toEqual([before, kept]);

    await bookALesson(page);
    await book(page, { id, fullName: '' });
    await watch(page);
    await leave(page, 'Done');
    await atItsStart(page, before, { heading: /^Testa Start/, focus: 'H2', says: /^Lesson booked$/ });
    // They went out of "Next step", so the list is another one; the next student is in view.
    await expect(page.locator(`button[data-row][data-student="${next}"]`)).toBeInViewport();
    expect.soft(Math.abs((await at()) - kept)).toBeLessThan(70);

    // And moved.
    const again = await scrollTo(page, 0.7);
    await press(right.getByRole('button', { name: /^Reschedule/ }).first());
    await move(page);
    await atItsStart(page, again, { heading: /^Testa Start/, focus: 'H2', ...MOVED });
    await page.close();
  });

// ---- More than one, slow answers, and a hand -----------------------------------------

for (const width of [PHONE, 1366])
  for (const second of ['booked', 'given up', 'given up with something typed'])
    test(`${width}px: "Book another lesson", ${second}`, async ({ browser, request }) => {
      const who = await student(request);
      const { page, before } = await start(browser, width, PAGES[width][0], who);
      await bookALesson(page);
      await book(page, who);
      await button(page, 'Book another').click();
      if (second === 'booked') {
        await book(page, who);
        await watch(page);
        await leave(page, 'Done');
      } else {
        await expect(page.getByTestId('times-busy')).toHaveCount(0);
        if (second !== 'given up') await pressTime(page, times(page).first());
        await watch(page);
        await leave(page, 'Escape');
        if (second !== 'given up') await button(page, 'Leave').click();
      }
      await atItsStart(page, before, { ...PAGES[width][0], says: second === 'booked' ? /^Lesson booked$/ : undefined, byKey: second === 'given up' });
      await page.close();
    });

for (const width of [PHONE, 1366])
  for (const from of [PAGES[width][0], PAGES[width][1]])
    for (const byHand of [false, true])
      test(`${width}px, ${from.name}, answers after a second: ${byHand ? 'a scroll by hand is left alone' : 'still at its start'}`, async ({ browser, request }) => {
        const who = await student(request);
        const { page, before } = await start(browser, width, from, who);
        await from.open(page);
        await book(page, who);
        await loaded(page);
        await page.route('**/api/v1/**', async (route) => {
          await new Promise((go) => setTimeout(go, 1000));
          await route.continue();
        });
        await watch(page);
        await leave(page, 'Done');
        await expect(form(page)).toHaveCount(0);
        if (!byHand) return void (await atItsStart(page, before, from).then(() => page.close()));
        // A finger can't be played in every browser; a wheel does the same to the page.
        await page.evaluate(() => {
          const main = document.querySelector('main')!;
          main.dispatchEvent(new Event('touchstart', { bubbles: true }));
          main.scrollTop = 60;
        });
        await loaded(page);
        expect(await place(page)).toBe(60);
        await page.close();
      });

test('390px: Students that were just come back to, still on their way to the old place', async ({ browser, request }) => {
  const who = await student(request);
  const { page, before } = await start(browser, PHONE, PAGES[PHONE][1], who);
  await (await inView(page.locator('main [data-student]').filter({ hasText: /^Testa Start/ }))).click();
  await expect(button(page, /^Book a lesson/).first()).toBeVisible();
  await button(page, 'Back').first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Students' })).toBeVisible();
  expect(await place(page)).toBe(before);
  await bar(page);
  await book(page, who);
  await watch(page);
  await leave(page, 'Done');
  await atItsStart(page, before, PAGES[PHONE][1]);
  // Without a booking, coming back is as it was: where it was left.
  const again = await scrollTo(page, 0.4);
  await (await inView(page.locator('main [data-student]').filter({ hasText: /^Testa Start/ }))).click();
  await expect(button(page, /^Book a lesson/).first()).toBeVisible();
  await button(page, 'Back').first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Students' })).toBeVisible();
  await loaded(page);
  expect(await place(page)).toBe(again);
  await page.close();
});

test('1024px, the week: its grid keeps its place', async ({ browser, request }) => {
  const who = await student(request);
  const { page, before } = await start(browser, 1366, PAGES[1366].find((p) => p.name === 'Lessons, week')!, who);
  await page.setViewportSize({ width: 1024, height: 440 });
  const grid = page.locator('main table').locator('..');
  await grid.evaluate((el) => { el.scrollLeft = 40; });
  const kept = await grid.evaluate((el) => el.scrollLeft);
  expect(kept).toBeGreaterThan(0);
  await scrollTo(page, 1);
  await bookALesson(page);
  await book(page, who);
  await watch(page);
  await leave(page, 'Done');
  await atItsStart(page, before, PAGES[1366].find((p) => p.name === 'Lessons, week')!);
  expect(await grid.evaluate((el) => el.scrollLeft)).toBe(kept);
  await page.close();
});
