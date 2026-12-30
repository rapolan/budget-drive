import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { problems } from './lookProblems';

/**
 * The number cards on Students and Lessons (docs/ARCHITECTURE.md §132, TESTING.md
 * §2.174) in a real browser: where they are, by measured positions, and the numbers
 * on them held against the database, counted here in another way than the server does.
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000,
 * after number-cards-fill.sql. E2E_DB_URL must point at bdp_local_test:
 *   psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/number-cards-fill.sql
 *   npx playwright test -c playwright.number-cards.config.ts --trace off
 * The tests called "writes" come last: they add a student and book, move, mark and
 * cancel lessons. E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const DB_URL = process.env.E2E_DB_URL ?? '';
const SHOTS = process.env.E2E_SHOTS;
const SIZES = [[390, 664], [420, 912], [375, 667], [1280, 593], [1366, 641], [1920, 945], [2560, 1300]] as const;
const NELL = 'Nell Numbers';

type Role = 'owner' | 'admin' | 'staff' | 'viewer' | 'instructor';
const sessions = {} as Record<Role, { token: string; tenantId: string }>;
let db: { query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, string | null>[] }>; connect: () => Promise<void>; end: () => Promise<void> };
test.beforeAll(async ({ request }) => {
  expect(DB_URL, 'E2E_DB_URL (bdp_local_test only)').toMatch(/\/bdp_local_test$/);
  const { logins } = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json'), 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  for (const role of ['owner', 'admin', 'staff', 'viewer', 'instructor'] as const) {
    const { email, password } = logins.find((l) => l.role === role)!;
    sessions[role] = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  }
  const { Client } = createRequire(path.resolve(process.cwd(), '../backend/package.json'))('pg');
  db = new Client({ connectionString: DB_URL });
  await db.connect();
});
test.afterAll(() => db?.end());

// The numbers, from plain rows: the dates are made by JavaScript, not by the server's SQL.
const add = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
async function counted(instructor?: string) {
  const { tenantId } = sessions.owner;
  const all = async (sql: string) => (await db.query(sql, [tenantId])).rows;
  const [{ timezone }] = await all('select timezone from tenant_settings where tenant_id = $1');
  const local = new Intl.DateTimeFormat('en-CA', { timeZone: timezone!, year: 'numeric', month: '2-digit', day: '2-digit' });
  /** Kept in UTC without saying so. */
  const dayOf = (stamp: string | null) => stamp && local.format(new Date(`${stamp.replace(' ', 'T')}Z`));
  const today = local.format(new Date());
  const month = today.slice(0, 7);
  const before = add(`${month}-01`, -1).slice(0, 7);
  const sameDay = [`${before}-${today.slice(8)}`, add(`${month}-01`, -1)].sort()[0];
  const sunday = add(today, -new Date(`${today}T00:00:00Z`).getUTCDay());

  const students = await all('select id, created_at::text, archived_at::text from students where tenant_id = $1');
  const programs = await all('select id, student_id, status, completed::text, completed_at::text from enrollments where tenant_id = $1');
  const lessons = (await all("select l.enrollment_id, l.date::text, l.status, extract(epoch from l.end_time)::text as till, extract(epoch from l.start_time)::text as start, i.full_name from lessons l left join instructors i on i.id = l.instructor_id where l.tenant_id = $1"));
  const of = (id: string | null) => programs.filter((p) => p.student_id === id);
  const active = (id: string | null) => of(id).some((p) => p.status === 'active');
  const dropped = (id: string | null) => !active(id) && of(id).some((p) => p.status === 'withdrawn');
  const finished = (inside: (day: string) => boolean) =>
    students.filter((s) => !dropped(s.id) && of(s.id).some((p) => p.completed === 'true' && p.completed_at && inside(dayOf(p.completed_at)!))).length;
  const added = (inside: (day: string) => boolean) => students.filter((s) => inside(dayOf(s.created_at)!)).length;
  const soFar = (day: string) => day.startsWith(before) && day <= sameDay;
  const thisMonth = (day: string) => day.startsWith(month) && day <= today;
  const booked = new Set(lessons.filter((l) => l.status === 'scheduled' && l.date! >= today).map((l) => programs.find((p) => p.id === l.enrollment_id)?.student_id));

  const theirs = lessons.filter((l) => !instructor || l.full_name === instructor);
  const kept = theirs.filter((l) => l.status !== 'cancelled');
  const done = theirs.filter((l) => l.status === 'completed' && l.date!.startsWith(month));
  const hours = Math.round(done.reduce((sum, l) => sum + Number(l.till) - Number(l.start), 0) / 360) / 10;
  const against = (now: number, then: number) => (now === then ? '' : `${now > then ? '+' : '−'}${Math.abs(now - then)}`);
  return {
    students: [
      { n: added(thisMonth), extra: against(added(thisMonth), added(soFar)) },
      { n: students.filter((s) => !s.archived_at && active(s.id) && booked.has(s.id)).length, extra: '' },
      { n: finished(thisMonth), extra: against(finished(thisMonth), finished(soFar)) },
    ],
    lessons: [
      { n: kept.filter((l) => l.date === today).length, extra: '' },
      { n: kept.filter((l) => l.date! >= sunday && l.date! <= add(sunday, 6)).length, extra: '' },
      { n: done.length, extra: `${hours}` },
    ],
  };
}

interface Look { size: readonly [number, number]; role?: Role; scheme?: 'light' | 'dark'; text?: number; bar?: boolean; numbers?: Record<string, number>; wait?: Promise<void>; fail?: boolean }
async function open(browser: Browser, at: '/students' | '/lessons', { size, role = 'owner', scheme = 'light', text = 100, bar = false, numbers, wait, fail }: Look) {
  const phone = size[0] < 1024;
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, colorScheme: scheme, hasTouch: phone, isMobile: phone, reducedMotion: 'reduce', deviceScaleFactor: SHOTS ? 2 : 1 });
  await page.addInitScript(([token, tenantId, percent]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    if (percent !== '100') document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${percent}%`; });
  }, [sessions[role].token, sessions[role].tenantId, String(text)]);
  if (bar)
    await page.route(/\/src\/config\/appEnv\.ts/, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/(function isStagingBuild\(\)[^{]*\{)/, '$1 return true;') });
    });
  await page.route('**/api/v1/tenant/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    if (body.data) body.data.onboardingCompletedAt ??= '2026-01-01T00:00:00.000Z';
    await route.fulfill({ response, json: body });
  });
  if (numbers || wait || fail)
    await page.route(/\/(students|lessons)\/numbers/, async (route) => {
      if (route.request().method() === 'OPTIONS') return route.continue();
      await wait;
      const headers = { 'access-control-allow-origin': '*' };
      if (fail) return route.fulfill({ status: 500, json: { success: false, message: 'no' }, headers });
      return numbers ? route.fulfill({ json: { success: true, data: numbers }, headers }) : route.continue();
    });
  await page.goto(at);
  return page;
}
const settle = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(200);
};
const cards = (page: Page) => page.getByRole('list', { name: /in numbers/ });
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

/** What the cards say, without the words: the number and the number in the extra. */
const read = (page: Page) =>
  cards(page).getByRole('listitem').evaluateAll((all) =>
    all.map((li) => {
      const seen = li.querySelector('[aria-hidden="true"]')!;
      const number = seen.querySelector('.font-semibold')!;
      const rest = [...seen.querySelectorAll('span.tabular-nums:not([data-room])')].map((e) => e.textContent!.replace(/ (on last month|hrs?)$/, '')).join();
      return { n: Number(number.textContent!.replace(/,/g, '')), extra: rest };
    })
  );
/** Where they are, and what is wrong with them. */
const look = (page: Page) =>
  cards(page).evaluate((ul) => {
    const wrong: string[] = [];
    const box = (e: Element) => e.getBoundingClientRect();
    const all = [...ul.children].map((li) => {
      const at = box(li);
      const css = getComputedStyle(li);
      if (li.scrollWidth > li.clientWidth || li.scrollHeight > li.clientHeight + 1) wrong.push(`cut off: ${li.textContent}`);
      // The words, each as wide as they are drawn.
      const words = [...li.querySelectorAll('[aria-hidden="true"] *')].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()));
      const drawn = words.map((e) => { const r = document.createRange(); r.selectNodeContents(e); return { text: e.textContent, r: r.getBoundingClientRect(), css: getComputedStyle(e) }; });
      for (const { text, r } of drawn) if (r.left < at.left + 5 || r.right > at.right - 5 || r.top < at.top || r.bottom > at.bottom) wrong.push(`sticks out: ${text}`);
      drawn.forEach((a, i) => drawn.slice(i + 1).forEach((b) => { if (a.r.left < b.r.right - 0.5 && b.r.left < a.r.right - 0.5 && a.r.top < b.r.bottom - 3 && b.r.top < a.r.bottom - 3) wrong.push(`over each other: ${a.text}, ${b.text}`); }));
      if (!/^rgb\(/.test(css.backgroundColor)) wrong.push(`not solid: ${css.backgroundColor}`);
      if (css.cursor === 'pointer' || li.querySelector('button, a, [tabindex]')) wrong.push('looks like a button');
      return { x: at.x, y: at.y, w: at.width, h: at.height, corner: parseFloat(css.borderTopLeftRadius), sizes: drawn.map((d) => parseFloat(d.css.fontSize)), icon: li.querySelectorAll('svg').length };
    });
    const main = document.querySelector('main')!;
    const title = box(main.querySelector('h1')!);
    const inner = getComputedStyle(main);
    return { all, wrong, titleBottom: title.bottom, bottom: box(ul).bottom, left: box(ul).left, right: box(ul).right, side: main.scrollWidth - main.clientWidth, padding: parseFloat(inner.paddingLeft) };
  });

for (const at of ['/students', '/lessons'] as const)
  for (const scheme of ['light', 'dark'] as const)
    test(`${at}, ${scheme}: in their place at every size, with the numbers of the database`, async ({ browser }) => {
      const expected = (await counted())[at === '/students' ? 'students' : 'lessons'];
      // More than a page of 50 of what is counted.
      expect(Math.max(...expected.map((e) => e.n))).toBeGreaterThan(50);
      for (const size of SIZES) {
        const phone = size[0] < 1024;
        const page = await open(browser, at, { size, scheme });
        const is = `${size.join('x')}`;
        await expect.poll(() => read(page), is).toEqual(expected.map((e) => (phone && at === '/lessons' && (e.n >= 100 || Number(e.extra) >= 100) && e.extra ? { ...e, extra: String(Math.round(Number(e.extra))) } : e)));
        await settle(page);
        const { all, wrong, ...rest } = await look(page);
        expect.soft(wrong, is).toEqual([]);
        expect.soft(all, is).toHaveLength(3);
        for (const c of all) {
          expect.soft(c.h, `${is}: height`).toBeCloseTo(phone ? 58 : 56, 0);
          expect.soft(c.w, `${is}: equal width`).toBeCloseTo(all[0].w, 0);
          expect.soft(c.y, `${is}: one line`).toBeCloseTo(all[0].y, 0);
          expect.soft(c.icon, is).toBe(phone ? 0 : 1);
          expect.soft(c.sizes, is).toEqual((phone ? [14, 18, 14] : [20, 15, 14]).slice(0, c.sizes.length));
          if (phone) expect.soft(c.corner, is).toBe(18);
        }
        const gap = phone ? 8 : 12;
        expect.soft(all[1].x - all[0].x - all[0].w, `${is}: gap`).toBeCloseTo(gap, 0);
        expect.soft(all[2].x - all[1].x - all[1].w, `${is}: gap`).toBeCloseTo(gap, 0);
        expect.soft(rest.side, `${is}: no sideways scroll`).toBeLessThanOrEqual(0);
        // Under the title, and above everything else on the page.
        expect.soft(all[0].y, is).toBeGreaterThanOrEqual(rest.titleBottom);
        const next = at === '/students' ? page.getByRole('textbox').or(page.getByRole('searchbox')).first() : phone ? page.getByRole('group', { name: 'View' }) : page.getByRole('main').locator('.page-card').filter({ has: page.getByRole('table') });
        expect.soft((await next.boundingBox())!.y, `${is}: above the rest`).toBeGreaterThan(rest.bottom);
        // Over the full width of what is under them.
        if (at === '/lessons' && !phone) {
          const card = (await next.boundingBox())!;
          expect.soft([rest.left, rest.right], `${is}: as wide as the calendar`).toEqual([card.x, card.x + card.width]);
          expect.soft(size[1] - card.y - card.height, `${is}: the calendar ends inside the screen`).toBeCloseTo(24, 0);
        }
        // Their own text; the page's own look is held by its own specs.
        expect.soft((await problems(page)).filter((p) => /contrast.*(month|week|Today|Booked|New|Done|Finished|hrs)$/.test(p)), is).toEqual([]);
        await shot(page, `${at.slice(1)}-${is}-${scheme}`);
        await page.close();
      }
    });

test('Lessons follows the menu: one instructor, and all of them again', async ({ browser }) => {
  for (const size of [[1366, 641], [390, 664]] as const) {
    const page = await open(browser, '/lessons', { size });
    const { lessons: all } = await counted();
    const { lessons: nell } = await counted(NELL);
    expect(nell).not.toEqual(all);
    await expect.poll(() => read(page)).toEqual(all);
    await page.getByRole('combobox', { name: 'Instructor' }).selectOption({ label: NELL });
    await expect.poll(() => read(page)).toEqual(nell);
    // Another week, and the list, count the same.
    await page.getByRole('button', { name: 'Next week' }).click();
    await settle(page);
    expect(await read(page)).toEqual(nell);
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await settle(page);
    expect(await read(page)).toEqual(nell);
    await page.close();
  }
});

test('not in Month and not in Side by side; a search on Students leaves them where they are', async ({ browser }) => {
  for (const size of [[1366, 641], [390, 664]] as const) {
    const lessons = await open(browser, '/lessons', { size });
    await expect(cards(lessons)).toBeVisible();
    await lessons.getByRole('button', { name: 'Month', exact: true }).click();
    await expect(cards(lessons)).toHaveCount(0);
    await lessons.getByRole('button', { name: 'List', exact: true }).click();
    await expect(cards(lessons)).toBeVisible();
    await lessons.close();
  }
  const page = await open(browser, '/students', { size: [1366, 641] });
  await settle(page);
  const before = await look(page);
  await page.getByRole('searchbox').fill('Count012');
  await settle(page);
  expect(await look(page)).toEqual(before);
  await page.getByRole('button', { name: 'Side by side' }).click();
  await expect(cards(page)).toHaveCount(0);
  await page.close();
});

for (const at of ['/students', '/lessons'] as const)
  test(`${at}: nothing moves when the numbers arrive, or when they don't`, async ({ browser }) => {
    for (const size of [[320, 640], [390, 664], [1024, 768], [1366, 641]] as const)
      for (const fail of [false, true]) {
        let release = () => {};
        const page = await open(browser, at, { size, fail, wait: new Promise<void>((done) => (release = done)) });
        await expect(cards(page)).toBeVisible();
        await page.waitForTimeout(1000);
        const where = async () => { const { all, bottom, wrong } = await look(page); return { bottom, wrong, boxes: all.map((c) => [c.x, c.y, c.w, c.h]) }; };
        const before = await where();
        expect(before.wrong).toEqual([]);
        release();
        await expect(cards(page).getByRole('listitem').first()).toContainText(fail ? "couldn't be loaded" : /\d/);
        await settle(page);
        expect(await where(), `${size.join('x')} ${fail ? 'failed' : ''}`).toEqual(before);
        if (fail) expect(await cards(page).getByRole('listitem').evaluateAll((all) => all.map((li) => li.querySelector('.font-semibold')!.textContent))).toEqual(['–', '–', '–']);
        await page.close();
      }
  });

test('/lessons: a busy month arrives on a phone without moving anything', async ({ browser }) => {
  for (const size of [[375, 667], [390, 664]] as const)
    for (const [doneThisMonth, minutes] of [[96, 5985], [104, 5310], [999, 59_940]]) {
      let release = () => {};
      const page = await open(browser, '/lessons', { size, numbers: { today: 188, thisWeek: 888, doneThisMonth, doneMinutesThisMonth: minutes }, wait: new Promise<void>((done) => (release = done)) });
      await expect(cards(page)).toBeVisible();
      const before = (await look(page)).all.map((c) => c.h);
      release();
      await expect(cards(page).getByRole('listitem').first()).toContainText('188');
      const { all, wrong } = await look(page);
      expect(wrong).toEqual([]);
      expect(all.map((c) => c.h), `${size.join('x')} ${doneThisMonth}`).toEqual(before);
      for (const c of all) expect(c.h).toBeCloseTo(58, 0);
      await page.close();
    }
});

const BIG = { newThisMonth: 12345, newLastMonth: 23456, lessonBooked: 10234, finishedThisMonth: 1204, finishedLastMonth: 98, today: 1234, thisWeek: 12345, doneThisMonth: 23456, doneMinutesThisMonth: 2815170 };
for (const at of ['/students', '/lessons'] as const)
  test(`${at}: large text, narrow screens and big numbers: nothing is cut off, and nothing is over anything`, async ({ browser }) => {
    for (const [size, text, numbers] of [[[320, 640], 100], [[320, 640], 200], [[390, 664], 200], [[1024, 768], 200], [[1366, 641], 200], [[320, 640], 100, BIG], [[390, 664], 100, BIG], [[1024, 768], 100, BIG], [[1366, 641], 200, BIG]] as [readonly [number, number], number, typeof BIG?][]) {
      const page = await open(browser, at, { size, text, numbers, scheme: numbers ? 'dark' : 'light' });
      await expect(cards(page).getByRole('listitem').first()).toContainText(/\d/);
      await settle(page);
      const { wrong, right, left, bottom } = await look(page);
      const is = `${size.join('x')} ${text}% ${numbers ? 'big' : ''}`;
      expect.soft(wrong, is).toEqual([]);
      expect.soft(left, is).toBeGreaterThanOrEqual(0);
      expect.soft(right, is).toBeLessThanOrEqual(size[0]);
      expect.soft(bottom, is).toBeGreaterThan(0);
      await shot(page, `${at.slice(1)}-${size.join('x')}-${text}${numbers ? '-big' : ''}`);
      await page.close();
    }
  });

for (const bar of [false, true])
  test(`Week and Day on lower and lower windows, ${bar ? 'with' : 'without'} the TEST bar: they fit until the calendar has its least height, and then the page scrolls`, async ({ browser }) => {
    const page = await open(browser, '/lessons', { size: [1366, 641], bar });
    await settle(page);
    const lowest: Record<string, number> = {};
    for (const view of ['Week', 'Day']) {
      await page.getByRole('button', { name: view, exact: true }).click();
      await settle(page);
      for (let height = 641; height >= 440; height -= 1) {
        await page.setViewportSize({ width: 1366, height });
        if (await page.evaluate(() => { const m = document.querySelector('main')!; return m.scrollHeight > m.clientHeight; })) break;
        lowest[view] = height;
      }
      await page.setViewportSize({ width: 1366, height: 641 });
    }
    console.log(`lowest window without a scroll, ${bar ? 'with' : 'without'} the TEST bar: ${JSON.stringify(lowest)}`);
    for (const view of ['Week', 'Day']) expect(lowest[view], view).toBeLessThanOrEqual(593);
    await page.close();
  });

for (const role of ['owner', 'admin', 'staff', 'viewer', 'instructor'] as const)
  test(`${role}: ${role === 'viewer' || role === 'instructor' ? 'has none, asks for none, and is refused' : 'sees them on both pages'}`, async ({ browser, request }) => {
    const office = role !== 'viewer' && role !== 'instructor';
    for (const size of [[1366, 641], [390, 664]] as const)
      for (const at of ['/students', '/lessons'] as const) {
        const asked: string[] = [];
        const page = await open(browser, at, { size, role });
        page.on('request', (r) => /\/numbers/.test(r.url()) && asked.push(r.url()));
        await page.reload();
        await settle(page);
        await expect(cards(page)).toHaveCount(office ? 1 : 0);
        expect(asked.length > 0).toBe(office);
        await page.close();
      }
    for (const which of ['students', 'lessons']) {
      const answer = await request.get(`${API}/${which}/numbers`, { headers: { Authorization: `Bearer ${sessions[role].token}` } });
      expect(answer.status(), which).toBe(office ? 200 : 403);
    }
  });

test('writes: book, move, mark and cancel, and the numbers on Lessons are right without a reload', async ({ browser }) => {
  const page = await open(browser, '/lessons', { size: [1366, 641], role: 'staff' });
  const same = async (what: string) => {
    await settle(page);
    await expect.poll(() => read(page), what).toEqual((await counted()).lessons);
    return read(page);
  };
  const start = await same('at first');
  // Another one at every run: a student has one lesson a day.
  const [{ full_name: who }] = (await db.query("select s.full_name from students s where s.tenant_id = $1 and s.full_name > 'Test Count120' and s.archived_at is null and not exists (select 1 from enrollments e join lessons l on l.enrollment_id = e.id where e.student_id = s.id and l.status = 'scheduled') order by 1 limit 1", [sessions.owner.tenantId])).rows;
  const table = page.getByRole('table', { name: /^Lessons/ });
  let reloads = 0;
  page.on('load', () => (reloads += 1));

  // Several open times open that day; there one of them is pressed.
  await table.getByRole('button', { name: /open times? for/ }).last().click();
  const time = page.getByRole('button', { name: /^Open time,/ });
  if (await time.first().waitFor({ timeout: 3000 }).then(() => true, () => false)) await time.first().click();
  await page.getByRole('dialog').getByRole('searchbox', { name: 'Find a student' }).fill(who);
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${who}`) }).click();
  await page.getByRole('button', { name: 'Book without payment' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click();
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  const booked = await same('booked');
  expect(booked[1].n).toBe(start[1].n + 1);

  // Into the week after.
  await table.getByRole('button', { name: new RegExp(`^${who},.*upcoming$`) }).last().click();
  await page.getByRole('dialog', { name: 'Lesson details' }).getByRole('button', { name: /reschedule/i }).click();
  const move = page.getByRole('dialog', { name: /^Move a lesson/ });
  await move.getByRole('button', { name: 'The week after' }).click();
  await settle(page);
  await move.locator('[data-time]').last().click();
  await move.getByRole('button', { name: 'Move the lesson' }).click();
  await expect(move).toHaveCount(0);
  expect((await same('moved'))[1].n).toBe(start[1].n);

  const mark = async (answer: string, confirm: string) => {
    await table.getByRole('button', { name: /^Test Count\d+,.*mark this$/ }).first().click();
    const panel = page.getByRole('dialog', { name: 'Lesson details' });
    await panel.getByRole('button', { name: answer, exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: confirm }).last().click();
    await expect(panel.getByRole('button', { name: answer, exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
  };
  await mark('Completed', 'Mark completed');
  expect((await same('marked'))[2].n).toBe(start[2].n + 1);
  await mark('Cancel', 'Cancel lesson');
  expect((await same('cancelled'))[0].n).toBe(start[0].n - 1);
  expect(reloads).toBe(0);
  await page.close();
});

test('writes: add a student and finish another, and the numbers on Students are right without a reload', async ({ browser }) => {
  const page = await open(browser, '/students', { size: [1366, 900] });
  const same = async (what: string) => {
    await settle(page);
    await expect.poll(() => read(page), what).toEqual((await counted()).students);
    return read(page);
  };
  const start = await same('at first');
  await page.getByRole('button', { name: 'Add a student' }).click();
  const form = page.getByRole('dialog', { name: 'Add a student' });
  const name = `Added${Date.now() % 100000}`;
  await form.getByRole('textbox', { name: 'First' }).first().fill('Test');
  await form.getByRole('textbox', { name: 'Last' }).first().fill(name);
  await form.getByRole('textbox', { name: /^email@/ }).fill(`${name.toLowerCase()}@example.com`);
  await form.getByRole('textbox', { name: 'Date of Birth' }).fill('1990-01-01');
  for (const [box, words] of [['Street address', '1 Test St'], ['City', 'Los Angeles'], ['CA', 'CA'], ['ZIP', '90001']]) await form.getByRole('textbox', { name: box, exact: true }).fill(words);
  await form.getByText('Add an emergency contact').click();
  await form.getByRole('textbox', { name: '(555) 123-4567' }).first().fill('5550100199');
  await form.getByRole('textbox', { name: 'First' }).last().fill('Test');
  await form.getByRole('textbox', { name: 'Last' }).last().fill('Contact');
  await form.getByRole('textbox', { name: '(555) 123-4567' }).last().fill('5550100198');
  await form.getByRole('button', { name: 'Create Student' }).click();
  await form.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(form).toHaveCount(0);
  expect((await same('added'))[0].n).toBe(start[0].n + 1);
  // Only an owner or an admin finishes. Not one of every fifth, who finished drivers ed this month (the fill): they count already.
  const finish = page.getByRole('main').getByRole('button', { name: /^Finish Test Count\d+[1-46-9]$/ });
  const more = page.getByRole('button', { name: 'Show more' });
  while (!(await finish.count()) && (await more.count())) { await more.first().click(); await settle(page); }
  await finish.first().click();
  await page.getByRole('dialog', { name: /^Mark .* complete\?$/ }).getByRole('button').last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await same('finished'))[2].n).toBe(start[2].n + 1);
  await page.close();
});
