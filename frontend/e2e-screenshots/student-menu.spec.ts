import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';

/**
 * The "..." menu of a student (docs/ARCHITECTURE.md §126, TESTING.md §2.168), in
 * a real browser: every width, light and dark, 200% text, the four places, the
 * last row, a phone on its side, Back, the keyboard and Copy.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000, after student-menu-fill.sql:
 *   psql bdp_local_test -v tenant=<the school's id> -f e2e-screenshots/student-menu-fill.sql
 *   npx playwright test student-menu --trace off
 * Saves nothing. E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
let session: { token: string; tenantId: string };
let ids: Record<string, string>;

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const { email, password } = logins.find((l) => l.role === 'admin')!;
  session = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
  const headers = { Authorization: `Bearer ${session.token}`, 'X-Tenant-ID': session.tenantId };
  const rows = (await (await request.get(`${API}/students/overview?limit=100`, { headers })).json()).data as { id: string; fullName: string }[];
  ids = Object.fromEntries(rows.map((r) => [r.fullName, r.id]));
  expect(ids).toHaveProperty(['Mira Stone']);
});

const LONG = 'Maximiliana-Alexandra Featherstonehaugh';
interface Look { width: number; height?: number; scheme?: 'light' | 'dark'; view?: 'cards' | 'list' | 'side'; text?: number; calm?: boolean }
async function open(browser: Browser, url: string, { width, height, scheme = 'light', view = 'cards', text = 100, calm = false }: Look) {
  const phone = width < 1024;
  const page = await browser.newPage({
    viewport: { width, height: height ?? (phone ? 812 : 768) }, colorScheme: scheme, hasTouch: phone, isMobile: phone, deviceScaleFactor: 2,
    reducedMotion: calm ? 'reduce' : 'no-preference',
  });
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
  while (await more.first().isVisible()) {
    await more.first().click({ timeout: 2000 }).catch(() => {}); // the last page may just have come
    await page.waitForLoadState('networkidle');
  }
  return page;
}
const student = (name: string) => `/students/${ids[name]}`;
const dots = (page: Page, name: string) => page.locator('main').getByRole('button', { name: `More actions for ${name}` }).last();
const menu = (page: Page) => page.getByRole('dialog', { name: /^More actions/ });
const press = (page: Page, name: string) => menu(page).getByRole('button', { name, exact: true }).click();
async function openMenu(page: Page, name: string) {
  await dots(page, name).scrollIntoViewIfNeeded();
  await dots(page, name).click();
  await expect(menu(page)).toBeVisible();
  await page.waitForTimeout(350); // the opening movement
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

/** What is wrong with the menu's boxes: outside the window, cut off, sticking out, or too small to press. */
const badBoxes = (page: Page) =>
  menu(page).evaluate((el) => {
    const wide = window.innerWidth >= 1024;
    const out: string[] = [];
    const box = el.getBoundingClientRect();
    const edge = wide ? 11.5 : 7.5;
    if (box.left < edge || box.right > window.innerWidth - edge || box.top < edge || box.bottom > window.innerHeight - edge) out.push(`menu outside: ${JSON.stringify(box)}`);
    if (document.documentElement.scrollWidth > window.innerWidth) out.push('the page scrolls sideways');
    for (const e of [el, ...el.querySelectorAll<HTMLElement>('*')]) {
      const r = e.getBoundingClientRect();
      const name = `${e.tagName} ${e.getAttribute('aria-label') ?? e.textContent}`.slice(0, 80);
      if (!r.width || e.classList.contains('sr-only')) continue;
      if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`sticks out: ${name}`);
      if (!e.closest('svg') && e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline') out.push(`cut off: ${name}`);
      if (e.matches('button, a') && (r.height < (wide ? 39.5 : 43.5) || r.width < (wide ? 39.5 : 43.5))) out.push(`small: ${name} ${r.width}x${r.height}`);
    }
    return out;
  });

const PLACES = [['page', 'cards'], ['cards', 'cards'], ['list', 'list'], ['side', 'side']] as const;
for (const width of [320, 375, 768, 1024, 1366, 1920])
  for (const text of [100, 200])
    test(`${width}px, ${text}% text: in every place, everything fits and is big enough`, async ({ browser }) => {
      test.setTimeout(120_000);
      for (const [place, view] of PLACES) {
        if (place === 'side' && width < 1200) continue;
        for (const name of ['Fay Owing', LONG]) {
          const page = await open(browser, place === 'page' ? student(name) : '/students', { width, text, view, calm: true, scheme: name === LONG ? 'dark' : 'light' });
          if (place === 'side') await page.getByTestId('side-list').getByRole('button', { name: new RegExp(`^${name}`) }).first().click();
          await openMenu(page, name);
          expect(await badBoxes(page), `${place}, ${name}`).toEqual([]);
          for (const way of ['Call', 'Email']) {
            await press(page, way);
            await expect(menu(page).getByRole('link', { name: `${way} ${name}` })).toBeAttached();
            await expect(menu(page).getByText('Loading the guardians')).toHaveCount(0);
            expect(await badBoxes(page), `${place}, ${name}, ${way}`).toEqual([]);
          }
          await shot(page, `fit-${place}-${width}-${text}-${name === LONG ? 'long' : 'fee'}`);
          await page.close();
        }
      }
    });

test('a phone on its side: it scrolls inside, and the student stays on top', async ({ browser }) => {
  const page = await open(browser, student('Fay Owing'), { width: 812, height: 375 });
  await openMenu(page, 'Fay Owing');
  await press(page, 'Call');
  expect(await badBoxes(page)).toEqual([]);
  const close = menu(page).getByRole('button', { name: 'Close' });
  const before = await close.boundingBox();
  await menu(page).getByRole('button', { name: 'Drop student' }).scrollIntoViewIfNeeded();
  await expect(menu(page).getByRole('button', { name: 'Drop student' })).toBeInViewport();
  expect(await close.boundingBox()).toEqual(before);
  await shot(page, 'sideways');
  await page.close();
});

test('the last row of a long list: above its dots, and with them when the page scrolls', async ({ browser }) => {
  for (const width of [1024, 1366, 1920]) {
    const page = await open(browser, '/students', { width, view: 'list' });
    const last = page.locator('main').getByRole('button', { name: /^More actions for/ }).last();
    await last.scrollIntoViewIfNeeded();
    await last.click();
    await page.waitForTimeout(350);
    expect(await badBoxes(page)).toEqual([]);
    const gap = async () => { const [m, b] = [(await menu(page).boundingBox())!, (await last.boundingBox())!]; return Math.round(m.y + m.height <= b.y ? b.y - m.y - m.height : m.y - b.y - b.height); };
    expect(await gap()).toBe(8);
    await page.mouse.move(width / 2, 100);
    await page.mouse.wheel(0, -60);
    await page.waitForTimeout(300);
    if (await menu(page).isVisible()) expect(await gap()).toBe(8);
    await shot(page, `last-row-${width}`);
    await page.close();
  }
});

test('Back closes it, and the page stays', async ({ browser }) => {
  const page = await open(browser, '/students', { width: 375 });
  await page.getByRole('button', { name: 'Mira Stone', exact: true }).first().click();
  await expect(page).toHaveURL(new RegExp(ids['Mira Stone']));
  await page.waitForLoadState('networkidle');
  await openMenu(page, 'Mira Stone');
  await page.goBack();
  await expect(menu(page)).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(ids['Mira Stone']));
  await expect(dots(page, 'Mira Stone')).toBeFocused();
  // And chosen with a finger: the panel opens, and Back closes only that.
  await openMenu(page, 'Mira Stone');
  await press(page, 'Edit contact info');
  await expect(page.getByRole('dialog', { name: 'Edit contact and address' })).toBeVisible();
  await page.waitForTimeout(500);
  await page.goBack();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(ids['Mira Stone']));
  await page.close();
});

test('a double tap opens one panel and presses nothing in it', async ({ browser }) => {
  const page = await open(browser, student('Max Alldone'), { width: 375 });
  const wrote: string[] = [];
  page.on('request', (r) => { if (r.method() !== 'GET') wrote.push(r.url()); });
  await openMenu(page, 'Max Alldone');
  const at = (await menu(page).getByRole('button', { name: 'Finish program' }).boundingBox())!;
  for (let i = 0; i < 2; i++) await page.touchscreen.tap(at.x + at.width / 2, at.y + at.height / 2);
  await page.waitForTimeout(500);
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: "Finish Max Alldone's program?" })).toBeVisible();
  expect(wrote).toEqual([]);
  await page.close();
});

test('with the keyboard alone, on a laptop; the lit row has a ring', async ({ browser }) => {
  const page = await open(browser, student('Mira Stone'), { width: 1366 });
  await dots(page, 'Mira Stone').focus();
  await page.keyboard.press('Enter');
  await expect(menu(page).getByRole('button', { name: 'Call' })).toBeFocused();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  const edit = menu(page).getByRole('button', { name: 'Edit contact info' });
  await expect(edit).toBeFocused();
  await page.waitForTimeout(300);
  expect(await edit.evaluate((el) => getComputedStyle(el).boxShadow)).toMatch(/0px 0px 0px 2px/);
  await shot(page, 'keyboard');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Edit contact and address' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(dots(page, 'Mira Stone')).toBeFocused();
  await page.close();
});

test('Copy puts the number on the clipboard; refused, it says so', async ({ browser }) => {
  const page = await open(browser, student('Mira Stone'), { width: 1366 });
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await openMenu(page, 'Mira Stone');
  await press(page, 'Call');
  await menu(page).getByRole('button', { name: /^Copy/ }).first().click();
  await expect(menu(page).getByRole('status').first()).toHaveText(/^Copied/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('(555) 010-0101');
  await page.evaluate(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('no')); });
  await menu(page).getByRole('button', { name: /^Copy/ }).last().click();
  await expect(menu(page).getByRole('alert')).toHaveText(/^Not copied/);
  await page.close();
});

test('less motion: no movement', async ({ browser }) => {
  for (const calm of [true, false]) {
    const page = await open(browser, student('Mira Stone'), { width: 375, calm });
    await dots(page, 'Mira Stone').click();
    expect(await page.evaluate(() => document.querySelector('.menu-in')!.getAnimations().filter((a) => (a as CSSAnimation).animationName).length)).toBe(calm ? 0 : 1);
    await page.close();
  }
});

/** The states Rob approved, for the report. */
for (const scheme of ['light', 'dark'] as const)
  for (const width of [390, 1366])
    test(`pictures: ${width}px, ${scheme}`, async ({ browser }) => {
      test.skip(!SHOTS, 'Only with E2E_SHOTS.');
      const page = await open(browser, student('Mira Stone'), { width, height: width === 390 ? 844 : 800, scheme });
      await openMenu(page, 'Mira Stone');
      await shot(page, `state1-${width}-${scheme}`);
      await press(page, 'Call');
      await expect(menu(page).getByRole('link', { name: 'Call Dana Stone' })).toBeVisible();
      await page.mouse.move(5, 5);
      await page.waitForTimeout(300);
      await shot(page, `state2-${width}-${scheme}`);
      await page.close();
      const due = await open(browser, student('Fay Owing'), { width, height: width === 390 ? 844 : 800, scheme });
      await openMenu(due, 'Fay Owing');
      await shot(due, `state3-${width}-${scheme}`);
      await due.close();
    });
