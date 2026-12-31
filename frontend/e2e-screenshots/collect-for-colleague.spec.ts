import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';

/**
 * "Please collect $50 for Maria Lopez", and the office reads whose fee it is
 * (docs/ARCHITECTURE.md §72, TESTING.md §2.178), in a real browser: Tom, Maria, owner and
 * staff, on a phone and on a laptop, light and dark, each compared with the database.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000. It loads collect-for-colleague-fill.sql itself with
 * psql, before every test: PGPASSWORD must be set. Tom's lessons are at 9 PM and later:
 * run it before that, by the clock of Los Angeles.
 *   npx playwright test -c playwright.collect-for-colleague.config.ts --trace off
 * E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://localhost:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
const psql = (...args: string[]) => execFileSync('psql', ['-h', process.env.PGHOST ?? 'localhost', '-U', process.env.PGUSER ?? 'postgres', '-d', 'bdp_local_test', '-v', 'ON_ERROR_STOP=1', '-qAt', ...args], { encoding: 'utf8' }).trim();

type Who = 'tom' | 'maria' | 'owner' | 'staff' | 'viewer';
const sessions = {} as Record<Who, { token: string; tenantId: string }>;
let school: string;
const fill = () => psql('-v', `tenant=${school}`, '-f', path.join('e2e-screenshots', 'collect-for-colleague-fill.sql'));

test.beforeAll(async ({ request }) => {
  const { logins } = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json'), 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const signIn = async (email: string, password: string) => (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  for (const role of ['owner', 'staff', 'viewer'] as const) {
    const { email, password } = logins.find((l) => l.role === role)!;
    sessions[role] = await signIn(email, password);
  }
  school = sessions.owner.tenantId;
  fill();
  const { password } = logins.find((l) => l.role === 'instructor')!;
  for (const name of ['tom', 'maria'] as const) sessions[name] = await signIn(`${name}.collect@example.com`, password);
});
test.beforeEach(() => void fill());

const idOf = (name: string) => psql('-c', `select id from students where tenant_id='${school}' and full_name='${name}' and email like '%.collect@example.com'`);
/** Every unpaid fee of a student that is owed to an instructor but Tom, straight from the tables: "50.00 Maria Lopez Dec 21". */
const toCollect = (name: string) =>
  psql('-c', `select f.amount || ' ' || i.full_name || ' ' || to_char(l.date,'Mon FMDD') from fee_flags f join lessons l on l.id=f.lesson_id join instructors i on i.id=l.instructor_id
    where f.student_id='${idOf(name)}' and f.status='outstanding' and f.payee='instructor' and i.full_name<>'Tom Webb' order by l.date`).split('\n').filter(Boolean);

type Look = { width?: number; dark?: boolean; text?: number; color?: string; longName?: string };
async function open(browser: Browser, who: Who, url: string, { width = 390, dark = false, text = 100, color, longName }: Look = {}) {
  const page = await browser.newPage({ viewport: { width, height: width < 1024 ? 844 : 768 }, colorScheme: dark ? 'dark' : 'light', deviceScaleFactor: 2, reducedMotion: 'reduce' });
  await page.addInitScript(([token, tenantId, size]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${size}%`; });
  }, [sessions[who].token, sessions[who].tenantId, String(text)]);
  if (color) await page.route('**/tenant/settings', async (route) => {
    const answer = await route.fetch();
    const body = await answer.json();
    if (body.data) body.data.primaryColor = color;
    await route.fulfill({ response: answer, json: body });
  });
  if (longName) await page.route(/fees-to-collect|fee-flags/, async (route) => {
    const answer = await route.fetch();
    await route.fulfill({ response: answer, body: (await answer.text()).replaceAll('Maria Lopez', longName) });
  });
  await page.goto(url);
  await page.getByRole('heading', { level: 1 }).waitFor();
  await page.waitForLoadState('networkidle');
  return page;
}
const shot = async (page: Page, name: string, fullPage = false) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage }); };
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
const button = (where: Page | ReturnType<Page['getByRole']>, name: string | RegExp) => where.getByRole('button', { name });
const dialog = (page: Page, name?: string | RegExp) => page.getByRole('dialog', { name });
/** The amber boxes, as they read. */
const boxes = (where: Page | ReturnType<Page['locator']>) => where.locator('.rounded-2xl.bg-status-warning-bg').evaluateAll((all) => all.map((box) => [...box.querySelectorAll('p')].map((p) => p.textContent).join(' | ')));
const cardOf = (page: Page, name: string) => page.locator('section[aria-label="Next lesson"], li').filter({ hasText: name });
const line = (stored: string) => {
  const [, amount, name, day] = stored.match(/^([\d.]+) (.+) (\w{3} \d+)$/)!;
  return { title: `Please collect $${Number(amount) % 1 ? amount : Number(amount)} for ${name}`, day };
};

for (const width of [390, 1366]) for (const dark of [false, true]) {
  const as = `${width}px, ${dark ? 'dark' : 'light'}`;
  const at = `${width}-${dark ? 'dark' : 'light'}`;

  test(`Tom, ${as}: on the card, in the details, and with a lesson he completed today; each as the database has it`, async ({ browser }) => {
    const page = await open(browser, 'tom', '/my/today', { width, dark });
    for (const [name, own] of [['Ava Mitchell', 0], ['Ben Ito', 1], ['Cora Dean', 0], ['Eli Rana', 0]] as const) {
      const wanted = toCollect(name).map(line);
      const seen = await boxes(cardOf(page, name));
      expect(seen).toHaveLength(own + wanted.length);
      if (own) expect(seen[0]).toMatch(/^Owes you \$40 \| Late cancel, /);
      wanted.forEach(({ title, day }, n) => {
        expect(seen[own + n].startsWith(`${title} | `)).toBe(true);
        expect(seen[own + n].endsWith(`, ${day}`)).toBe(true);
      });
    }
    expect(toCollect('Cora Dean')).toHaveLength(2);
    // The school's fee, why somebody was dropped, and anything to press.
    await expect(page.getByText(/dropped|moved away|Paid to me/)).toHaveCount(0);
    expect(await fits(page)).toBe(true);
    await shot(page, `tom-today-${at}`, true);
    await button(page, 'Details of the lesson with Ava Mitchell').click();
    expect(await boxes(dialog(page))).toHaveLength(1);
    await shot(page, `tom-details-${at}`);
    await page.keyboard.press('Escape');
    await button(page, /^More for Ben Ito/).click();
    await page.getByText('Lesson details', { exact: true }).click();
    expect((await boxes(dialog(page))).map((b) => b.slice(0, 9))).toEqual(['Owes you ', 'Please co']);
    await shot(page, `tom-details-both-${at}`);
  });

  test(`Maria, ${as}: only "Owes you", and "Paid to me" takes the line off Tom's page; the owner's Undo brings it back`, async ({ browser }) => {
    const maria = await open(browser, 'maria', '/my/today', { width, dark });
    await maria.getByRole('button', { name: /^(Thu|Fri|Sat|Sun|Mon|Tue|Wed)/ }).first().waitFor();
    await expect(maria.getByText(/Please collect/)).toHaveCount(0);
    await maria.goto('/my/students');
    await button(maria, /^Paid to me, Ava Mitchell/).click();
    await expect(dialog(maria)).toContainText('Ava Mitchell · Owes you $50 · No-show, ');
    await shot(maria, `maria-paid-${at}`);
    await maria.getByText('Cash', { exact: true }).click();
    await button(maria, 'Mark paid to me').click();
    await expect(dialog(maria)).toHaveCount(0);
    expect(toCollect('Ava Mitchell')).toEqual([]);

    const tom = await open(browser, 'tom', '/my/today', { width, dark });
    expect(await boxes(cardOf(tom, 'Ava Mitchell'))).toEqual([]);
    const owner = await open(browser, 'owner', `/students/${idOf('Ava Mitchell')}`, { width, dark });
    if (width < 1024) await button(owner, /^History/).click();
    await expect(owner.getByText('Paid to Maria Lopez')).toBeVisible();
    await button(owner, 'Undo').click();
    await expect(dialog(owner, 'Undo "Paid to Maria Lopez"?')).toBeVisible();
    await shot(owner, `owner-undo-${at}`);
    await dialog(owner, 'Undo "Paid to Maria Lopez"?').getByRole('button', { name: 'Undo' }).click();
    await expect.poll(() => toCollect('Ava Mitchell').length).toBe(1);
    await tom.reload();
    await expect(tom.getByText('Please collect $50 for Maria Lopez').first()).toBeVisible();
    await expect.poll(async () => (await boxes(cardOf(tom, 'Ava Mitchell'))).length).toBe(1);
  });

  for (const who of ['owner', 'staff'] as const) test(`${who}, ${as}: the name everywhere a fee is`, async ({ browser }) => {
    const page = await open(browser, who, `/students/${idOf('Ben Ito')}`, { width, dark });
    await expect(page.getByText('$50 no-show fee, owed to Maria Lopez')).toBeVisible();
    await expect(page.getByText('$40 late-cancellation fee, owed to Tom Webb')).toBeVisible();
    await shot(page, `${who}-two-fees-${at}`);
    await page.goto(`/students/${idOf('Cora Dean')}`);
    // Dana left.
    await expect(page.getByText('$35.50 no-show fee, owed to Dana Kim')).toBeVisible();
    await page.goto(`/students/${idOf('Eli Rana')}`);
    await expect(page.getByText('$50 no-show fee not paid')).toBeVisible();
    await page.goto(`/students/${idOf('Ava Mitchell')}`);
    await expect(page.getByText('$50 no-show fee, owed to Maria Lopez')).toBeVisible();
    expect(await fits(page)).toBe(true);
    await shot(page, `${who}-student-${at}`);
    await button(page, 'More actions for Ava Mitchell').click();
    await expect(page.getByText('No-show fee, owed to Maria Lopez').last()).toBeVisible();
    await shot(page, `${who}-menu-${at}`);
    await button(page, 'Full record').click();
    const record = dialog(page, /^Full record/);
    await record.getByRole('button', { name: 'Progress' }).click();
    const inRecord = record.getByText('$50 no-show fee, owed to Maria Lopez');
    await inRecord.scrollIntoViewIfNeeded();
    await expect(inRecord).toBeVisible();
    await shot(page, `${who}-record-${at}`);
    await page.goto(`/students/${idOf('Ava Mitchell')}`);
    await button(page, /^Take (a )?payment$/).first().click();
    await expect(page.getByText("Ava also has an unpaid $50 no-show fee owed to Maria Lopez. This payment doesn't clear it.")).toBeVisible();
    await shot(page, `${who}-record-payment-${at}`);
    await dialog(page).getByRole('button', { name: 'See fee' }).click();
    await expect(page.getByText('$50.00 is owed to Maria Lopez. How and when were they paid?')).toBeVisible();
    await shot(page, `${who}-mark-paid-${at}`);
    await dialog(page, 'Mark fees paid').getByText('Zelle', { exact: true }).click();
    await dialog(page, 'Mark fees paid').getByRole('button', { name: 'Mark paid' }).click();
    await expect.poll(() => toCollect('Ava Mitchell')).toEqual([]);
    const tom = await open(browser, 'tom', '/my/today', { width, dark });
    expect(await boxes(cardOf(tom, 'Ava Mitchell'))).toEqual([]);
  });

  test(`owner, ${as}: drop student, Settings, a waiver and Approvals`, async ({ browser, request }) => {
    const page = await open(browser, 'owner', `/students/${idOf('Ava Mitchell')}`, { width, dark });
    await button(page, 'More actions for Ava Mitchell').click();
    await button(page, 'Drop student').click();
    await expect(dialog(page).getByText('Flag late-cancellation fee, owed to Tom Webb ($50.00, within 24h)')).toBeVisible();
    await shot(page, `owner-drop-${at}`);
    await page.goto('/settings');
    await button(page, /general/i).first().click();
    const what = page.getByText("Instructor: The instructor whose lesson was missed keeps the fee. It is never counted as the school's money. Whoever teaches the student next is asked to collect it.");
    await what.scrollIntoViewIfNeeded();
    await expect(page.getByText('School: The school keeps the fee and records it as a payment.')).toBeVisible();
    await expect(page.getByText('Applies to new fees.')).toBeVisible();
    await shot(page, `owner-settings-${at}`);
    const ava = psql('-c', `select id from fee_flags where student_id='${idOf('Ava Mitchell')}'`);
    // Staff can't ask to waive an instructor's fee (403), and an owner's own waiver isn't listed: a request is written straight into the table.
    psql('-c', `insert into approval_requests (tenant_id, request_type, subject_type, subject_id, student_id, amount, note, details, snapshot, snapshot_hash, requested_by)
      select f.tenant_id, 'fee_waiver', 'fee_flag', f.id, f.student_id, f.amount, 'Goodwill', '{}', '{}', repeat('0', 64), (select id from users where email='staff@example.com') from fee_flags f where f.id='${ava}'`);
    await page.goto('/approvals');
    const asked = page.getByText('Waive fee - $50.00, owed to Maria Lopez').last();
    await expect(asked).toBeVisible();
    await asked.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await shot(page, `owner-approvals-${at}`);
    const waived = await request.post(`${API}/fee-flags/${ava}/waive`, { headers: { Authorization: `Bearer ${sessions.owner.token}` }, data: { reason: 'Goodwill' } });
    expect(waived.status()).toBe(200);
    const tom = await open(browser, 'tom', '/my/today', { width, dark });
    expect(await boxes(cardOf(tom, 'Ava Mitchell'))).toEqual([]);
  });
}

const LONG = 'Maximiliana-Alexandrina Featherstonehaugh-Cholmondeley';
for (const [what, look] of [['at 320px', { width: 320 }], ['at 320px with 200% text', { width: 320, text: 200 }], ['at 390px with 200% text', { width: 390, text: 200 }]] as const)
  test(`a long name ${what}: all of it, inside the page`, async ({ browser }) => {
    for (const [who, url] of [['tom', '/my/today'], ['owner', `/students/${idOf('Ben Ito')}`]] as const) {
      const page = await open(browser, who, url, { ...look, longName: LONG });
      const all = page.getByText(new RegExp(LONG));
      await expect(all.first()).toBeVisible();
      for (const box of await all.all()) {
        const { inside, cut, over } = await box.evaluate((el) => ({ inside: el.getBoundingClientRect().right <= window.innerWidth, cut: el.scrollWidth > el.clientWidth + 1, over: parseFloat(getComputedStyle(el).lineHeight) < parseFloat(getComputedStyle(el).fontSize) }));
        expect([inside, cut, over]).toEqual([true, false, false]);
      }
      expect(await fits(page)).toBe(true);
      await shot(page, `long-${who}-${look.width}-${'text' in look ? look.text : 100}`, true);
    }
  });

for (const dark of [false, true])
  test(`with a school's own color, and on a lesson still to mark, ${dark ? 'dark' : 'light'}`, async ({ browser }) => {
    psql('-c', `update lessons l set start_time='00:10', end_time='00:55' from enrollments e where e.id=l.enrollment_id and e.student_id='${idOf('Ben Ito')}' and l.status='scheduled' and l.date=(now() at time zone 'America/Los_Angeles')::date`);
    const page = await open(browser, 'tom', '/my/today', { dark, color: '#B45309' });
    await expect.poll(async () => (await boxes(cardOf(page, 'Ben Ito'))).length).toBe(2);
    await shot(page, `color-to-mark-${dark ? 'dark' : 'light'}`, true);
  });

test('the server: Tom gets five fields; everybody else is refused, and so is "Paid to me" on Maria\'s fee', async ({ request }) => {
  const id = (name: string) => psql('-c', `select id from instructors where email='${name}.collect@example.com'`);
  const get = (who: Who, url: string) => request.get(`${API}${url}`, { headers: { Authorization: `Bearer ${sessions[who].token}` } });
  const mine = await get('tom', `/instructors/${id('tom')}/fees-to-collect`);
  const { data } = await mine.json();
  expect(data).toHaveLength(4);
  for (const fee of data) expect(Object.keys(fee).sort()).toEqual(['amount', 'kind', 'lessonId', 'missedOn', 'owedToName']);
  for (const [who, of] of [['maria', 'tom'], ['owner', 'tom'], ['staff', 'tom'], ['viewer', 'tom'], ['tom', 'maria']] as const)
    expect((await get(who, `/instructors/${id(of)}/fees-to-collect`)).status()).toBe(403);
  const ava = psql('-c', `select id from fee_flags where student_id='${idOf('Ava Mitchell')}'`);
  expect((await request.post(`${API}/fee-flags/${ava}/paid-to-me`, { headers: { Authorization: `Bearer ${sessions.tom.token}` }, data: { method: 'cash', paidOn: psql('-c', `select (now() at time zone 'America/Los_Angeles')::date`) } })).status()).toBeGreaterThanOrEqual(400);
  expect(toCollect('Ava Mitchell')).toHaveLength(1);
});
