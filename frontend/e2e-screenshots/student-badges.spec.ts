import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Locator, type Page } from '@playwright/test';

/**
 * The card "Badges" and the window when one is earned (docs/ARCHITECTURE.md §122,
 * TESTING.md §2.179), in a real browser: owner, staff, viewer and instructor, on a
 * phone and two laptops, with list and page side by side, light and dark, each
 * compared with the lessons in the database.
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000.
 * It loads student-badges-fill.sql itself with psql, before every test: PGPASSWORD must be set.
 *   npx playwright test student-badges --trace off
 * E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://localhost:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
const psql = (...args: string[]) => execFileSync('psql', ['-h', process.env.PGHOST ?? 'localhost', '-U', process.env.PGUSER ?? 'postgres', '-d', 'bdp_local_test', '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' }).trim();
const ROLES = ['owner', 'staff', 'viewer', 'instructor'] as const;
type Who = (typeof ROLES)[number];
const sessions = {} as Record<Who, { token: string; tenantId: string }>;
let school: string;
const fill = () => psql('-v', `tenant=${school}`, '-f', path.join('e2e-screenshots', 'student-badges-fill.sql'));

test.beforeAll(async ({ request }) => {
  const { logins } = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json'), 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const signIn = async (email: string, password: string) => (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  for (const role of ['owner', 'staff', 'viewer'] as const) {
    const { email, password } = logins.find((l) => l.role === role)!;
    sessions[role] = await signIn(email, password);
  }
  school = sessions.owner.tenantId;
  fill();
  sessions.instructor = await signIn('tina.badges@example.com', logins.find((l) => l.role === 'instructor')!.password);
});
test.beforeEach(() => void fill());

const idOf = (first: string) => psql('-c', `select id from students where tenant_id='${school}' and first_name='${first}' and email like '%.badges@example.com'`);
/** The days of the completed drives, straight from the table: "Dec 9". */
const drivesOf = (first: string) => psql('-c', `select to_char(date,'Mon FMDD') from lessons l join enrollments e on e.id=l.enrollment_id where e.student_id='${idOf(first)}' and l.status='completed' order by date`).split('\n').filter(Boolean);

type Look = { width?: number; dark?: boolean; text?: number; side?: boolean };
async function open(browser: Browser, who: Who, url: string, { width = 390, dark = false, text = 100, side = false }: Look = {}) {
  const page = await browser.newPage({ viewport: { width, height: width < 1024 ? 844 : width < 1900 ? 768 : 1080 }, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await page.addInitScript(([token, tenantId, size, view]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    if (view) localStorage.setItem('students_view', 'side');
    document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${size}%`; });
  }, [sessions[who].token, sessions[who].tenantId, String(text), side ? 'side' : '']);
  await page.goto(url);
  await page.getByRole('heading', { level: 1 }).first().waitFor();
  await page.waitForLoadState('networkidle');
  return page;
}
const shot = async (page: Page, name: string, fullPage = false) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage }); };
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const card = (page: Page) => page.getByRole('region', { name: 'Badges', exact: true });
const words = (where: Locator) => where.getByRole('listitem').evaluateAll((all) => all.map((li) => [...li.querySelectorAll('[aria-hidden="true"] > span:not([data-circle])')].map((el) => el.textContent).join(': ')));
const box = async (where: Locator) => (await where.boundingBox())!;
const pageOf = (who: Who, first: string) => `${who === 'instructor' ? '/my' : ''}/students/${idOf(first)}`;
/** WCAG contrast of what is drawn: the words and the icon on what is behind them. */
const contrasts = (page: Page) =>
  card(page).evaluate((section) => {
    const rgb = (color: string) => (color.match(/[\d.]+/g) ?? []).map(Number);
    const light = (color: string) => {
      const [r, g, b] = rgb(color).slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const ratio = (a: string, b: string) => {
      const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };
    const behind = getComputedStyle(section).backgroundColor;
    return [...section.querySelectorAll('[aria-hidden="true"] > span, h2, h3')].map((el) => {
      const { color, backgroundColor } = getComputedStyle(el);
      return { circle: el.hasAttribute('data-circle'), ratio: ratio(color, rgb(backgroundColor)[3] === 0 ? behind : backgroundColor) };
    });
  });

for (const who of ROLES.filter((role) => role !== 'viewer')) for (const width of [390, 1366, 1920]) for (const dark of [false, true])
  test(`${who}, ${width}px, ${dark ? 'dark' : 'light'}: the card, in its place, as the lessons in the database say`, async ({ browser }) => {
    const page = await open(browser, who, pageOf(who, 'Ava'), { width, dark });
    await expect(card(page).getByRole('listitem')).toHaveCount(3);
    const [first, second] = drivesOf('Ava');
    expect(await words(card(page))).toEqual([`Mile One: ${first}`, `Cali Cruiser: ${second}`, 'Golden Ticket: 1 lesson to go']);
    const at = await box(card(page));
    if (who === 'instructor') {
      const [progress, phone] = [await box(page.getByText('2 lessons done, 1 to go').last()), await box(page.locator('dl'))];
      expect(at.y).toBeGreaterThan(progress.y);
      expect(phone.y).toBeGreaterThan(at.y + at.height);
    } else if (width === 390) {
      expect(at.y).toBeGreaterThan((await box(page.getByText('Next lesson'))).y);
      expect((await box(page.getByRole('button', { name: /^Lessons/ }))).y).toBeGreaterThan(at.y + at.height);
    } else {
      const [lessons, contact] = [await box(page.getByRole('region', { name: 'Lessons' })), await box(page.getByRole('region', { name: 'Contact and address' }))];
      expect(at.y).toBe(lessons.y);
      expect(at.x).toBe(contact.x);
      expect(contact.y).toBeGreaterThan(at.y + at.height);
    }
    // One row of three, each with its name on one line.
    const tops = await card(page).getByRole('listitem').evaluateAll((all) => all.map((li) => li.getBoundingClientRect().top));
    expect(new Set(tops).size).toBe(1);
    const heights = await card(page).locator('li .text-base').evaluateAll((all) => all.map((el) => el.getBoundingClientRect().height));
    expect(Math.max(...heights)).toBeLessThan(24);
    for (const { circle, ratio } of await contrasts(page)) expect(ratio).toBeGreaterThanOrEqual(circle ? 3 : 4.5);
    expect(await fits(page)).toBe(true);
    await shot(page, `card-${who}-${width}-${dark ? 'dark' : 'light'}`);
    await page.close();
  });

// A viewer has no student pages (§72): their rights are as they were.
for (const width of [390, 1366, 1920]) test(`viewer, ${width}px: is sent Home, and sees no badges`, async ({ browser }) => {
  const page = await open(browser, 'viewer', pageOf('viewer', 'Ava'), { width });
  await expect.poll(() => new URL(page.url()).pathname).toBe('/');
  await expect(card(page)).toHaveCount(0);
  await page.close();
});

for (const [width, columns] of [[1200, 1], [1920, 2]] as const) for (const dark of [false, true])
  test(`side by side, ${width}px, ${dark ? 'dark' : 'light'}: ${columns === 1 ? 'after the answers' : 'first in the second column'}`, async ({ browser }) => {
    const page = await open(browser, 'owner', '/students', { width, dark, side: true });
    await page.getByRole('button', { name: /Ava Badges/ }).or(page.getByRole('link', { name: /Ava Badges/ })).or(page.getByRole('option', { name: /Ava Badges/ })).first().click();
    await expect(card(page).getByRole('listitem')).toHaveCount(3);
    const [at, lessons, contact] = [await box(card(page)), await box(page.getByRole('region', { name: 'Lessons' })), await box(page.getByRole('region', { name: 'Contact and address' }))];
    if (columns === 1) {
      expect(lessons.y).toBeGreaterThan(at.y + at.height);
      expect(lessons.x).toBe(at.x);
      expect(lessons.width).toBe(at.width);
      expect(contact.y).toBeGreaterThan(lessons.y);
    } else {
      expect(at.y).toBe(lessons.y);
      expect(at.x).toBe(contact.x);
      expect(at.x).toBeGreaterThan(lessons.x + lessons.width);
    }
    expect(await fits(page)).toBe(true);
    await shot(page, `side-${width}-${dark ? 'dark' : 'light'}`);
    await page.close();
  });

const moment = (page: Page) => page.getByRole('dialog', { name: /completed$/ });
const texts = (link: Locator) => link.getAttribute('href').then((href) => decodeURIComponent(href!));
const name = () => psql('-c', `select business_name from tenant_settings where tenant_id='${school}'`);

for (const width of [390, 1366]) for (const dark of [false, true])
  test(`the instructor finishes the last lesson, ${width}px, ${dark ? 'dark' : 'light'}: once, and the card follows`, async ({ browser }) => {
    const page = await open(browser, 'instructor', '/my/today', { width, dark });
    await page.getByRole('button', { name: /^Mark the lesson with Ava Badges/ }).click();
    await page.getByRole('menuitem', { name: 'Finish lesson' }).click();
    await page.getByRole('dialog').getByRole('textbox').fill('Good lane changes');
    await page.getByRole('dialog').getByRole('button').last().dblclick({ delay: 20 });
    await expect(moment(page).getByText('The Golden Ticket')).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(1);
    await expect(moment(page).getByText('Ava finished all 6 hours.')).toBeVisible();
    expect(await texts(moment(page).getByRole('link', { name: 'Text Laura' }))).toBe(`sms:5550100499?&body=Hi Laura! Ava earned the Golden Ticket badge at ${name()}.`);
    await expect(moment(page).getByRole('button', { name: 'Copy text' })).toHaveCount(width < 1024 ? 0 : 1);
    const [at, tall] = [await box(moment(page)), page.viewportSize()!.height];
    if (width === 390) expect(tall - at.y - at.height).toBeLessThan(40);
    else expect(Math.abs(at.y + at.height / 2 - tall / 2)).toBeLessThan(40);
    for (const b of await moment(page).locator('[data-buttons] > *').all()) expect((await box(b)).height).toBeGreaterThanOrEqual(44);
    await shot(page, `moment-instructor-${width}-${dark ? 'dark' : 'light'}`);
    await page.waitForTimeout(500);
    await moment(page).getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(psql('-c', `select instructor_note from lessons l join enrollments e on e.id=l.enrollment_id where e.student_id='${idOf('Ava')}' order by date desc limit 1`)).toBe('Good lane changes');
    await page.goto(pageOf('instructor', 'Ava'));
    await expect(card(page).getByText(drivesOf('Ava')[2], { exact: true })).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await page.close();
  });

for (const [who, width] of [['owner', 390], ['staff', 1366]] as const)
  test(`${who}, ${width}px: from the student's page, two badges in one window, and the page behind it follows`, async ({ browser }) => {
    const page = await open(browser, who, pageOf(who, 'Cleo'), { width });
    expect(await words(card(page))).toEqual(['Mile One: 1 lesson to go', 'Cali Cruiser: Not yet', 'Golden Ticket: Not yet']);
    if (width === 390) await page.getByRole('button', { name: /^Lessons/ }).click();
    await page.getByRole('button', { name: /^Mark/ }).last().click();
    await page.getByRole('dialog').last().getByRole('button', { name: /^Completed$/ }).click();
    await page.getByRole('button', { name: 'Mark completed' }).click();
    await expect(moment(page).getByRole('listitem')).toHaveCount(2);
    expect(await texts(moment(page).getByRole('link'))).toContain('Hi Omar! Cleo earned the Mile One and Cali Cruiser badges at ');
    await shot(page, `moment-two-${who}-${width}`);
    await page.waitForTimeout(500);
    await moment(page).getByRole('button', { name: 'Done' }).click();
    // On a phone the part is still open over the page.
    if (width === 390) await page.goBack();
    const [day] = drivesOf('Cleo');
    await expect.poll(() => words(card(page))).toEqual([`Mile One: ${day}`, `Cali Cruiser: ${day}`, 'Golden Ticket: 2 lessons to go']);
    await page.close();
  });

test('several lessons one after another, on a phone: nothing in between, all of them at the end, and Back is the page\'s own', async ({ browser }) => {
  test.setTimeout(90_000);
  const page = await open(browser, 'staff', '/');
  await page.getByRole('button', { name: /^Mark \d+ lessons/ }).click();
  const marking = page.getByRole('dialog', { name: 'Mark lessons' });
  for (let marked = 0; !(await marking.getByRole('heading', { name: /All done|still to mark/ }).count()); ) {
    await page.waitForTimeout(450);
    const ours = (await marking.getByRole('heading', { level: 3 }).textContent())!.includes('Badges');
    await marking.getByRole('button', { name: ours ? 'Completed' : 'Skip for now', exact: true }).click();
    if (!ours) continue;
    await page.waitForTimeout(450);
    await marking.getByRole('button', { name: 'Mark completed' }).click();
    marked += 1;
    await expect.poll(() => psql('-c', `select count(*) from lessons l join enrollments e on e.id=l.enrollment_id join students s on s.id=e.student_id where s.email like '%.badges@example.com' and s.tenant_id='${school}' and l.status='completed'`)).toBe(String(5 + marked));
    await expect(page.getByRole('dialog')).toHaveCount(1);
  }
  await page.waitForTimeout(450);
  await marking.getByRole('button', { name: 'Close' }).last().click();
  const all = page.getByRole('dialog', { name: 'Lessons completed' });
  // Laura has all her hours, and who can be finished comes first (§108).
  await expect(all.getByRole('link')).toHaveText(['Text Laura', 'Text Íñigo', 'Text Omar', 'Text Ben']);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await shot(page, 'moment-several-390');
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(new URL(page.url()).pathname).toBe('/');
  await page.close();
});

test('an adult: the Golden Ticket with the program, and "Copy text"', async ({ browser }) => {
  const page = await open(browser, 'owner', pageOf('owner', 'Dev'), { width: 1366 });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  expect((await words(card(page)))[2]).toBe('Golden Ticket: When completed');
  await page.getByRole('button', { name: /^More/ }).last().click();
  await shot(page, 'menu-adult-1366');
  await page.getByRole('dialog').getByRole('button', { name: /Mark complete/ }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Finish program' }).click();
  await expect(page.getByRole('dialog', { name: 'Program completed' })).toBeVisible();
  await page.waitForTimeout(500);
  await moment(page).getByRole('button', { name: 'Copy text' }).click();
  await expect(moment(page).getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`Hi Dev! You earned the Golden Ticket badge at ${name()}. Great work!`);
  await shot(page, 'moment-program-1366');
  await moment(page).getByRole('button', { name: 'Done' }).click();
  const today = psql('-c', `select to_char(completed_at at time zone 'UTC' at time zone 'America/Los_Angeles','Mon FMDD') from enrollments where student_id='${idOf('Dev')}'`);
  await expect.poll(async () => (await words(card(page)))[2]).toBe(`Golden Ticket: ${today}`);
  await page.close();
});

for (const look of [{ width: 320 }, { width: 390, text: 200 }, { width: 320, text: 200 }])
  test(`nothing is cut off or runs over: ${JSON.stringify(look)}`, async ({ browser }) => {
    const inside = (where: Locator) => where.evaluate((el) => [...el.querySelectorAll('span:not(.sr-only), p, a, button')].every((x) => x.scrollWidth <= x.clientWidth + 1 || getComputedStyle(x).display === 'inline'));
    for (const who of ['owner', 'instructor'] as const) {
      const page = await open(browser, who, pageOf(who, 'Ava'), look);
      await expect(card(page).getByRole('listitem')).toHaveCount(3);
      expect(await fits(page)).toBe(true);
      expect(await inside(card(page))).toBe(true);
      await card(page).scrollIntoViewIfNeeded();
      await shot(page, `small-${who}-${look.width}-${look.text ?? 100}`);
      await page.close();
    }
    const page = await open(browser, 'instructor', '/my/today', look);
    await page.getByRole('button', { name: /^Mark the lesson with Zoë/ }).click();
    await page.getByRole('menuitem', { name: 'Finish lesson' }).click();
    await page.getByRole('dialog').getByRole('button').last().click();
    await expect(moment(page).getByText('Mile One')).toBeVisible();
    const at = await box(moment(page));
    expect(at.x).toBeGreaterThanOrEqual(0);
    expect(at.x + at.width).toBeLessThanOrEqual(look.width);
    expect(await inside(moment(page))).toBe(true);
    expect(await texts(moment(page).getByRole('link', { name: 'Text Íñigo' }))).toContain('Hi Íñigo! Zoë earned the Mile One badge');
    await shot(page, `small-moment-${look.width}-${look.text ?? 100}`);
    await page.close();
  });
