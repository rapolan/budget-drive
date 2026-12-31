import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';

/**
 * An instructor's Students and Past students go by the lessons they teach
 * (docs/ARCHITECTURE.md §28, TESTING.md §2.101), in a real browser: two instructors
 * and the owner, on a phone and a laptop, light and dark, each compared with the database.
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000.
 * It loads students-by-lessons-fill.sql itself with psql, before every test: PGPASSWORD must be set.
 *   npx playwright test -c playwright.students-by-lessons.config.ts --trace off
 * E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://localhost:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
const psql = (...args: string[]) => execFileSync('psql', ['-h', process.env.PGHOST ?? 'localhost', '-U', process.env.PGUSER ?? 'postgres', '-d', 'bdp_local_test', '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' }).trim();
const rows = (sql: string) => psql('-c', sql).split('\n').filter(Boolean);
type Who = 'maria' | 'tom' | 'owner';
const sessions = {} as Record<Who, { token: string; tenantId: string; user: { instructorId?: string } }>;
let school: string;
const fill = () => psql('-v', `tenant=${school}`, '-f', path.join('e2e-screenshots', 'students-by-lessons-fill.sql'));

test.beforeAll(async ({ request }) => {
  const signIn = async (email: string, password: string) => (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  sessions.owner = await signIn('owner@example.com', 'LocalTest123!');
  school = sessions.owner.tenantId;
  fill();
  sessions.maria = await signIn('maria.lessons@example.com', 'InstructorPass123!');
  sessions.tom = await signIn('tom.lessons@example.com', 'InstructorPass123!');
});
test.beforeEach(() => void fill());

const idOf = (name: string) => rows(`select id from students where tenant_id='${school}' and full_name='${name}' and email like '%.lessons@example.com'`)[0];
const instructorId = (who: Who) => rows(`select id from instructors where tenant_id='${school}' and email='${who}.lessons@example.com'`)[0];

/** The rule in plain SQL, written apart from the server's own: name | day of the last lesson | list | contact. */
const byTheDatabase = (who: Who) =>
  rows(`
    with d as (select (now() at time zone timezone)::date today from tenant_settings where tenant_id='${school}'),
    l as (select e.student_id, max(l.date) filter (where l.status='completed') last, bool_or(l.status='scheduled') booked
          from lessons l join enrollments e on e.id=l.enrollment_id
          where l.tenant_id='${school}' and l.instructor_id='${instructorId(who)}' and e.program_type='driver_training' group by 1),
    r as (select s.full_name, s.created_at, l.last, d.today - l.last days, l.booked,
            exists (select 1 from enrollments e where e.student_id=s.id and e.program_type='driver_training' and e.status='active') active
          from l join students s on s.id=l.student_id cross join d)
    select full_name, to_char(last,'Mon FMDD'), case when active and (booked or days<=90) then 'now' when days<=365 then 'past' else 'none' end, coalesce(days<=90, false)
    from r order by last desc nulls last, full_name`).map((r) => {
    const [name, last, list, recent] = r.split('|');
    return { name, last, list, recent: recent === 't' };
  });

type Look = { width?: number; dark?: boolean; text?: number };
async function open(browser: Browser, who: Who, url: string, { width = 390, dark = false, text = 100 }: Look = {}) {
  const page = await browser.newPage({ viewport: { width, height: width < 1024 ? 844 : 768 }, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await page.addInitScript(([token, tenantId, size]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${size}%`; });
  }, [sessions[who].token, sessions[who].tenantId, String(text)]);
  await page.goto(url);
  // A refused page has a message in place of its title.
  await page.getByRole('heading', { level: 1 }).or(page.getByRole('alert')).first().waitFor();
  await page.waitForLoadState('networkidle');
  return page;
}
const shot = async (page: Page, name: string, fullPage = false) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage }); };
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const list = (page: Page, past: boolean) => page.getByRole('region', { name: past ? 'Your past students' : 'Your students', exact: true });
const words = (s: string) => s.replace(/\s+/g, ' ');
const get = (request: APIRequestContext, who: Who, url: string) => request.get(`${API}${url}`, { headers: { Authorization: `Bearer ${sessions[who].token}`, 'X-Tenant-ID': school } });

for (const who of ['maria', 'tom'] as const)
  for (const width of [390, 1366])
    for (const dark of [false, true])
      test(`${who}, ${width}px, ${dark ? 'dark' : 'light'}: both lists as in the database`, async ({ browser }) => {
        const truth = byTheDatabase(who);
        for (const past of [false, true]) {
          const page = await open(browser, who, past ? '/my/students/past' : '/my/students', { width, dark });
          const expected = truth.filter((r) => r.list === (past ? 'past' : 'now'));
          expect(expected.length).toBeGreaterThan(0);
          const items = list(page, past).getByRole('listitem');
          await expect(items).toHaveCount(expected.length);
          const shown = (await items.allTextContents()).map(words);
          if (past) {
            expect(await list(page, past).getByRole('link', { name: /^(?!Call)/ }).allTextContents()).toEqual(expected.map((r) => r.name));
            await expect(page.getByText('Your lessons of the last 12 months. For older ones, ask the office.')).toBeVisible();
          }
          for (const r of expected) {
            const text = shown.find((t) => t.includes(r.name))!;
            expect(text, r.name).toBeTruthy();
            expect(text.endsWith('Call'), r.name).toBe(!past || r.recent);
            if (past) expect(text).toContain(`Last lesson with you ${r.last}`);
          }
          expect(await fits(page)).toBe(true);
          await shot(page, `${who}-${past ? 'past' : 'students'}-${width}-${dark ? 'dark' : 'light'}`);
          await page.close();
        }
      });

for (const width of [390, 1366])
  for (const dark of [false, true])
    test(`the student's page, ${width}px, ${dark ? 'dark' : 'light'}: a current student, before and after 90 days`, async ({ browser }) => {
      const name = (s: string) => `page-${s}-${width}-${dark ? 'dark' : 'light'}`;
      const ava = await open(browser, 'maria', `/my/students/${idOf('Ava Mitchell')}`, { width, dark });
      await expect(ava.getByRole('region', { name: 'Badges', exact: true })).toBeVisible();
      const taught = (student: string) => rows(`select to_char(l.date,'Mon FMDD') from lessons l join enrollments e on e.id=l.enrollment_id where e.student_id='${idOf(student)}' and l.instructor_id='${instructorId('maria')}' and l.status='completed' order by l.date desc`).map((d) => `${d}, 9:00 AM2 hours`);
      const card = (page: Page) => page.getByRole('region', { name: 'Lessons with you' });
      expect(await card(ava).getByRole('listitem').allTextContents()).toEqual(taught('Ava Mitchell'));
      await expect(ava.getByRole('region', { name: 'Last note', exact: true })).toContainText('Work on left turns');
      await expect(ava.getByRole('link', { name: 'Directions' })).toBeVisible();
      await shot(ava, name('ava'), true);

      const gina = await open(browser, 'maria', `/my/students/${idOf('Gina Long')}`, { width, dark });
      await expect(card(gina).getByRole('listitem')).toHaveCount(5);
      await gina.getByRole('button', { name: 'All lessons' }).click();
      expect(await card(gina).getByRole('listitem').allTextContents()).toEqual(taught('Gina Long'));
      await shot(gina, name('gina'), true);

      // Only Maria's own note, though Tom wrote a later one.
      const dan = await open(browser, 'maria', `/my/students/${idOf('Dan Kim')}`, { width, dark });
      await expect(dan.getByRole('region', { name: 'Your last note' })).toContainText('Maria: calm at night');
      await expect(dan.getByText('Tom: ready for the test')).toHaveCount(0);
      await expect(dan.getByText('(555) 010-0599')).toBeVisible();

      const ella = await open(browser, 'maria', `/my/students/${idOf('Ella Shaw')}`, { width, dark });
      await expect(ella.getByText('More than 90 days ago. Ask the office for contact details.')).toBeVisible();
      await expect(ella.getByRole('region', { name: 'Badges', exact: true })).toBeVisible();
      expect(await card(ella).getByRole('listitem').allTextContents()).toEqual(taught('Ella Shaw'));
      await expect(ella.getByRole('region', { name: 'Your last note' })).toContainText('Ready for the test. Good freeway merge.');
      expect(await ella.locator('body').innerText()).not.toMatch(/\(555\)|Fake Street|Permit|Guardian|Under 18/);
      await shot(ella, name('ella'), true);
      for (const page of [ava, gina, dan, ella]) { expect(await fits(page)).toBe(true); await page.close(); }
    });

test('older than 12 months, only a no-show, only assigned: refused as a stranger', async ({ browser, request }) => {
  const { data } = await (await get(request, 'maria', `/students/instructor/${instructorId('maria')}`)).json();
  expect(data.map((s: { fullName: string }) => s.fullName)).not.toContain('Kim Assigned');
  for (const name of ['Hugo Marsh', 'Jon Park', 'Kim Assigned']) {
    for (const part of ['', '/guardians', '/badges']) expect((await get(request, 'maria', `/students/${idOf(name)}${part}`)).ok(), `${name}${part}`).toBe(false);
    expect((await get(request, 'owner', `/students/${idOf(name)}`)).status()).toBe(200);
  }
  const page = await open(browser, 'maria', `/my/students/${idOf('Hugo Marsh')}`);
  await expect(page.getByRole('alert')).toHaveText("This student isn't on your list");
  await page.close();
});

test('a no-show is marked on Today: the student leaves the list by itself', async ({ browser }) => {
  const page = await open(browser, 'maria', '/my/students');
  await expect(list(page, false).getByText('Lia Stone')).toBeVisible();
  await page.getByRole('link', { name: 'Today' }).click();
  await page.getByRole('button', { name: /^Mark the lesson with Lia Stone/ }).click();
  await page.getByRole('menuitem', { name: "Didn't show up" }).click();
  await page.getByRole('dialog').getByRole('button', { name: /show/i }).last().click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('link', { name: 'Students', exact: true }).click();
  await expect(list(page, false).getByText('Ava Mitchell')).toBeVisible();
  await expect(list(page, false).getByText('Lia Stone')).toHaveCount(0);
  await page.close();
});

test('back goes to the same place in the list', async ({ browser }) => {
  const page = await open(browser, 'maria', '/my/students/past');
  await page.setViewportSize({ width: 390, height: 420 });
  const finn = list(page, true).getByRole('link', { name: 'Finn Doyle' });
  await finn.scrollIntoViewIfNeeded();
  const at = () => page.locator('main').evaluate((main) => main.scrollTop);
  const before = await at();
  expect(before).toBeGreaterThan(0);
  await finn.click();
  await page.getByRole('heading', { level: 1, name: 'Finn Doyle' }).waitFor();
  await page.getByRole('link', { name: /back/i }).or(page.getByRole('button', { name: /back/i })).first().click();
  await expect(finn).toBeFocused();
  await expect.poll(async () => Math.abs((await at()) - before)).toBeLessThan(5);
  await page.close();
});

test('320px and 200% text: nothing runs off, and Call and Directions stay whole', async ({ browser }) => {
  for (const [url, name] of [['/my/students', 'students'], ['/my/students/past', 'past'], [`/my/students/${idOf('Gina Long')}`, 'gina'], [`/my/students/${idOf('Ella Shaw')}`, 'ella']])
    for (const text of [100, 200]) {
      const page = await open(browser, 'maria', url, { width: 320, text });
      expect(await fits(page), `${name} ${text}%`).toBe(true);
      const cut = await page.locator('main').evaluate((main) => [...main.querySelectorAll('a,button,li,p,h2')].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 1 && (r.right > window.innerWidth + 1 || el.scrollWidth > el.clientWidth + 1) && getComputedStyle(el).display !== 'inline';
      }).map((el) => el.textContent));
      expect(cut, `${name} ${text}%`).toEqual([]);
      await shot(page, `${name}-320-${text}`, true);
      await page.close();
    }
});

for (const width of [390, 1366])
  test(`the owner, ${width}px: sees every one of them, with contact, as before`, async ({ browser }) => {
    for (const name of ['Ella Shaw', 'Hugo Marsh', 'Kim Assigned']) {
      const page = await open(browser, 'owner', `/students/${idOf(name)}`, { width });
      await expect(page.getByRole('heading', { name }).first()).toBeVisible();
      // A minor's page starts with the guardian's number.
      await expect(page.getByText(/^\(555\) 010-05\d\d$/).first()).toBeVisible();
      await expect(page.getByText('Lessons with you')).toHaveCount(0);
      await page.close();
    }
  });
