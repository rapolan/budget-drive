import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { formProblems as problems } from './formProblems';
import { asks, people, pressTime } from './whoTeaches';

/**
 * Only a person chooses the instructor (docs/ARCHITECTURE.md §130, TESTING.md §2.176),
 * for real: the LAST name in the list is pressed, and held against what was saved. As
 * owner and staff, on a phone and a laptop: from the student's page, from the Book
 * button, three together, and a lesson that is moved. Then the chosen instructor's
 * time is booked by somebody else before the search is repeated.
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000,
 * after booking-phone-fill.sql and then only-a-person-fill.sql:
 *   psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/only-a-person-fill.sql
 *   npx playwright test -c playwright.only-a-person.config.ts --trace off
 * WRITES: lessons, in weeks of its own. For a second run start the local copy again.
 * E2E_SHOTS=<folder> saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
const ROLES = ['owner', 'staff'] as const;
type Role = (typeof ROLES)[number];
const sessions = {} as Record<Role, { token: string; tenantId: string }>;
const headers = () => ({ Authorization: `Bearer ${sessions.owner.token}` });
let ids: Record<string, string>;
let staff: { id: string; fullName: string }[];

const get = async (request: APIRequestContext, url: string) => (await (await request.get(`${API}${url}`, { headers: headers() })).json()).data;
test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  for (const role of ROLES) {
    const { email, password } = logins.find((l) => l.role === role)!;
    const { data } = await (await request.post(`${API}/auth/login`, { data: { email, password } })).json();
    sessions[role] = { token: data.token, tenantId: data.tenantId };
  }
  const rows = (await get(request, '/students/overview?limit=100&search=Tia')) as { id: string; fullName: string }[];
  ids = Object.fromEntries(rows.map((r) => [r.fullName, r.id]));
  staff = await get(request, '/instructors');
});

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const form = (page: Page) => page.getByRole('dialog', { name: /^(Book|Move) a lesson/ });
const menu = (page: Page) => form(page).getByRole('combobox', { name: 'Instructor' }).first();
const times = (page: Page) => page.locator('[data-time]');
const at = (page: Page, id: string) => page.locator(`[data-time="${id}"]`);
const quiet = (page: Page) => expect(page.getByTestId('times-busy')).toHaveCount(0);
const shot = async (page: Page, name: string) => { if (SHOTS) { await page.waitForTimeout(150); await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); } };
const goOn = async (page: Page) => {
  const next = button(page, 'Continue');
  if (await next.count()) await next.click();
  await expect(page.getByTestId('lesson-payment')).toBeVisible();
  await expect(page.getByText('Getting the price and what is owed.')).toHaveCount(0);
};
const weeksOn = async (page: Page, weeks: number) => { for (let i = 0; i < weeks; i += 1) { await button(page, 'The week after').click(); await quiet(page); } };
async function openPage(browser: Browser, width: number, role: Role, to: string) {
  const phone = width < 1024;
  const page = await browser.newPage({ viewport: { width, height: phone ? 844 : 768 }, hasTouch: phone, isMobile: phone, deviceScaleFactor: SHOTS ? 2 : 1, reducedMotion: 'reduce' });
  await page.addInitScript(([token, tenantId]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
  }, [sessions[role].token, sessions[role].tenantId]);
  await page.goto(to);
  return page;
}
/** The first `count` times of different days, in the week on the screen, that several are free for. */
async function severalFree(page: Page, count = 1) {
  const days = form(page).getByRole('group', { name: 'Days' });
  const found: string[] = [];
  for (let d = 0; d < ((await days.count()) ? 7 : 1) && found.length < count; d += 1) {
    if (await days.count()) {
      // A day with nothing open can't be pressed.
      if (await days.getByRole('button').nth(d).isDisabled()) continue;
      await days.getByRole('button').nth(d).click();
    }
    const here = await times(page).evaluateAll((els) => els.filter((el) => /[2-9] instructors/.test(el.getAttribute('aria-label') ?? '')).map((el) => (el as HTMLElement).dataset.time!));
    for (const id of here) if (found.length < count && !found.some((f) => f.slice(0, 10) === id.slice(0, 10))) found.push(id);
  }
  expect(found).toHaveLength(count);
  return found.sort();
}
async function toDay(page: Page, id: string) {
  const days = form(page).getByRole('group', { name: 'Days' });
  if (await days.count()) await days.getByRole('button').nth(new Date(`${id.slice(0, 10)}T12:00:00Z`).getUTCDay()).click();
}
const pressLast = async (page: Page, id: string) => {
  await toDay(page, id);
  const who = await pressTime(page, at(page, id), -1);
  expect(who).not.toBeNull();
  await expect(at(page, id)).toHaveAccessibleName(new RegExp(`picked.*${who}|${who}.*picked`));
  return who!;
};
interface Row { id: string; date: string; startTime: string; instructorId: string; cost: string; lessonNumber: number; duration: string; pickupAddress: string }
/** What is in the database now: "2027-01-11 09:00 Renee Okafor". */
const saved = async (request: APIRequestContext, student: string) => ((await get(request, `/lessons/student/${student}`)) as (Row & { status: string })[])
  .filter((l) => l.status === 'scheduled')
  .map((l) => ({ ...l, words: `${l.date.slice(0, 10)} ${l.startTime.slice(0, 5)} ${staff.find((s) => s.id === l.instructorId)?.fullName}` }))
  .sort((a, b) => a.words.localeCompare(b.words));
const words = async (request: APIRequestContext, student: string) => (await saved(request, student)).map((l) => l.words);
/** Somebody else's lesson, from a second window. */
async function takes(request: APIRequestContext, student: string, id: string, who: string) {
  const [date, start] = id.split(' ');
  const end = `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}${start.slice(2)}`;
  const res = await request.post(`${API}/lessons`, { headers: headers(), data: {
    studentId: student, instructorId: staff.find((s) => s.fullName === who)!.id, date, startTime: `${start}:00`, endTime: `${end}:00`, duration: 60, cost: 150, lessonType: 'behind_wheel', pickupAddress: null,
  } });
  expect(res.status(), await res.text()).toBe(201);
}

for (const [i, role] of ROLES.entries())
  for (const [j, width] of [390, 1366].entries()) {
    const own = i * 2 + j;
    const wide = width === 1366;
    const who = (what: string) => `Tia ${role}${width} ${what}`;
    const again = async (page: Page) => {
      // Another length is another search.
      await page.getByRole('button', { name: /^(Change the lesson details|Lesson details: .*)$/ }).click();
      await page.getByRole('radio', { name: '1 hour' }).check({ force: true });
      await button(page, 'Show times').click();
      await quiet(page);
    };

    test(`${role}, ${width}px: from the student's page, and from the Book button`, async ({ browser, request }) => {
      const id = ids[who('Single')];
      let page = await openPage(browser, width, role, `/students/${id}`);
      await page.getByRole('button', { name: /^Book (a )?lesson/ }).filter({ visible: true }).first().click();
      await expect(times(page).first()).toBeVisible();
      await expect(menu(page)).toHaveValue('');
      await weeksOn(page, 2 + own);
      const [first] = await severalFree(page);
      await toDay(page, first);
      await at(page, first).click();
      await expect(asks(page)).toBeVisible();
      await expect(people(asks(page)).filter({ hasText: 'taught last time' })).toHaveCount(1);
      await expect(people(asks(page)).filter({ hasText: 'taught last time' })).toHaveAccessibleName(/^Marcus Webb, .*taught last time$/);
      await expect(page.locator('[data-time][aria-label*=", picked"]')).toHaveCount(0);
      await page.waitForTimeout(420);
      expect(await problems(page)).toEqual([]);
      await shot(page, `asks-${role}-${width}`);
      await page.keyboard.press('Escape');
      const one = await pressLast(page, first);
      expect(one).not.toBe('Marcus Webb');
      await goOn(page);
      await shot(page, `check-${role}-${width}`);
      await button(page, 'Book without payment').click();
      await expect(page.getByRole('heading', { name: 'Lesson booked' })).toBeVisible();
      const [before] = await saved(request, id);
      expect(before.words).toBe(`${first} ${one}`);
      // Length and place are still those of the last lesson.
      expect([Number(before.duration), before.pickupAddress]).toEqual([90, '9 School Rd, National City, CA 91950']);
      await page.close();

      page = await openPage(browser, width, role, '/');
      await page.getByRole('button', { name: wide ? /^Book a lesson$/ : 'Book', exact: true }).first().click();
      await form(page).getByRole('searchbox', { name: 'Find a student' }).fill(who('Single'));
      await form(page).getByRole('button', { name: new RegExp(`^${who('Single')}`) }).click();
      await expect(times(page).first()).toBeVisible();
      await expect(menu(page)).toHaveValue('');
      await weeksOn(page, 7 + own);
      const [next] = await severalFree(page);
      const two = await pressLast(page, next);
      await goOn(page);
      await button(page, 'Book without payment').click();
      await expect(page.getByRole('heading', { name: 'Lesson booked' })).toBeVisible();
      expect(await words(request, id)).toEqual([before.words, `${next} ${two}`].sort());
      await page.close();
      console.log(JSON.stringify({ role, width, student: { pressed: one, saved: before.words }, book: { pressed: two, saved: (await words(request, id)).find((w) => w !== before.words) } }));
    });

    test(`${role}, ${width}px: a $70 lesson is moved to somebody else`, async ({ browser, request }) => {
      const id = ids[who('Moved')];
      const day = new Date(Date.now() + (27 + own) * 7 * 86_400_000).toISOString().slice(0, 10);
      const made = await request.post(`${API}/lessons`, { headers: headers(), data: {
        studentId: id, instructorId: staff.find((s) => s.fullName === 'Marcus Webb')!.id, date: day, startTime: '14:00:00', endTime: '15:30:00', duration: 90, cost: 70, lessonType: 'behind_wheel', lessonNumber: 2, pickupAddress: null,
      } });
      expect(made.status(), await made.text()).toBe(201);
      const [before] = await saved(request, id);
      const page = await openPage(browser, width, role, `/students/${id}`);
      await page.locator('main').getByRole('button', { name: /AM|PM/ }).first().click();
      await button(page, 'Reschedule').last().click();
      await expect(page.getByText('Now booked')).toBeVisible();
      await expect(menu(page)).toHaveValue(before.instructorId);
      await menu(page).selectOption('');
      await quiet(page);
      await weeksOn(page, 22 + own);
      const there = (await severalFree(page))[0];
      await toDay(page, there);
      await at(page, there).click();
      await expect(asks(page)).toBeVisible();
      await expect(people(asks(page)).filter({ hasText: 'teaches it now' })).toHaveAccessibleName(new RegExp(`^Marcus Webb, .*teaches it now$`));
      if (wide) await expect(button(page, 'Move the lesson')).toBeDisabled();
      else await expect(button(page, 'Continue')).toHaveCount(0);
      await page.waitForTimeout(420);
      expect(await problems(page)).toEqual([]);
      await shot(page, `asks-moving-${role}-${width}`);
      await page.keyboard.press('Escape');
      const to = await pressLast(page, there);
      expect(to).not.toBe('Marcus Webb');
      await button(page, 'Move the lesson').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      const after = await saved(request, id);
      expect(after.map((l) => [l.id, l.words, l.cost, l.lessonNumber])).toEqual([[before.id, `${there} ${to}`, before.cost, before.lessonNumber]]);
      console.log(JSON.stringify({ role, width, moved: { was: before.words, pressed: to, saved: after[0].words, cost: after[0].cost } }));
      await page.close();
    });

    test(`${role}, ${width}px: three together`, async ({ browser, request }) => {
      const id = ids[who('Three')];
      const page = await openPage(browser, width, role, `/students/${id}`);
      await page.getByRole('button', { name: /^Book (a )?lesson/ }).filter({ visible: true }).first().click();
      await expect(times(page).first()).toBeVisible();
      await weeksOn(page, 12 + own);
      const want: string[] = [];
      for (const time of await severalFree(page, 3)) { want.push(`${time} ${await pressLast(page, time)}`); await quiet(page); }
      await goOn(page);
      await shot(page, `three-${role}-${width}`);
      await button(page, 'Book without payment').click();
      await expect(page.getByRole('heading', { name: '3 lessons booked' })).toBeVisible();
      expect(await words(request, id)).toEqual(want);
      console.log(JSON.stringify({ role, width, three: { pressed: want, saved: await words(request, id) } }));
      await page.close();
    });

    test(`${role}, ${width}px: the chosen instructor was booked in a second window`, async ({ browser, request }) => {
      const [id, other] = [ids[who('Taken')], ids[who('Second')]];
      const page = await openPage(browser, width, role, `/students/${id}`);
      await page.getByRole('button', { name: /^Book (a )?lesson/ }).filter({ visible: true }).first().click();
      await expect(times(page).first()).toBeVisible();
      await weeksOn(page, 17 + own);
      // One lesson.
      const [a, b, c] = await severalFree(page, 3);
      const one = await pressLast(page, a);
      await takes(request, other, a, one);
      await again(page);
      const notice = page.getByTestId('booking-notice');
      await expect(notice).toHaveText(new RegExp(`^${one} isn't free on .* any more\\. Press the time to choose somebody else\\.$`));
      await expect(page.locator('[data-time][aria-label*=", picked"]')).toHaveCount(0);
      expect(await problems(page)).toEqual([]);
      await shot(page, `taken-one-${role}-${width}`);
      console.log(JSON.stringify({ role, width, says: await notice.innerText() }));
      if (!wide) await expect(button(page, 'Continue')).toHaveCount(0);

      // Three, and the second one's instructor is gone.
      const three: string[] = [];
      for (const time of [a, b, c]) {
        await toDay(page, time);
        three.push(`${time} ${(await pressTime(page, at(page, time), -1)) ?? (await at(page, time).getAttribute('aria-label'))!.split(', ').pop()}`);
        await quiet(page);
      }
      const lost = three[1].slice(17);
      await takes(request, other, b, lost);
      await page.getByRole('button', { name: /^(Change the lesson details|Lesson details: .*)$/ }).click();
      await page.getByRole('radio', { name: '1.5 hours' }).check({ force: true });
      await button(page, 'Show times').click();
      await quiet(page);
      await expect(notice).toHaveText(new RegExp(`${lost} isn't free on .* any more, so that lesson was taken off\\. Press the time to choose somebody else\\.$`));
      await shot(page, `taken-second-${role}-${width}`);
      console.log(JSON.stringify({ role, width, says: await notice.innerText() }));
      await goOn(page);
      await expect(form(page).getByRole('list', { name: 'Lessons' }).getByRole('listitem')).toHaveCount(2);
      await shot(page, `taken-second-check-${role}-${width}`);
      await page.getByTestId('lesson-payment').locator('label').filter({ has: page.getByRole('radio', { name: 'Zelle' }) }).click();
      await expect(button(page, 'Record $300 and book 2 lessons')).toBeVisible();
      await button(page, 'Book without payment').click();
      await expect(page.getByRole('heading', { name: '2 lessons booked' })).toBeVisible();
      expect(await words(request, id)).toEqual([three[0], three[2]]);
      await page.close();
    });
  }
