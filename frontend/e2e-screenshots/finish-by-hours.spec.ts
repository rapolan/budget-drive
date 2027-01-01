import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';

/**
 * A student with required driving hours is done when the hours are done
 * (docs/ARCHITECTURE.md §122, TESTING.md §2.163), in a real browser: the words
 * on every page, that a long name fits, and that what is in the circle stays
 * inside it at every size, also with 200% text.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000, after finish-by-hours-fill.sql:
 *   psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/finish-by-hours-fill.sql
 *   npx playwright test finish-by-hours --trace off
 * Changes nothing. E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
const LONG = 'Maximiliana-Alexandrina Featherstonehaugh';
let session: { token: string; tenantId: string };
let ids: Record<string, string>;

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const { email, password } = logins.find((l) => l.role === 'admin')!;
  session = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  const rows = (await (await request.get(`${API}/students/overview?limit=100`, { headers: { Authorization: `Bearer ${session.token}` } })).json()).data as { id: string; fullName: string }[];
  ids = Object.fromEntries(rows.map((r) => [r.fullName, r.id]));
  expect(ids).toHaveProperty(['Leo Park']);
});

interface Look { width: number; scheme?: 'light' | 'dark'; view?: 'cards' | 'list' | 'side'; text?: number }
async function open(browser: Browser, url: string, { width, scheme = 'light', view = 'cards', text = 100 }: Look) {
  const phone = width < 1024;
  const page = await browser.newPage({ viewport: { width, height: phone ? 812 : 768 }, colorScheme: scheme, hasTouch: phone, isMobile: phone, deviceScaleFactor: 2 });
  await page.addInitScript(([token, tenantId, view, text]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    localStorage.setItem('students_view', view);
    document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${text}%`; });
  }, [session.token, session.tenantId, view, String(text)]);
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  await expect(page.locator('main .animate-pulse')).toHaveCount(0);
  const more = page.getByRole('button', { name: 'Show more' });
  while (await more.isVisible()) {
    await more.click({ timeout: 2000 }).catch(() => {}); // the last page may just have come
    await page.waitForLoadState('networkidle');
  }
  return page;
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.waitForTimeout(400).then(() => page.screenshot({ path: path.join(SHOTS, `${name}.png`) })); };
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const student = (name: string) => `/students/${ids[name]}`;

/** Each circle on the page: what is in it, how wide it is, and how far its words come to the ring (above 1 they'd touch it). */
const rings = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[role=img] > svg[viewBox="0 0 44 44"]')].filter((svg) => svg.getClientRects().length).map((svg) => {
      const ring = svg.getBoundingClientRect();
      const [x, y] = [ring.x + ring.width / 2, ring.y + ring.height / 2];
      const circle = svg.querySelector('circle')!;
      const inner = ((Number(circle.getAttribute('r')) - 3.6 / 2) / 44) * ring.width;
      const reach = [...svg.querySelectorAll('text')].flatMap((text) => {
        const b = text.getBoundingClientRect();
        // The box of a line is higher than its letters: about a fifth is empty above and below.
        const [top, bottom] = [b.top + b.height * 0.2, b.bottom - b.height * 0.2];
        return [[b.left, top], [b.right, top], [b.left, bottom], [b.right, bottom]].map(([px, py]) => Math.hypot(px - x, py - y) / inner);
      });
      return { words: svg.textContent!, spoken: svg.parentElement!.getAttribute('aria-label')!, size: Math.round(ring.width), reach: Math.max(0, ...reach) };
    })
  );
const allFit = (found: Awaited<ReturnType<typeof rings>>) => {
  expect(found.length).toBeGreaterThan(0);
  for (const ring of found) expect(ring.reach, JSON.stringify(ring)).toBeLessThan(1);
};

const looks = [375, 1366].flatMap((width) => (['light', 'dark'] as const).map((scheme) => ({ width, scheme })));
const FILL = [...['Leo Park', 'Mia Stone', 'Ava Reed', 'Noah Quist'], LONG, 'Olga Past', 'Dana Cole', 'Nils Nodate', 'Tess Twelve'];

for (const look of looks) {
  test(`cards ${look.width} ${look.scheme}`, async ({ browser }) => {
    const page = await open(browser, '/students', look);
    const card = (name: string) => page.getByRole('listitem').filter({ hasText: name });
    const has = async (name: string, spoken: string, lessons: string | null, line: string | RegExp) => {
      await expect(card(name).getByRole('img', { name: spoken, exact: true })).toBeVisible();
      if (lessons) await expect(card(name).getByTestId('lessons')).toHaveText(lessons);
      else await expect(card(name).getByTestId('lessons')).toHaveCount(0);
      await expect(card(name).getByTestId('line')).toHaveText(line);
    };
    await has('Leo Park', '4 of 6 driving hours', '2 lessons done, 1 to go', 'No lesson booked');
    await has('Mia Stone', '3 of 6 driving hours', '3 lessons done, 2 to go', 'No lesson booked');
    await has('Noah Quist', '6 of 6 driving hours', '3 lessons done', 'All hours done');
    await has('Olga Past', '7 driving hours', '4 lessons done', 'All hours done');
    await has('Tess Twelve', '10.5 of 12 driving hours', '6 lessons done, 1 to go', 'No lesson booked');
    await has('Dana Cole', '2 lessons done', null, '2 lessons done, none booked');
    // No date of birth on file: "Add" comes first, and the hours are said all the same.
    await has('Nils Nodate', '3 of 6 driving hours', '3 lessons done, 2 to go', /\S/);
    await expect(card('Noah Quist').getByRole('button', { name: /^Finish/ })).toBeVisible();
    await expect(card('Mia Stone').getByRole('button', { name: /^Finish/ })).toHaveCount(0);

    // A long name, money owed and a button: nothing over anything else, nothing cut.
    const long = card(LONG);
    await expect(long.getByTestId('money')).toBeVisible();
    const fits = await long.evaluate((li) => {
      const box = li.getBoundingClientRect();
      const parts = [...li.querySelectorAll('[role=img], [data-testid], button')].map((el) => el.getBoundingClientRect()).filter((r) => r.width);
      return { inside: parts.every((r) => r.left >= box.left - 1 && r.right <= box.right + 1), cut: [...li.querySelectorAll<HTMLElement>('[data-testid]')].some((el) => el.scrollWidth > el.clientWidth + 1) };
    });
    expect(fits).toEqual({ inside: true, cut: false });
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    allFit(await rings(page));
    await card('Leo Park').scrollIntoViewIfNeeded();
    await shot(page, `cards-${look.width}-${look.scheme}`);
    if (look.width === 375) {
      await long.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await shot(page, `cards-long-${look.width}-${look.scheme}`);
    }
    await page.close();
  });

  test(`a student's page ${look.width} ${look.scheme}`, async ({ browser }) => {
    // On a phone the lessons are one tap further.
    const lessons = async (on: Page) => { if (look.width === 375) await on.getByRole('button', { name: /^Lessons/ }).click(); };
    const page = await open(browser, student('Leo Park'), look);
    await expect(page.getByRole('img', { name: '4 of 6 driving hours' })).toBeVisible();
    await expect(page.getByTestId('who')).toHaveText('Minor, 16');
    await expect(page.getByTestId('lessons')).toHaveText('2 lessons done, 1 to go');
    allFit(await rings(page));
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await shot(page, `student-${look.width}-${look.scheme}`);
    await lessons(page);
    const row = page.getByRole('listitem').filter({ hasText: 'Lesson 3' });
    await expect(row).toContainText('2 more hours to book');
    await expect(row.getByRole('button', { name: 'Book lesson 3' })).toBeVisible();
    if (look.width === 375) await shot(page, `student-lessons-${look.width}-${look.scheme}`);
    await row.getByRole('button', { name: 'Book lesson 3' }).click();
    await expect(page.getByText(/^1 lesson left\./)).toBeVisible();
    await page.close();

    // 1.5 done and 2 booked of 6.
    const ava = await open(browser, student('Ava Reed'), look);
    await expect(ava.getByTestId('lessons')).toHaveText('1 lesson done, 3 to go');
    await lessons(ava);
    await expect(ava.getByRole('listitem').filter({ hasText: 'Lesson 3' })).toContainText('2.5 more hours to book');
    await ava.close();
  });

  test(`the record: hours in Progress, and the warning before completing ${look.width} ${look.scheme}`, async ({ browser }) => {
    const page = await open(browser, student('Mia Stone'), look);
    await page.getByRole('button', { name: 'More actions for Mia Stone' }).click();
    await page.getByRole('button', { name: 'Full record' }).click();
    const tab = (name: string) => page.getByRole('button', { name, exact: true }).last().click();
    await tab('Progress');
    await expect(page.getByText('3 lessons done, 2 to go').last()).toBeVisible();
    await expect(page.getByText('50.0% Complete')).toBeVisible();
    await shot(page, `progress-${look.width}-${look.scheme}`);
    await tab('Enrollments');
    await page.getByRole('button', { name: 'Mark complete', exact: true }).last().click();
    const warning = page.getByTestId('short-hours');
    await expect(warning).toHaveText("Mia has 3 of 6 driving hours.A minor can't get the DMV certificate before 6 hours.");
    const confirm = page.getByRole('button', { name: 'Complete with 3 of 6 hours' });
    await confirm.scrollIntoViewIfNeeded();
    await warning.evaluate((el) => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    expect((await confirm.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await shot(page, `warning-${look.width}-${look.scheme}`);
    await page.close();
  });
}

for (const scheme of ['light', 'dark'] as const) {
  test(`list and Side by side ${scheme}`, async ({ browser }) => {
    const list = await open(browser, '/students', { width: 1366, scheme, view: 'list' });
    const row = list.getByRole('row').filter({ hasText: 'Leo Park' });
    await expect(row).toContainText('4 of 6 hours');
    await expect(row).toContainText('2 lessons done, 1 to go');
    // Only the progress: the row can also say "Created about 8 hours ago".
    const columns = await list.getByRole('columnheader').allTextContents();
    const progress = list.getByRole('row').filter({ hasText: 'Dana Cole' }).getByRole('cell').nth(columns.indexOf('Progress'));
    await expect(progress).toHaveText('2 lessons done');
    expect(await sideways(list)).toBeLessThanOrEqual(0);
    await shot(list, `list-1366-${scheme}`);
    await list.close();

    const side = await open(browser, '/students', { width: 1366, scheme, view: 'side' });
    await expect(side.getByRole('listitem').filter({ hasText: 'Leo Park' }).first()).toContainText('4 of 6 hours, 2 lessons done, 1 to go');
    allFit(await rings(side));
    await shot(side, `side-1366-${scheme}`);
    await side.close();
  });
}

test('the words stay inside the circle at every size, also with 200% text', async ({ browser }) => {
  const seen = new Set<string>();
  const checks = [100, 200].flatMap((text) => [
    ...[375, 1366].flatMap((width) => ['Tess Twelve', LONG, 'Olga Past', 'Dana Cole'].map((name) => ({ url: student(name), width, text }))),
    { url: '/students', width: 375, text }, { url: '/students', width: 1366, text }, { url: '/students', width: 1366, text, view: 'side' as const },
  ]);
  for (const part of [checks.slice(0, 6), checks.slice(6, 12), checks.slice(12, 18), checks.slice(18)])
    await Promise.all(part.map(async ({ url, ...look }) => {
      const page = await open(browser, url, look);
      const found = await rings(page);
      allFit(found);
      if (look.text === 100 || look.width === 375) expect(await sideways(page), url).toBeLessThanOrEqual(0);
      for (const { words, size, reach } of found) seen.add(`${look.text}% ${size}px "${words}" ${reach.toFixed(2)}`);
      await page.close();
    }));
  const all = [...seen].sort();
  console.log(all.join('\n'));
  for (const text of ['4.5/6', '10.5/12']) expect(new Set(all.filter((s) => s.includes(`"${text}`)).map((s) => s.split(' ')[1])).size).toBeGreaterThanOrEqual(4);
  expect(FILL.every((name) => ids[name])).toBe(true);
});
