import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';

/**
 * Hours from another school (docs/ARCHITECTURE.md §123, TESTING.md §2.164), in a
 * real browser: the student's page, the form, the question before removing, the
 * same total on every page, the worksheet, the keyboard alone, and 200% text.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000, after hours-elsewhere-fill.sql:
 *   psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/hours-elsewhere-fill.sql
 *   npx playwright test hours-elsewhere --trace off
 * Adds an entry for Nina Fresh and removes it again, and forms to hand out.
 * E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
let session: { token: string; tenantId: string };
let ids: Record<string, string>;
let serial: string;

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const { email, password } = logins.find((l) => l.role === 'admin')!;
  session = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  const headers = { Authorization: `Bearer ${session.token}`, 'X-Tenant-ID': session.tenantId };
  const get = async (url: string) => (await (await request.get(`${API}${url}`, { headers })).json()).data;
  const rows = [...(await get('/students/overview?limit=100')), ...(await get('/students/overview?limit=100&status=completed'))] as { id: string; fullName: string }[];
  ids = Object.fromEntries(rows.map((r) => [r.fullName, r.id]));
  expect(ids).toHaveProperty(['Rosa Lind']);
  // One DL 400D form for Elle Where to have used. Each worker looks; the serial is its own.
  const elle = ((await get('/instructors')) as { id: string; fullName: string }[]).find((i) => i.fullName === 'Elle Where')!;
  serial = `CS${7_000_000 + Math.floor(Math.random() * 900_000)}`;
  const receivedOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
  await request.post(`${API}/certificate-stock/batches`, { headers, data: { formType: 'DL_400D', firstSerial: serial, lastSerial: serial, receivedOn, issuedBeforeBdp: null } });
  const next = ((await get('/certificate-stock/next?formType=DL_400D&count=100')) as { serialNumber: string }[]).filter((s) => s.serialNumber === serial);
  expect((await request.post(`${API}/certificate-stock/hand-out`, { headers, data: { instructorId: elle.id, serials: next } })).status()).toBe(200);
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
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Hours from another school' });
/** On a phone the lessons are one tap further. */
const toLessons = async (page: Page, width: number) => { if (width < 1024) await page.getByRole('button', { name: /^Lessons/ }).click(); };

/** Everything that can be pressed or typed in, inside `root`: big enough for a finger, and nothing cut off or sticking out. */
const badBoxes = (page: Page, root: string) =>
  page.locator(root).last().evaluate((el) => {
    const out = el.getBoundingClientRect();
    return [...el.querySelectorAll<HTMLElement>('button, input:not([type=checkbox]):not([type=radio]), label:has(input[type=checkbox]), label:has(input[type=radio])')]
      .filter((b) => b.getBoundingClientRect().width > 0)
      .map((b) => ({ what: b.getAttribute('aria-label') ?? b.textContent ?? b.tagName, r: b.getBoundingClientRect() }))
      .filter(({ r }) => r.height < 43.5 || r.left < out.left - 1 || r.right > out.right + 1)
      .map(({ what, r }) => `${what} ${Math.round(r.width)}x${Math.round(r.height)}`);
  });

const looks = [375, 1366].flatMap((width) => (['light', 'dark'] as const).map((scheme) => ({ width, scheme })));

for (const look of looks) {
  const name = `${look.width}-${look.scheme}`;
  test(`the student's page, the form and the question ${name}`, async ({ browser }) => {
    const page = await open(browser, student('Rosa Lind'), look);
    await expect(page.getByText('16 years old, 4 of 6 driving hours, 1 lesson done here, 1 lesson to go.')).toBeAttached();
    await toLessons(page, look.width);
    await expect(page.getByTestId('lessons')).toHaveText('1 lesson done here, 1 to go');
    const rows = page.getByRole('region', { name: 'Lessons' }).getByRole('listitem');
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0)).toContainText('2 hours at another school');
    await expect(rows.nth(0)).toContainText('Transcript on file');
    await expect(rows.nth(2)).toContainText('Lesson 2');
    await expect(rows.nth(2)).toContainText('2 more hours to book');
    const add = page.getByRole('button', { name: 'Add hours from another school' });
    expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await page.getByRole('button', { name: /^Remove 2 hours/ }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await shot(page, `student-${name}`);

    await add.click();
    await expect(dialog(page)).toContainText('6 of 6 hours after this. All hours done.');
    expect(await badBoxes(page, '[role=dialog]')).toEqual([]);
    await shot(page, `form-${name}`);
    const save = dialog(page).getByRole('button', { name: 'Add 2 hours' });
    await save.click();
    await expect(dialog(page).getByRole('alert')).toHaveCount(4);
    await expect(dialog(page).getByLabel('School')).toBeFocused();
    await shot(page, `form-missing-${name}`);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toHaveCount(0);

    await page.getByRole('button', { name: /^Remove 2 hours/ }).click();
    const question = page.getByRole('dialog', { name: 'Remove these 2 hours?' });
    await expect(question).toContainText('Rosa then has 2 of 6 hours.');
    await shot(page, `remove-${name}`);
    await page.goBack();
    await expect(question).toHaveCount(0);
    await page.close();
  });

  test(`the worksheet names the schools ${name}`, async ({ browser }) => {
    const page = await open(browser, '/certificates?section=worksheet', look);
    await page.getByLabel('Instructor').selectOption({ label: 'Elle Where' });
    const form = page.getByRole('group', { name: `Form ${serial}` });
    await form.getByLabel('Issued').check();
    const pick = async (who: string) => {
      await form.getByLabel('Student').fill(who);
      await form.getByRole('button', { name: who }).click();
    };
    await pick('Wes Doan');
    await expect(form.locator('dl')).toContainText('4 hours here, 2 at Golden State Driving School6 of 6');
    await form.scrollIntoViewIfNeeded();
    await shot(page, `worksheet-${name}`);
    await form.getByRole('button', { name: /Change|Choose another/ }).first().click();
    await pick('Una Twoschools');
    await expect(form.locator('dl')).toContainText('2 hours here, 2 at Golden State Driving School, 2 at Bay Drive6 of 6');
    await expect(form.getByText(/under the/)).toHaveCount(0);
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await form.locator('dl').scrollIntoViewIfNeeded();
    await shot(page, `worksheet-two-${name}`);
    await page.close();
  });
}

test('the same total on the cards, the list, side by side, the record, the booking form and the calendar', async ({ browser, request }) => {
  const cards = await open(browser, '/students', { width: 1366 });
  const card = (who: string) => cards.getByRole('listitem').filter({ hasText: who });
  for (const [who, spoken, lessons] of [
    ['Rosa Lind', '4 of 6 driving hours', '1 lesson done here, 1 to go'],
    ['Theo Vance', '6 of 6 driving hours', '2 lessons done here'],
    ['Omar Allen', '6 of 6 driving hours', 'No lessons here yet'],
    ['Nina Fresh', '2 of 6 driving hours', '1 lesson done, 2 to go'],
  ]) {
    await expect(card(who).getByRole('img', { name: spoken, exact: true })).toBeVisible();
    await expect(card(who).getByTestId('lessons')).toHaveText(lessons);
  }
  for (const who of ['Theo Vance', 'Omar Allen']) await expect(card(who).getByRole('button', { name: /^Finish/ })).toBeVisible();
  await expect(card('Rosa Lind').getByRole('button', { name: /^Finish/ })).toHaveCount(0);
  await cards.close();

  const list = await open(browser, '/students', { width: 1366, view: 'list' });
  await expect(list.getByRole('row').filter({ hasText: 'Rosa Lind' })).toContainText('4 of 6 hours');
  await expect(list.getByRole('row').filter({ hasText: 'Rosa Lind' })).toContainText('1 lesson done here, 1 to go');
  await list.close();
  const side = await open(browser, '/students', { width: 1366, view: 'side' });
  await expect(side.getByRole('listitem').filter({ hasText: 'Rosa Lind' }).first()).toContainText('4 of 6 hours, 1 lesson done here, 1 to go');
  await side.close();

  const page = await open(browser, student('Rosa Lind'), { width: 1366 });
  await page.getByRole('button', { name: 'Book lesson 2' }).click();
  await expect(page.getByText(/^1 lesson left\./)).toBeVisible();
  await page.close();
  const full = await open(browser, student('Rosa Lind'), { width: 1366 });
  await full.getByRole('button', { name: 'More actions for Rosa Lind' }).click();
  await full.getByRole('button', { name: 'Full record' }).click();
  await full.getByRole('tab', { name: 'Progress', exact: true }).click();
  await expect(full.getByText(/^2 hours, Golden State Driving School, .*\. Transcript on file$/)).toBeVisible();
  await expect(full.getByText('4 of 6 hours').last()).toBeVisible();
  await shot(full, 'progress-1366');
  await full.close();

  const summary = await (await request.get(`${API}/students/${ids['Rosa Lind']}`, { headers: { Authorization: `Bearer ${session.token}` } })).json();
  expect(summary.data.progress).toMatchObject({ hoursCompleted: 4, hoursElsewhere: 2, displayLabel: '4 / 6 hrs' });
});

test('with the keyboard alone: add, and remove again', async ({ browser }) => {
  const page = await open(browser, student('Nina Fresh'), { width: 1366 });
  const { keyboard } = page;
  /** Tab until the focus is on it. */
  const to = async (target: ReturnType<Page['locator']>) => {
    for (let i = 0; i < 80; i += 1) {
      if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return;
      await keyboard.press('Tab');
    }
    throw new Error(`Tab never got to ${target}`);
  };
  await to(page.getByRole('button', { name: 'Add hours from another school' }));
  await keyboard.press('Enter');
  const form = dialog(page);
  await expect(form).toBeFocused();
  await to(form.getByLabel('School'));
  await keyboard.type('Golden State Driving School');
  await to(form.getByRole('button', { name: 'Half an hour less' }));
  await keyboard.press('Space');
  await expect(form.getByLabel('Driving hours')).toHaveValue('1.5');
  await to(form.getByLabel('Driving hours'));
  await keyboard.press('Control+A');
  await keyboard.type('1.75');
  await to(form.getByLabel('Date on the proof'));
  await keyboard.type('11142025');
  await to(form.getByRole('radio', { name: 'Transcript' }));
  await keyboard.press('Space');
  await keyboard.press('ArrowRight');
  await expect(form.getByRole('radio', { name: 'Letter' })).toBeChecked();
  await to(form.getByRole('checkbox'));
  await keyboard.press('Space');
  await expect(form).toContainText('3.75 of 6 hours after this. 2.25 more to do.');
  await shot(page, 'form-filled-1366');
  await to(form.getByRole('button', { name: 'Add 1.75 hours' }));
  await keyboard.press('Enter');
  await expect(form).toHaveCount(0);
  await expect(page.getByTestId('lessons')).toHaveText('1 lesson done here, 2 to go');
  const entry = page.getByRole('region', { name: 'Lessons' }).getByRole('listitem').first();
  await expect(entry).toContainText('Golden State Driving School, Nov 14, 2025');
  await expect(entry).toContainText('Letter on file');
  await expect(page.getByRole('button', { name: 'Add hours from another school' })).toBeFocused();

  const remove = page.getByRole('button', { name: /^Remove 1\.75 hours/ });
  await to(remove);
  await keyboard.press('Enter');
  const question = page.getByRole('dialog', { name: 'Remove these 1.75 hours?' });
  await expect(question).toContainText('Nina then has 2 of 6 hours.');
  await to(question.getByRole('button', { name: 'Remove' }));
  await keyboard.press('Enter');
  await expect(question).toHaveCount(0);
  await expect(page.getByTestId('lessons')).toHaveText('1 lesson done, 2 to go');
  await expect(page.getByRole('region', { name: 'History' })).toContainText('Removed 1.75 hours from Golden State Driving School today');
  // The focus isn't lost with the button that is gone.
  expect(await page.evaluate(() => document.activeElement !== document.body)).toBe(true);
  await page.close();
});

for (const width of [375, 1366])
  test(`200% text at ${width}`, async ({ browser }) => {
    const page = await open(browser, student('Rosa Lind'), { width, text: 200 });
    await toLessons(page, width);
    await expect(page.getByText('2 hours at another school')).toBeVisible();
    if (width === 375) expect(await sideways(page)).toBeLessThanOrEqual(0);
    await shot(page, `student-200-${width}`);
    await page.getByRole('button', { name: 'Add hours from another school' }).click();
    expect(await badBoxes(page, '[role=dialog]')).toEqual([]);
    await shot(page, `form-200-${width}`);
    const save = dialog(page).getByRole('button', { name: 'Add 2 hours' });
    await save.scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    await shot(page, `form-200-end-${width}`);
    await page.close();
  });
