import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';

/**
 * "Mark as contacted" (docs/ARCHITECTURE.md §108, TESTING.md §2.149) in a real
 * browser: owner, admin and staff, on a phone and on a laptop, each compared
 * with the database.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000. It loads contacted-fill.sql itself with
 * psql, before every test: PGPASSWORD must be set.
 *   npx playwright test -c playwright.contacted.config.ts --trace off
 * E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
const psql = (...args: string[]) => execFileSync('psql', ['-h', process.env.PGHOST ?? 'localhost', '-U', process.env.PGUSER ?? 'postgres', '-d', 'bdp_local_test', '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' }).trim();

const ROLES = ['owner', 'admin', 'staff'] as const;
type Role = (typeof ROLES)[number] | 'viewer';
const sessions = {} as Record<Role, { token: string; tenantId: string }>;
let school: string;

test.beforeAll(async ({ request }) => {
  const { logins } = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json'), 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  for (const role of [...ROLES, 'viewer'] as const) {
    const { email, password } = logins.find((l) => l.role === role)!;
    sessions[role] = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  }
  school = sessions.owner.tenantId;
});
test.beforeEach(() => void psql('-v', `tenant=${school}`, '-f', path.join('e2e-screenshots', 'contacted-fill.sql')));

const idOf = (name: string) => psql('-c', `select id from students where tenant_id='${school}' and full_name='${name}'`);
/** What the database has: contacted or not, by whom, open alerts, all alerts, unpaid fees. */
const stored = (name: string) =>
  psql('-c', `select (s.last_contacted_at is not null)::text || '|' || coalesce((select m.role from user_tenant_memberships m where m.user_id=s.updated_by and m.tenant_id=s.tenant_id limit 1),'-') || '|' ||
    (select count(*) filter (where not is_read) || '/' || count(*) from notifications n where n.related_entity_id=s.id) || '|' ||
    (select count(*) from fee_flags f where f.student_id=s.id and f.status='outstanding') from students s where s.tenant_id='${school}' and s.full_name='${name}'`);

async function open(browser: Browser, role: Role, width: number, url: string, view = 'cards') {
  const phone = width < 1024;
  const page = await browser.newPage({ viewport: { width, height: phone ? 812 : 768 }, hasTouch: phone, isMobile: phone, deviceScaleFactor: 2, timezoneId: 'America/Los_Angeles' });
  await page.addInitScript(([token, tenantId, view]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    localStorage.setItem('students_view', view);
  }, [sessions[role].token, sessions[role].tenantId, view]);
  const writes: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET' && r.url().includes('/api/v1/')) writes.push(`${r.method()} ${r.url().split('/api/v1')[1].replace(/[0-9a-f-]{36}/g, ':id')}`); });
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  return { page, writes };
}
const bar = (page: Page) => page.getByTestId('attention');
const mark = (page: Page) => page.getByRole('button', { name: 'Mark as contacted' });
const said = (page: Page) => page.getByRole('alert');
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const reload = async (page: Page) => { await page.reload(); await page.getByRole('heading', { level: 1 }).waitFor(); await page.waitForLoadState('networkidle'); };
const CONTACTED = 'POST /students/:id/contacted';
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

for (const role of ROLES) {
  for (const width of [390, 1366]) {
    test.describe(`${role} at ${width}px`, () => {
      // Name, the bar before, the message, the open alerts of all before.
      for (const [name, before, back, alerts, fees] of [
        ['Chloe Dunn', /^No-show today/, true, 1, 0],
        ['Theo Marsh', /^No-show/, true, 0, 0],
        ['Gina Rowe', /^No-show/, false, 2, 0],
        ['Pia Lund', /^No-show/, true, 1, 1],
        ['Carl Voss', /^Lesson cancelled/, true, 0, 0],
        ['Nell Frost', /^Enrolled/, true, 0, 0],
        ['Gus Hale', /^No lesson for 20 days/, true, 0, 0],
        ['Bea Quill', /^No-show/, false, 1, 0],
      ] as [string, RegExp, boolean, number, number][]) {
        test(`${name}: one press on their page, gone at once and after a reload`, async ({ browser }) => {
          const { page, writes } = await open(browser, role, width, `/students/${idOf(name)}`);
          await expect(bar(page)).toContainText(before);
          await expect(bar(page).getByRole('button')).toHaveCount(1);
          expect(stored(name)).toBe(`false|-|${alerts}/${alerts}|${fees}`);
          if (role === 'owner') await shot(page, `${name.split(' ')[0]}-${width}-1-before`);
          await mark(page).dblclick();
          await expect(bar(page)).toHaveCount(0);
          const first = name.split(' ')[0];
          await expect(said(page)).toContainText(`${first} marked as contacted.`);
          if (back) await expect(said(page)).toContainText(new RegExp(`If no lesson is booked, ${first} is back on the list on [A-Z][a-z]{2} \\d+`));
          else await expect(said(page)).not.toContainText('back on the list');
          expect(await fits(page)).toBe(true);
          await page.waitForTimeout(350);
          if (role === 'owner') await shot(page, `${name.split(' ')[0]}-${width}-2-after`);
          expect(writes).toEqual([CONTACTED]);
          expect(stored(name)).toBe(`true|${role}|0/${alerts}|${fees}`);
          await reload(page);
          await expect(bar(page)).toHaveCount(0);
          if (fees) await expect(page.getByRole('region', { name: 'Balance' })).toContainText('$50');
        });
      }

      for (const [name, alerts] of [['Ruth Fenn', 0], ['Ivan Cole', 1]] as [string, number][]) {
        test(`${name}, permit expired: stays and says contacted today, also after a reload`, async ({ browser }) => {
          const { page, writes } = await open(browser, role, width, `/students/${idOf(name)}`);
          await mark(page).click();
          await expect(bar(page)).toContainText(/^Permit expired [A-Z][a-z]{2} \d+\. Contacted today\.$/);
          await expect(mark(page)).toHaveCount(0);
          await expect(said(page)).toContainText('stays on the list until the permit date is updated');
          await reload(page);
          await expect(bar(page)).toContainText(/Contacted today\.$/);
          await expect(mark(page)).toHaveCount(0);
          if (role === 'owner') await shot(page, `${name.split(' ')[0]}-${width}-3-reloaded`);
          expect(writes).toEqual([CONTACTED]);
          expect(stored(name)).toBe(`true|${role}|0/${alerts}|0`);
        });
      }

      test('from the Call panel: off both lists, and off Home', async ({ browser }) => {
        const { page, writes } = await open(browser, role, width, '/students');
        // The filter is on the page of the list, whatever its look.
        await page.getByRole('button', { name: /^Follow up/ }).first().click();
        await page.getByRole('button', { name: 'Call Chloe Dunn', exact: true }).click();
        const panel = page.getByRole('dialog', { name: 'Call Chloe Dunn' });
        await expect(panel.getByRole('button', { name: /Dismiss/ })).toHaveCount(0);
        await page.waitForTimeout(350);
        if (role === 'owner') await shot(page, `panel-${width}`);
        await mark(page).click();
        await expect(panel).toHaveCount(0);
        await expect(said(page)).toContainText('Chloe marked as contacted. If no lesson is booked');
        await expect(page.locator('main').getByText('Chloe Dunn')).toHaveCount(0);
        await expect(page.locator('main').getByText('Carl Voss')).not.toHaveCount(0);
        await page.waitForTimeout(350);
        if (role === 'owner') await shot(page, `list-${width}`);
        expect(writes).toEqual([CONTACTED]);
        expect(stored('Chloe Dunn')).toBe(`true|${role}|0/1|0`);
      });

      test('Home stops asking for them', async ({ browser }) => {
        const { page } = await open(browser, role, width, '/');
        const all = async () => {
          const alerts = page.waitForResponse((r) => r.url().includes('/dashboard/no-show-alerts'));
          await page.goto('/');
          return ((await (await alerts).json()).data as { studentName: string }[]).map((a) => a.studentName);
        };
        expect(await all()).toContain('Chloe Dunn');
        await page.waitForLoadState('networkidle');
        const rows = async () => {
          const more = page.getByRole('button', { name: /^\d+ more$/ });
          if (await more.first().isVisible()) await more.first().click();
          return page.locator('main').innerText();
        };
        const before = await rows();
        const count = (text: string, what: RegExp) => Number(what.exec(text)?.[1] ?? 0);
        await page.goto(`/students/${idOf('Chloe Dunn')}`);
        await mark(page).click();
        await expect(bar(page)).toHaveCount(0);
        expect(await all()).not.toContain('Chloe Dunn');
        await page.waitForLoadState('networkidle');
        const after = await rows();
        for (const what of [/(\d+) no-shows to follow up/, /(\d+) students to follow up/]) expect(count(after, what), String(what)).toBe(count(before, what) - 1);
      });
    });
  }
}

test('Side by side: the bar goes on the right and the row moves on the left', async ({ browser }) => {
  const { page } = await open(browser, 'owner', 1366, '/students', 'side');
  await page.getByRole('button', { name: /Chloe Dunn/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Chloe Dunn' })).toBeVisible();
  await mark(page).click();
  await expect(bar(page)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Chloe Dunn' })).toBeVisible();
  await expect(said(page)).toContainText('Chloe marked as contacted.');
  await page.waitForTimeout(350);
  await shot(page, 'side-1366');
});

test('a save that fails halfway: nothing is saved, and the person sees why', async ({ browser }) => {
  psql('-c', `create or replace function contacted_e2e() returns trigger language plpgsql as $$ begin raise exception 'refused by the test'; end $$; create trigger contacted_e2e before update on notifications for each row execute function contacted_e2e()`);
  try {
    const { page } = await open(browser, 'staff', 390, `/students/${idOf('Chloe Dunn')}`);
    await mark(page).click();
    await expect(bar(page).getByRole('alert')).toHaveText("The server had a problem, so this didn't save. Try again.");
    await expect(mark(page)).toBeEnabled();
    await shot(page, 'failed-390');
    expect(stored('Chloe Dunn')).toBe('false|-|1/1|0');
  } finally {
    psql('-c', 'drop trigger contacted_e2e on notifications; drop function contacted_e2e()');
  }
});

test('a viewer: refused by the server, and nothing changes', async ({ request }) => {
  const { token, tenantId } = sessions.viewer;
  const res = await request.post(`${API}/students/${idOf('Chloe Dunn')}/contacted`, { headers: { Authorization: `Bearer ${token}`, 'X-Tenant-ID': tenantId }, data: {} });
  expect(res.status()).toBe(403);
  expect(stored('Chloe Dunn')).toBe('false|-|1/1|0');
});
