import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { formProblems as problems } from './formProblems';

/**
 * Several lessons at once, with one payment (docs/ARCHITECTURE.md §128, TESTING.md
 * §2.170) in a real browser: every width, light and dark, 200% text, six lessons,
 * the keyboard alone; then booked for real as owner, admin and staff, with a time
 * that is taken meanwhile and with the answer lost, held against what was saved.
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000,
 * after booking-several-fill.sql:
 *   psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/booking-several-fill.sql
 *   npx playwright test -c playwright.booking-several.config.ts --trace off
 * WRITES: students of its own, with their lessons and payments, each in weeks of its
 * own. For a second run start the local copy again. E2E_SHOTS=<folder> saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
type Role = 'owner' | 'admin' | 'staff';
const sessions = {} as Record<Role, { token: string; tenantId: string; id: string }>;
let ids: Record<string, string>;
const headers = () => ({ Authorization: `Bearer ${sessions.owner.token}` });

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  for (const role of ['owner', 'admin', 'staff'] as const) {
    const { email, password } = logins.find((l) => l.role === role)!;
    const { data } = await (await request.post(`${API}/auth/login`, { data: { email, password } })).json();
    sessions[role] = { token: data.token, tenantId: data.tenantId, id: data.user.id };
  }
  const rows = (await (await request.get(`${API}/students/overview?limit=100`, { headers: headers() })).json()).data as { id: string; fullName: string }[];
  ids = Object.fromEntries(rows.map((r) => [r.fullName, r.id]));
  expect(ids).toHaveProperty(['Mia Reyes']);
});

const LONG = 'Maximiliana-Alexandra Featherstonehaugh-Several';
interface Look { width: number; height?: number; scheme?: 'light' | 'dark'; text?: number; role?: Role }
async function open(browser: Browser, id: string, { width, height, scheme = 'light', text = 100, role = 'owner' }: Look) {
  const phone = width < 1024;
  const page = await browser.newPage({ viewport: { width, height: height ?? (phone ? 844 : 768) }, colorScheme: scheme, hasTouch: phone, isMobile: phone, deviceScaleFactor: SHOTS ? 2 : 1, reducedMotion: 'reduce' });
  await page.addInitScript(([token, tenantId, size]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${size}%`; });
  }, [sessions[role].token, sessions[role].tenantId, String(text)]);
  await page.goto(`/students/${id}`);
  await page.getByRole('button', { name: /^Book a lesson/ }).filter({ visible: true }).first().click();
  await expect(times(page).first()).toBeVisible();
  return page;
}
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const choose = (page: Page, name: string | RegExp) => page.getByTestId('lesson-payment').locator('label').filter({ has: page.getByRole('radio', { name }) }).click();
const times = (page: Page) => page.locator('[data-time]');
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
const quiet = (page: Page) => expect(page.getByTestId('times-busy')).toHaveCount(0);
const weeksOn = async (page: Page, weeks: number) => {
  for (let i = 0; i < weeks; i += 1) { await button(page, 'The week after').click(); await quiet(page); }
};
/** Presses a time of that weekday (0 is Sunday) in the week on the screen, and says which one. */
async function pickOn(page: Page, weekday: number, n = 0) {
  const days = page.getByRole('group', { name: 'Days' });
  if (await days.count()) await days.getByRole('button').nth(weekday).click();
  const all = await times(page).evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.time!));
  const at = all.filter((t) => new Date(`${t.slice(0, 10)}T12:00:00Z`).getUTCDay() === weekday)[n];
  await page.locator(`[data-time="${at}"]`).click();
  await expect(page.locator(`[data-time="${at}"]`)).toHaveAccessibleName(/picked/);
  return at;
}
const goOn = async (page: Page) => {
  const next = button(page, 'Continue');
  if (await next.count()) await next.click();
  await expect(page.getByTestId('lesson-payment')).toBeVisible();
  await expect(page.getByText('Getting the price and what is owed.')).toHaveCount(0);
};
const pickWeek = async (page: Page, weekdays: number[]) => { const at: string[] = []; for (const d of weekdays) at.push(await pickOn(page, d)); return at; };

// ---- How it looks ---------------------------------------------------------------

for (const width of [320, 375, 768, 1024, 1366, 1920])
  for (const text of [100, 200])
    test(`${width}px, ${text}% text, six lessons: everything fits, and the buttons stay in sight`, async ({ browser }) => {
      for (const [name, scheme] of [['Olga Sixfold', 'light'], [LONG, 'dark']] as const) {
        const page = await open(browser, ids[name], { width, text, scheme });
        await weeksOn(page, 1);
        await pickWeek(page, [1, 2, 3, 4, 5]);
        await weeksOn(page, 1);
        await pickOn(page, 1);
        expect(await problems(page), 'the times').toEqual([]);
        await shot(page, `fit-times-${width}-${text}-${scheme}`);
        // The seventh is one too many.
        if (await button(page, 'Continue').count()) await expect(page.getByTestId('booking-bar')).toContainText('6 lessons picked');
        await goOn(page);
        await expect(page.getByRole('list', { name: 'Lessons' }).getByRole('listitem')).toHaveCount(6);
        await expect(page.getByTestId('lesson-payment').getByRole('radiogroup', { name: 'Amount' }).getByRole('radio')).toHaveCount(4);
        await choose(page, 'Zelle');
        expect(await problems(page), 'check and book').toEqual([]);
        for (const b of [/^Record \$900 and book 6 lessons$/, 'Book without payment']) await expect(button(page, b)).toBeInViewport({ ratio: 1 });
        await shot(page, `fit-check-${width}-${text}-${scheme}`);
        await page.getByRole('button', { name: /^Change lesson 6/ }).click();
        await page.locator('label').filter({ hasText: 'Another place' }).click();
        expect(await problems(page), 'change').toEqual([]);
        await shot(page, `fit-change-${width}-${text}-${scheme}`);
        await page.close();
      }
    });

test('a laptop of 1366x768 with four lessons: both buttons in sight, the part above them scrolls', async ({ browser }) => {
  const page = await open(browser, ids['Olga Sixfold'], { width: 1366 });
  await weeksOn(page, 1);
  await pickWeek(page, [1, 2, 4, 5]);
  await goOn(page);
  for (const b of ['Choose how they paid', 'Book without payment']) await expect(button(page, b)).toBeInViewport({ ratio: 1 });
  const note = button(page, 'Add a note for the instructor');
  await note.scrollIntoViewIfNeeded();
  await expect(note).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('button', { name: /^Change lesson 1/ })).not.toBeInViewport({ ratio: 1 });
  for (const b of ['Choose how they paid', 'Book without payment']) await expect(button(page, b)).toBeInViewport({ ratio: 1 });
  await shot(page, 'four-1366');
  await page.close();
});

for (const width of [375, 390, 1366])
  for (const scheme of ['light', 'dark'] as const)
    test(`as in the pictures, ${width}px, ${scheme}`, async ({ browser }) => {
      const page = await open(browser, ids['Mia Reyes'], { width, scheme });
      await expect(page.getByRole('dialog')).toContainText('3 lessons left. Pick one time or more.');
      await weeksOn(page, 1);
      await pickOn(page, 4, 1);
      await pickOn(page, 2);
      await expect(page.locator('[data-time][aria-label*="lesson 1"]')).toHaveCount(1);
      if (width < 1366) await expect(page.getByTestId('booking-bar')).toContainText('2 lessons pickedTue and Thu');
      await quiet(page);
      await shot(page, `several-1-times-${width}-${scheme}`);
      await goOn(page);
      await page.getByRole('button', { name: /^Change lesson 2/ }).click();
      await page.locator('label').filter({ hasText: 'Another place' }).click();
      await page.getByRole('textbox', { name: 'Address of the other place' }).fill('Bayview High, National City, CA 91950');
      await shot(page, `several-change-${width}-${scheme}`);
      await button(page, 'Done').click();
      await expect(page.getByRole('list', { name: 'Lessons' })).toContainText('Bayview High');
      await expect(page.getByRole('dialog')).toContainText(/Permit expires .*, before lesson 2/);
      await expect(page.getByTestId('lesson-payment')).toContainText('2 lessons, $150 each');
      await expect(page.getByText('Checking that')).toHaveCount(0);
      expect(await problems(page)).toEqual([]);
      if (width === 1366) await choose(page, 'Zelle');
      await shot(page, `several-2-payment-${width}-${scheme}`);
      await page.close();
    });

test('credit and a discount of the school: "First lesson" is what the server says is due for it', async ({ browser }) => {
  const page = await open(browser, ids['Dex Partly'], { width: 375 });
  await weeksOn(page, 1);
  await pickWeek(page, [2, 4]);
  await goOn(page);
  await expect(page.getByTestId('lesson-payment')).toContainText('2 lessons, $150 each, $50 credit');
  expect(await page.getByRole('radiogroup', { name: 'Amount' }).locator('label').allInnerTexts()).toEqual(['$250\nBoth lessons', '$100\nFirst lesson', 'Other\nType it']);
  await page.close();
});

// ---- For real ------------------------------------------------------------------

let made = 0;
async function newStudent(request: APIRequestContext, name: string) {
  const run = `${Date.now()}`.slice(-6) + ++made + test.info().parallelIndex;
  const res = await request.post(`${API}/students`, { headers: headers(), data: { fullName: `${name} Run${run}`, email: `several${run}@example.com`, phone: '(555) 010-0043', dateOfBirth: '2011-01-01', addressLine1: '342 Test Ave', city: 'National City', state: 'CA', zipCode: '91950' } });
  expect(res.status(), await res.text()).toBe(201);
  return (await res.json()).data.id as string;
}
const get = async (request: APIRequestContext, url: string) => (await (await request.get(`${API}${url}`, { headers: headers() })).json()).data;
const savedFor = async (request: APIRequestContext, id: string) => ({
  lessons: ((await get(request, `/lessons/student/${id}`)) as { date: string; startTime: string; cost: string; lessonNumber: number }[]).map((l) => `${l.date.slice(0, 10)} ${l.startTime.slice(0, 5)} ${l.cost} #${l.lessonNumber}`).sort(),
  payments: ((await get(request, `/payments/student/${id}`)) as Record<string, unknown>[]).map((p) => [p.amount, p.paymentMethod, p.status, p.createdBy]),
});
const rowsOf = (at: string[], cost = '150.00') => [...at].sort().map((t, i) => `${t} ${cost} #${i + 1}`);

for (const [i, role] of (['owner', 'admin', 'staff'] as const).entries())
  for (const [j, width] of [375, 1366].entries())
    test(`${role}, ${width}px: two booked and paid together, then the last one alone`, async ({ browser, request }) => {
      const id = await newStudent(request, 'Mia');
      const page = await open(browser, id, { width, role });
      await weeksOn(page, 2 + i * 2 + j);
      const at = await pickWeek(page, [4, 2]);
      await goOn(page);
      await choose(page, 'Zelle');
      await button(page, 'Record $300 and book 2 lessons').dblclick();
      await expect(page.getByRole('heading', { name: '2 lessons booked' })).toBeFocused();
      await expect(page.getByRole('dialog')).toContainText('1 lesson left to book');
      await expect(page.getByRole('dialog')).toContainText('Paid today$300, ZelleBalancePaid');
      await page.waitForTimeout(150);
      expect(await problems(page)).toEqual([]);
      await shot(page, `several-3-booked-${role}-${width}`);
      const paid = ['300.00', 'zelle', 'confirmed', sessions[role].id];
      expect(await savedFor(request, id)).toEqual({ lessons: rowsOf(at), payments: [paid] });
      const [receipt] = await Promise.all([page.context().waitForEvent('page'), button(page, 'Receipt').click()]);
      await expect(receipt.getByText(/300\.00/).first()).toBeVisible();
      await receipt.close();

      await button(page, 'Book another').click();
      await quiet(page);
      const last = await pickOn(page, 5);
      await goOn(page);
      await button(page, 'Book without payment').click();
      await expect(page.getByRole('heading', { name: 'Lesson booked' })).toBeVisible();
      await expect(page.getByRole('dialog')).toContainText('Balance$150 owed');
      expect(await savedFor(request, id)).toEqual({ lessons: rowsOf([...at, last]), payments: [paid] });
      await button(page, 'Done').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.close();
    });

/** Somebody else books these of the lessons just before they arrive. */
const taking = async (page: Page, request: APIRequestContext, which: number[]) => {
  let took = false;
  await page.route(/\/api\/v1\/lessons\/several$/, async (route) => {
    if (!took) {
      took = true;
      const { lessons, duration, cost } = route.request().postDataJSON();
      for (const n of which) {
        const res = await request.post(`${API}/lessons`, { headers: headers(), data: { ...lessons[n], duration, cost, lessonType: 'behind_wheel', studentId: await newStudent(request, 'Other') } });
        expect(res.status(), await res.text()).toBe(201);
      }
    }
    await route.continue();
  });
};

for (const [j, width] of [375, 1366].entries())
  test(`one was just taken, ${width}px: the other is booked, the payment is whole, and the credit is used for the next`, async ({ browser, request }) => {
    const id = await newStudent(request, 'Mia');
    const page = await open(browser, id, { width });
    await weeksOn(page, 8 + j);
    const at = await pickWeek(page, [2, 4]);
    await goOn(page);
    await choose(page, 'Zelle');
    await taking(page, request, [1]);
    await button(page, 'Record $300 and book 2 lessons').click();
    await expect(page.getByRole('heading', { name: '1 of 2 lessons booked' })).toBeFocused();
    await expect(page.getByRole('dialog')).toContainText('is not booked. Somebody else just took it. The $150 for it stays as credit.');
    await expect(page.getByRole('dialog')).toContainText('Paid today$300, ZelleBalance$150 credit');
    await page.waitForTimeout(150);
    expect(await problems(page)).toEqual([]);
    await shot(page, `several-4-one-taken-${width}`);
    expect(await savedFor(request, id)).toEqual({ lessons: rowsOf([at[0]]), payments: [['300.00', 'zelle', 'confirmed', sessions.owner.id]] });
    await button(page, 'Pick another time').click();
    await quiet(page);
    await shot(page, `several-again-${width}`);
    const next = await pickOn(page, 4);
    expect(next.slice(0, 10)).toBe(at[1].slice(0, 10));
    await goOn(page);
    await expect(page.getByTestId('lesson-payment')).toContainText('Paid from credit');
    await button(page, 'Book the lesson').click();
    await expect(page.getByRole('dialog')).toContainText('BalancePaid');
    expect(await savedFor(request, id)).toEqual({ lessons: rowsOf([at[0], next]), payments: [['300.00', 'zelle', 'confirmed', sessions.owner.id]] });
    await page.close();
  });

for (const [j, width] of [375, 1366].entries())
  test(`both were just taken, ${width}px: nothing is saved, and nothing is sent by itself`, async ({ browser, request }) => {
    const id = await newStudent(request, 'Mia');
    const page = await open(browser, id, { width });
    await weeksOn(page, 10 + j);
    await pickWeek(page, [2, 4]);
    await goOn(page);
    await choose(page, 'Cash');
    await taking(page, request, [0, 1]);
    await button(page, 'Record $300 and book 2 lessons').click();
    await expect(page.getByTestId('booking-refusal')).toHaveText('Nothing was booked and no payment was recorded. These times were just taken. Pick others.');
    await quiet(page);
    await shot(page, `several-none-${width}`);
    expect(await savedFor(request, id)).toEqual({ lessons: [], payments: [] });
    const at = await pickWeek(page, [1, 3]);
    await goOn(page);
    await expect(page.getByRole('radio', { name: 'Cash' })).toBeChecked();
    await button(page, 'Record $300 and book 2 lessons').click();
    await expect(page.getByRole('heading', { name: '2 lessons booked' })).toBeVisible();
    expect(await savedFor(request, id)).toEqual({ lessons: rowsOf(at), payments: [['300.00', 'cash', 'confirmed', sessions.owner.id]] });
    await page.close();
  });

for (const [j, width] of [375, 1366].entries())
  test(`the answer is lost, ${width}px: looked up, never sent twice`, async ({ browser, request }) => {
    const id = await newStudent(request, 'Lost');
    const page = await open(browser, id, { width });
    let arrives = false;
    let sent = 0;
    await page.route(/\/api\/v1\/lessons\/several$/, async (route) => {
      sent += 1;
      if (arrives) await route.fetch();
      await route.abort('connectionreset');
    });
    await weeksOn(page, 12 + j);
    const at = await pickWeek(page, [2, 4]);
    await goOn(page);
    await choose(page, 'Venmo');
    await button(page, 'Record $300 and book 2 lessons').click();
    await expect(page.getByRole('alert')).toHaveText('No answer came back. It may have been booked.');
    expect(await problems(page)).toEqual([]);
    await shot(page, `several-lost-${width}`);
    await expect(page.getByRole('button', { name: /^(Record|Book without)/ })).toHaveCount(0);
    await button(page, 'Check now').click();
    await expect(page.getByRole('alert')).toHaveText('Nothing was booked and no payment was recorded. You can try again.');
    arrives = true;
    await button(page, 'Record $300 and book 2 lessons').click();
    await button(page, 'Check now').click();
    await expect(page.getByRole('heading', { name: '2 lessons booked' })).toBeVisible();
    await expect(page.getByRole('dialog')).toContainText('Paid today$300, VenmoBalancePaid');
    expect(sent).toBe(2);
    expect(await savedFor(request, id)).toEqual({ lessons: rowsOf(at), payments: [['300.00', 'venmo', 'confirmed', sessions.owner.id]] });
    await page.close();
  });

for (const [j, width] of [375, 1366].entries())
  test(`the keyboard alone, ${width}px: pick, take off, change, remove, pay, book`, async ({ browser, request }) => {
    const id = await newStudent(request, 'Keys');
    const page = await open(browser, id, { width });
    const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.closest('label')?.textContent ?? document.activeElement?.textContent ?? '');
    /** Tab until it is there; never lost on the way. */
    const tabTo = async (name: RegExp) => {
      for (let i = 0; i < 60; i += 1) {
        if (name.test(await focused())) {
          const ring = await page.evaluate(() => getComputedStyle(document.activeElement!.closest('label') ?? document.activeElement!).boxShadow);
          expect(ring, `${name} has a ring`).not.toBe('none');
          return;
        }
        await page.keyboard.press('Tab');
        expect(await page.evaluate(() => document.activeElement?.closest('[role=dialog]') !== null)).toBe(true);
      }
      throw new Error(`${name} can't be reached; at "${await focused()}"`);
    };
    const go = async (name: RegExp) => { await tabTo(name); await page.keyboard.press('Enter'); };
    for (let i = 0; i < 14 + j; i += 1) { await go(/^The week after$/); await quiet(page); }
    const wide = width === 1366;
    const day = async (name: string) => { if (!wide) await go(new RegExp(`^${name},`)); };
    const time = wide ? /^\w+day, .*\d+:\d\d [AP]M/ : /^\d+:\d\d [AP]M/;
    if (!wide) await day('Monday');
    await go(time);
    await day('Tuesday');
    if (wide) { await tabTo(time); await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); } else await go(time);
    await day('Wednesday');
    if (wide) { await page.keyboard.press('ArrowRight'); await page.keyboard.press('Enter'); } else await go(time);
    await expect(page.locator('[data-time][aria-label$="picked, lesson 3"]')).toHaveCount(1);
    // Off, and on again: the focus stays on the time.
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-time][aria-label$="picked, lesson 3"]')).toHaveCount(0);
    expect(await focused()).toMatch(time);
    await expect(page.locator('[data-time][aria-disabled=true]')).toHaveCount(0);
    await page.keyboard.press('Enter');
    if (!wide) await go(/^Continue$/);
    await go(/^Change lesson 2/);
    await go(/^Remove this lesson$/);
    await expect.poll(focused).toMatch(/^Change lesson 2/);
    await go(/^Change lesson 1/);
    await tabTo(/^(Home|.*Closest|.*Distance|.*Nearby|.*further|.*Far)/);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Escape');
    await expect.poll(focused).toMatch(/^Change lesson 1/);
    await tabTo(/^\$300/);
    await page.keyboard.press('ArrowRight');
    await tabTo(/^Cash/);
    await page.keyboard.press('Space');
    await go(/^Record \$150 and book 2 lessons$/);
    await expect(page.getByRole('heading', { name: '2 lessons booked' })).toBeFocused();
    const { lessons, payments } = await savedFor(request, id);
    expect(lessons).toHaveLength(2);
    expect(payments).toEqual([['150.00', 'cash', 'confirmed', sessions.owner.id]]);
    await page.close();
  });
