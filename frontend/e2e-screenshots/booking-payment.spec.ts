import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';

/**
 * Taking the payment while booking (docs/ARCHITECTURE.md §127, TESTING.md §2.169)
 * in a real browser: every width, light and dark, 200% text, and what each kind of
 * student sees; then booked and paid for real as owner, admin and staff, and with
 * the answer lost, held against what the server saved.
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000,
 * after booking-payment-fill.sql:
 *   psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/booking-payment-fill.sql
 *   npx playwright test -c playwright.booking-payment.config.ts --trace off
 * WRITES: eleven students of its own, with their lessons and payments.
 * E2E_SHOTS=<folder> also saves pictures.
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
  expect(ids).toHaveProperty(['Olga Older']);
});

const LONG = 'Maximiliana-Alexandra Featherstonehaugh-Montgomery';
interface Look { width: number; height?: number; scheme?: 'light' | 'dark'; text?: number; role?: Role }
async function open(browser: Browser, id: string, { width, height, scheme = 'light', text = 100, role = 'owner' }: Look) {
  const phone = width < 1024;
  const page = await browser.newPage({ viewport: { width, height: height ?? (phone ? 812 : 768) }, colorScheme: scheme, hasTouch: phone, isMobile: phone, deviceScaleFactor: SHOTS ? 2 : 1, reducedMotion: 'reduce' });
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
const radio = (page: Page, name: string | RegExp) => page.getByTestId('lesson-payment').getByRole('radio', { name });
const choose = (page: Page, name: string | RegExp) => page.getByTestId('lesson-payment').locator('label').filter({ has: page.getByRole('radio', { name }) }).click();
const times = (page: Page) => page.locator('[data-time]');
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };
/** Picks the n-th time of a week that is `weeks` on, and goes to "Check and book". */
async function pick(page: Page, weeks = 0, n = 0) {
  for (let i = 0; i < weeks; i += 1) {
    await button(page, 'The week after').click();
    await expect(page.getByTestId('times-busy')).toHaveCount(0);
  }
  await times(page).nth(n).click();
  const at = (await page.locator('[data-time][aria-label$="picked"]').getAttribute('data-time'))!;
  const next = button(page, 'Continue');
  if (await next.isVisible()) await next.click();
  await expect(page.getByTestId('lesson-payment')).toBeVisible();
  await expect(page.getByText('Getting the price and what is owed.')).toHaveCount(0);
  return at;
}

/** What is wrong with the form that is open: cut off, sticking out, too small to press, or too faint. */
const problems = async (page: Page) => {
  await page.waitForTimeout(250); // a color that is still changing
  return page.evaluate(() => {
    const out: string[] = [];
    const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const light = (c: number[]) => { const [x, y, z] = c.map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)); return 0.2126 * x + 0.7152 * y + 0.0722 * z; };
    const ratio = (a: number[], b: number[]) => { const [x, y] = [light(a.slice(0, 3)), light(b.slice(0, 3))].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const behind = (el: Element | null): number[] => { for (let at = el; at; at = at.parentElement) { const c = parse(getComputedStyle(at).backgroundColor); if (c.length === 3 || c[3] === 1) return c; } return [255, 255, 255]; };
    const boxes = [...document.querySelectorAll<HTMLElement>('[data-modal] *')].filter((e) => e.getClientRects().length > 0 && !e.closest('.sr-only, svg')
      // The names beside the week are cut off at 200% text, and were before the payment part.
      && !/^(Morning|Afternoon|Evening)$/.test(e.textContent!));
    if (document.documentElement.scrollWidth > innerWidth) out.push('the page scrolls sideways');
    for (const e of boxes) {
      const r = e.getBoundingClientRect();
      const name = `${e.tagName} ${e.getAttribute('aria-label') ?? e.textContent}`.slice(0, 70);
      const style = getComputedStyle(e);
      if (r.right > innerWidth + 1 || r.left < -1) out.push(`outside: ${name}`);
      if (e.scrollWidth > e.clientWidth + 1 && style.display !== 'inline') out.push(`cut off or scrolls sideways: ${name}`);
      if (e.matches('button, label, select, textarea, input:not([type=radio])') && (e.tagName !== 'LABEL' || e.querySelector('input')) && r.height < 43.5) out.push(`small: ${name} ${r.height}`);
      const words = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      if (words && !e.closest(':disabled') && ratio(parse(style.color), behind(e)) < 4.5) out.push(`faint: ${name} ${ratio(parse(style.color), behind(e)).toFixed(2)}`);
    }
    return out;
  });
};
/** The buttons stand still and cover nothing: `target` can be brought above them. */
async function clearOfBar(page: Page, target: ReturnType<Page['locator']>) {
  await target.scrollIntoViewIfNeeded();
  await target.focus();
  await page.waitForTimeout(100);
  const [box, first] = [await target.locator('xpath=ancestor-or-self::*[self::label or self::input][1]').boundingBox(), await page.getByRole('button', { name: /^(Record|Choose how|Type the)/ }).boundingBox()];
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(first!.y);
  await expect(button(page, 'Book without payment')).toBeInViewport({ ratio: 1 });
}

for (const width of [320, 375, 768, 1024, 1366, 1920])
  for (const text of [100, 200])
    test(`${width}px, ${text}% text: everything fits, and the buttons cover nothing`, async ({ browser }) => {
      for (const [name, scheme] of [['Olga Older', 'light'], [LONG, 'dark']] as const) {
        const page = await open(browser, ids[name], { width, text, scheme });
        await pick(page);
        expect(await problems(page), 'at the start').toEqual([]);
        await shot(page, `fit-start-${width}-${text}-${scheme}`);
        await choose(page, 'Check');
        await choose(page, /^Other/);
        await expect(page.getByRole('spinbutton', { name: /Amount/ })).toBeFocused();
        await page.keyboard.type('512.25');
        await expect(button(page, 'Record $512.25 and book')).toBeVisible();
        await expect(page.getByText('$212.25 will stay as credit.')).toBeAttached();
        expect(await problems(page), 'all of it open').toEqual([]);
        for (const last of [radio(page, 'PayPal'), page.getByRole('textbox', { name: /Check number/ }), page.getByRole('spinbutton', { name: /Amount/ })]) await clearOfBar(page, last);
        await shot(page, `fit-open-${width}-${text}-${scheme}`);
        await page.close();
      }
    });

test('a phone with the keyboard open: the field being typed in stays above the buttons', async ({ browser }) => {
  const page = await open(browser, ids['Olga Older'], { width: 375 });
  await pick(page);
  await choose(page, /^Other/);
  // Phones shrink only what is visible: the same happens here.
  await page.evaluate(() => {
    Object.defineProperty(window.visualViewport!, 'height', { get: () => 812 - 300, configurable: true });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  });
  await page.waitForTimeout(150);
  const [field, first, second] = [await page.getByRole('spinbutton', { name: /Amount/ }).boundingBox(), await button(page, 'Choose how they paid').boundingBox(), await button(page, 'Book without payment').boundingBox()];
  expect(second!.y + second!.height).toBeLessThanOrEqual(512);
  expect(field!.y).toBeGreaterThanOrEqual(0);
  expect(field!.y + field!.height).toBeLessThanOrEqual(first!.y);
  await shot(page, 'keyboard-375');
  await page.close();
});

test('the keyboard alone: arrows choose, one stop for each group, and the ring is seen', async ({ browser }) => {
  const page = await open(browser, ids['Olga Older'], { width: 1366 });
  await pick(page);
  await radio(page, /^\$150/).focus();
  await page.keyboard.press('ArrowRight');
  await expect(radio(page, /^\$300/)).toBeChecked();
  await page.keyboard.press('Tab');
  await expect(radio(page, 'Cash')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(radio(page, 'Card')).toBeChecked();
  expect(await page.getByTestId('lesson-payment').locator('label', { hasText: 'Card' }).evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
  await expect(button(page, 'Record $300 and book')).toBeEnabled();
  await page.close();
});

for (const width of [375, 1366])
  for (const scheme of ['light', 'dark'] as const)
    test(`what each kind of student sees, ${width}px, ${scheme}`, async ({ browser }) => {
      const part = (page: Page) => page.getByTestId('lesson-payment');
      for (const [name, words, buttons] of [
        ['Nora New', 'Lesson price $150', ['Choose how they paid', 'Book without payment']],
        ['Dex Discount', 'Lesson price $145, $5 discount, $50 credit', ['Choose how they paid', 'Book without payment']],
        ['Cora Covered', 'Paid from credit', ['Book the lesson']],
        ['Ari Arranged', 'Payment arrangement on file', ['Book the lesson']],
      ] as const) {
        const page = await open(browser, ids[name], { width, scheme });
        await pick(page);
        await expect(part(page)).toContainText(words);
        for (const b of buttons) await expect(button(page, b)).toBeInViewport({ ratio: 1 });
        expect(await problems(page), name).toEqual([]);
        await shot(page, `${name.split(' ')[1].toLowerCase()}-${width}-${scheme}`);
        if (name === 'Ari Arranged') {
          await part(page).getByRole('button', { name: 'Take a payment' }).click();
          await expect(radio(page, /^\$150/)).toBeFocused();
        }
        await page.close();
      }
    });

// ---- For real ------------------------------------------------------------------

let made = 0;
async function newStudent(request: APIRequestContext, name: string) {
  const run = `${Date.now()}`.slice(-6) + ++made;
  const res = await request.post(`${API}/students`, { headers: headers(), data: { fullName: `${name} Run${run}`, email: `pay${run}@example.com`, phone: '(555) 010-0042', dateOfBirth: '1995-01-01', addressLine1: '1 Test St', city: 'Los Angeles', state: 'CA', zipCode: '90001' } });
  expect(res.status()).toBe(201);
  return (await res.json()).data.id as string;
}
const get = async (request: APIRequestContext, url: string) => (await (await request.get(`${API}${url}`, { headers: headers() })).json()).data;
const savedFor = async (request: APIRequestContext, id: string) => ({
  lessons: ((await get(request, `/lessons/student/${id}`)) as { date: string; startTime: string; cost: string }[]).map((l) => `${l.date.slice(0, 10)} ${l.startTime.slice(0, 5)} ${l.cost}`).sort(),
  payments: ((await get(request, `/payments/student/${id}`)) as Record<string, unknown>[]).map((p) => [p.amount, p.paymentMethod, p.status, p.paymentType, p.referenceNumber, p.createdBy]),
  owed: (await get(request, `/students/${id}`)).enrollments[0].paymentSummary.outstandingBalance as number | null,
});

for (const [i, role] of (['owner', 'admin', 'staff'] as const).entries())
  for (const [j, width] of [375, 1366].entries())
    test(`${role}, ${width}px: booked and paid together, then another one without a payment`, async ({ browser, request }) => {
      const id = await newStudent(request, 'Jamie');
      const page = await open(browser, id, { width, role });
      // Each one a week of its own, as they run side by side.
      const first = await pick(page, 1 + i * 2 + j);
      await shot(page, `real-${role}-${width}-1-check`);
      // aria-disabled, and it answers all the same.
      await button(page, 'Choose how they paid').click({ force: true });
      await expect(page.getByRole('alert')).toHaveText('Choose how they paid.');
      await expect(radio(page, 'Cash')).toBeFocused();
      await choose(page, 'Zelle');
      await shot(page, `real-${role}-${width}-2-ready`);
      await button(page, 'Record $150 and book').dblclick();
      await expect(page.getByRole('heading', { name: 'Lesson booked' })).toBeFocused();
      await expect(page.getByRole('dialog')).toContainText('Paid today$150, ZelleBalancePaid');
      await page.waitForTimeout(150);
      expect(await problems(page)).toEqual([]);
      await shot(page, `real-${role}-${width}-3-booked`);
      const paid = ['150.00', 'zelle', 'confirmed', 'lesson_payment', null, sessions[role].id];
      expect(await savedFor(request, id)).toEqual({ lessons: [`${first} 150.00`], payments: [paid], owed: 0 });

      const [receipt] = await Promise.all([page.context().waitForEvent('page'), button(page, 'Receipt').click()]);
      await expect(receipt.getByText(/150\.00/).first()).toBeVisible();
      await receipt.close();

      await button(page, 'Book another').click();
      await expect(page.getByTestId('times-busy')).toHaveCount(0);
      const second = await pick(page, 0, 1);
      await expect(button(page, 'Choose how they paid')).toBeVisible();
      await choose(page, 'Cash');
      await button(page, 'Book without payment').click();
      await expect(page.getByRole('dialog')).toContainText('Balance$150 owed');
      await expect(button(page, 'Receipt')).toHaveCount(0);
      expect(await savedFor(request, id)).toEqual({ lessons: [`${first} 150.00`, `${second} 150.00`].sort(), payments: [paid], owed: 150 });
      await button(page, 'Done').click();
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await page.close();
    });

for (const width of [375, 1366])
  test(`the answer is lost, ${width}px: looked up, never sent twice`, async ({ browser, request }) => {
    const id = await newStudent(request, 'Lost');
    const page = await open(browser, id, { width });
    let arrives = false;
    let sent = 0;
    await page.route(/\/api\/v1\/lessons$/, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      sent += 1;
      if (arrives) await route.fetch();
      await route.abort('connectionreset');
    });
    const at = await pick(page, width === 375 ? 7 : 8);
    await choose(page, 'Venmo');
    // It never arrived.
    await button(page, 'Record $150 and book').click();
    await expect(page.getByRole('alert')).toHaveText('No answer came back. It may have been booked.');
    expect(await problems(page)).toEqual([]);
    await shot(page, `lost-${width}`);
    await expect(page.getByRole('button', { name: /^(Record|Book without)/ })).toHaveCount(0);
    await button(page, 'Check now').click();
    await expect(page.getByRole('alert')).toHaveText('Nothing was booked and no payment was recorded. You can try again.');
    await shot(page, `lost-${width}-nothing`);
    expect(await savedFor(request, id)).toEqual({ lessons: [], payments: [], owed: null });
    // It arrived, and only the answer was lost.
    arrives = true;
    await button(page, 'Record $150 and book').click();
    await button(page, 'Check now').click();
    await expect(page.getByRole('dialog')).toContainText('Paid today$150, VenmoBalancePaid');
    expect(sent).toBe(2);
    expect(await savedFor(request, id)).toEqual({ lessons: [`${at} 150.00`], payments: [['150.00', 'venmo', 'confirmed', 'lesson_payment', null, sessions.owner.id]], owed: 0 });
    await page.close();
  });

for (const width of [375, 1366])
  test(`the time was just taken, ${width}px: neither is saved, and the method stays`, async ({ browser, request }) => {
    const [id, other] = [await newStudent(request, 'Late'), await newStudent(request, 'First')];
    const page = await open(browser, id, { width });
    let body: Record<string, unknown> = {};
    await page.route(/\/api\/v1\/lessons$/, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      if (!body.studentId) {
        body = route.request().postDataJSON();
        const { payment: _, ...rest } = body;
        expect((await request.post(`${API}/lessons`, { headers: headers(), data: { ...rest, studentId: other } })).status()).toBe(201);
      }
      await route.continue();
    });
    await pick(page, width === 375 ? 9 : 10);
    await choose(page, 'Check');
    await page.getByRole('textbox', { name: /Check number/ }).fill('1042');
    await button(page, 'Record $150 and book').click();
    await expect(page.getByTestId('booking-refusal')).toContainText('Nothing was booked and no payment was recorded.');
    await shot(page, `taken-${width}`);
    expect(await savedFor(request, id)).toEqual({ lessons: [], payments: [], owed: null });
    const at = await pick(page, 0, 1);
    await expect(radio(page, 'Check')).toBeChecked();
    await button(page, 'Record $150 and book').click();
    await expect(page.getByRole('heading', { name: 'Lesson booked' })).toBeVisible();
    expect(await savedFor(request, id)).toEqual({ lessons: [`${at} 150.00`], payments: [['150.00', 'check', 'confirmed', 'lesson_payment', '1042', sessions.owner.id]], owed: 0 });
    await page.close();
  });
