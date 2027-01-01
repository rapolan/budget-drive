import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Browser, type Page } from '@playwright/test';
import { problems } from './lookProblems';

/**
 * The windows of docs/ARCHITECTURE.md §133 (TESTING.md §2.175) in a real browser:
 * every one of them with its longest content (windowStage.tsx), at six sizes, with
 * and without the TEST bar and the phone's keyboard; and on the real pages Back,
 * the scroll place, a reload, a double tap and the movement.
 *
 * Runs against `npm run local-env` only, started with RATE_LIMIT_MAX_REQUESTS=100000:
 *   npx playwright test glass-windows --trace off
 * Saves nothing: whatever would is stopped on the way. E2E_SHOTS=<folder> also saves pictures.
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const SHOTS = process.env.E2E_SHOTS;
let session: { token: string; tenantId: string };

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const { email, password } = logins.find((l) => l.role === 'owner')!;
  session = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
});

interface Look { width: number; height: number; bar?: boolean; scheme?: 'light' | 'dark'; calm?: boolean; text?: number }
async function open(browser: Browser, url: string, { width, height, bar = false, scheme = 'light', calm = false, text = 100 }: Look) {
  const phone = width < 1024;
  const page = await browser.newPage({ viewport: { width, height }, colorScheme: scheme, hasTouch: phone, isMobile: phone, reducedMotion: calm ? 'reduce' : 'no-preference' });
  await page.addInitScript(([token, tenantId, text]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
    localStorage.setItem('students_view', 'cards');
    document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.fontSize = `${text}%`; });
  }, [session.token, session.tenantId, String(text)]);
  if (bar) {
    await page.route(/\/src\/config\/appEnv\.ts/, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace(/(function isStagingBuild\(\)[^{]*\{)/, '$1 return true;') });
    });
    // With the strip of the clock and the line at the bottom, as from an iPhone's home screen.
    if (phone) await (await page.context().newCDPSession(page)).send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });
  }
  await page.route(/\/api\/v1\//, (route) => (['GET', 'OPTIONS'].includes(route.request().method()) ? route.continue() : route.abort()));
  await page.goto(url);
  await page.waitForLoadState('networkidle');
  return page;
}

type Stage = { show: (name: string | null) => void; WINDOWS: object; PRESS: Record<string, string[]>; ANSWERS: Record<string, unknown> };
async function stage(page: Page) {
  const { names, answers } = await page.evaluate(async () => {
    const file = '/e2e-screenshots/windowStage.tsx';
    const stage = (await import(/* @vite-ignore */ file)) as Stage;
    Object.assign(window, { stage });
    return { names: Object.keys(stage.WINDOWS), answers: stage.ANSWERS };
  });
  await page.route(/\/api\/v1\/(.*-long|payments\/credits-to-refund|certificate-stock)/, (route) => {
    const data = answers[new URL(route.request().url()).pathname.replace('/api/v1', '')] ?? null;
    return route.fulfill({ json: { success: true, data }, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
  });
  return names;
}
async function show(page: Page, name: string) {
  await page.evaluate((name) => (window as unknown as { stage: Stage }).stage.show(name), name);
  const press = await page.evaluate((name) => (window as unknown as { stage: Stage }).stage.PRESS[name] ?? [], name);
  for (const what of press) await page.locator('#stage').getByLabel(what).or(page.locator('#stage').getByRole('button', { name: what })).first().dispatchEvent('click'); // it lies under the page
  await expect(page.locator('.window-glass')).toBeVisible();
  await expect(page.getByText(/^(Loading|Checking)/)).toHaveCount(0);
  await expect(page.locator('.window-glass .animate-spin')).toHaveCount(0);
  if (name === 'drop') await expect(page.getByText('Lessons to cancel')).toBeAttached();
  if (name === 'refund-credit') await expect(page.locator('.window-glass fieldset')).toHaveCount(2);
}
const shot = async (page: Page, name: string) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }); };

/** What is wrong with the window that is open; `keyboard`: how much of the screen that has. */
const bad = (page: Page, keyboard = 0) =>
  page.evaluate((keyboard) => {
    const out: string[] = [];
    const style = getComputedStyle(document.documentElement);
    const px = (value: string) => { const at = document.createElement('div'); at.style.cssText = `position:fixed;width:0;height:${value}`; document.body.append(at); const { height } = at.getBoundingClientRect(); at.remove(); return height; };
    const phone = window.innerWidth < 1024;
    const top = parseFloat(style.getPropertyValue('--env-banner-h') || '0') + px('var(--page-safe-top, 0px)');
    const bottom = window.innerHeight - Math.max(px('env(safe-area-inset-bottom, 0px)'), keyboard);
    const glass = document.querySelector<HTMLElement>('.window-glass')!;
    const box = glass.getBoundingClientRect();
    if (box.top < top + 9.5 || box.bottom > bottom - 9.5 || box.left < 9.5 || box.right > window.innerWidth - 9.5) out.push(`outside ${top}..${bottom}: ${JSON.stringify(box)}`);
    if (phone && window.innerWidth < 468 && Math.abs(box.left - 10) + Math.abs(window.innerWidth - box.right - 10) > 1) out.push(`sides ${box.left} ${box.right}`);
    if (phone && !keyboard && bottom - box.bottom > 10.5) out.push(`not at the bottom: ${box.bottom} of ${bottom}`);
    if (!phone && Math.abs(box.top - top - (bottom - box.bottom)) > 1.5) out.push(`not in the middle: ${box.top} ${bottom - box.bottom}`);
    if (getComputedStyle(glass).borderRadius !== '28px') out.push(`corners ${getComputedStyle(glass).borderRadius}`);
    const seen = (el: Element) => { const r = el.getBoundingClientRect(); const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.top >= box.top && r.bottom <= box.bottom + 0.5 && Boolean(at && (el.contains(at) || at.contains(el))); };
    // A window with pages in it keeps the first one, out of sight, behind the one that is open.
    const shown = <T extends Element>(what: string) => [...glass.querySelectorAll<T>(what)].filter((el) => el.getClientRects().length > 0);
    const must = [shown('h2')[0], shown('button[aria-label^="Close"]')[0], ...shown('[data-buttons] button')];
    for (const el of must) if (!seen(el)) out.push(`not in sight: ${el.textContent || el.getAttribute('aria-label')}`);
    const [scrolls] = shown<HTMLElement>('[data-scrolls]');
    if (scrolls && scrolls.clientHeight < 40) out.push(`no room to read: ${scrolls.clientHeight}`);
    for (const el of glass.querySelectorAll<HTMLElement>('*')) {
      const r = el.getBoundingClientRect();
      const name = `${el.tagName} ${el.getAttribute('aria-label') ?? el.textContent}`.slice(0, 60);
      if (!r.width || el.closest('.sr-only, svg')) continue;
      if (r.left < box.left - 1 || r.right > box.right + 1) out.push(`sticks out: ${name}`);
      if (!el.matches('input, select, textarea, option') && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline') out.push(`cut off: ${name}`);
      if (el.matches('button') && (r.height < 43.5 || r.width < 43.5)) out.push(`small: ${name} ${r.width}x${r.height}`);
      if (el.matches('a[href], select, textarea, input:not([type=checkbox]):not([type=radio]):not([type=hidden])') && r.height < 43.5) out.push(`small: ${name} ${r.height}`);
      // A certificate is the page that is printed, and the full record keeps its own sizes.
      if (parseFloat(getComputedStyle(el).fontSize) < 13.9 && !el.closest('.font-document, [role=dialog][aria-label^="Full record"]') && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) out.push(`small text: ${name} ${getComputedStyle(el).fontSize}`);
      if (phone && el.matches('input:not([type=checkbox]):not([type=radio]), select, textarea') && parseFloat(getComputedStyle(el).fontSize) < 16) out.push(`an iPhone zooms in: ${name}`);
      // What is read stands on a card: only the title and the line below it on the glass itself.
      if ([...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && el.closest('[data-scrolls]') && !el.closest('.window-card, .font-document, [role=alert]')) out.push(`on the glass: ${name}`);
    }
    return out;
  }, keyboard);

const SIZES = [[375, 667], [390, 664], [420, 912], [1280, 593], [1366, 641], [1920, 945]] as const;
for (const [width, height] of SIZES)
  for (const bar of [false, true])
    test(`${width}x${height}${bar ? ' with the TEST bar' : ''}: every window is inside the screen, with its buttons in sight`, async ({ browser }) => {
      const phone = width < 1024;
      const page = await open(browser, '/lessons', { width, height, bar, scheme: bar ? 'dark' : 'light', calm: true });
      if (bar) await expect(page.getByText('TEST', { exact: false }).first()).toBeVisible();
      for (const name of await stage(page)) {
        await show(page, name);
        expect.soft(await bad(page), name).toEqual([]);
        // Its last words can be reached too, and nothing in it moves meanwhile.
        const last = page.locator('.window-glass [data-scrolls] > *').filter({ visible: true }).last();
        await last.evaluate((el) => el.scrollIntoView({ block: 'end' }));
        expect.soft(await bad(page), `${name}, at its end`).toEqual([]);
        expect.soft((await problems(page, '.window-glass')).filter((p) => !p.startsWith('small target: ')), name).toEqual([]);
        await shot(page, `${name}-${width}x${height}${bar ? '-bar' : ''}`);
        if (!phone) continue;
        for (const field of await page.locator('.window-glass').locator('textarea, input:not([type=checkbox]):not([type=radio]):not([type=hidden])').filter({ visible: true }).all()) {
          await field.focus();
          await keyboard(page, 300);
          expect.soft(await bad(page, 300), `${name}, with the keyboard`).toEqual([]);
          // Half of it, or four lines of a long note.
          const high = (await field.boundingBox())!.height;
          await expect.soft(field, name).toBeInViewport({ ratio: Math.min(0.5, 96 / high) });
          await shot(page, `${name}-${width}x${height}${bar ? '-bar' : ''}-keyboard`);
          await keyboard(page, 0);
        }
      }
      await page.close();
    });

/** The phone's keyboard: the visible part of the page gets that much lower. */
async function keyboard(page: Page, high: number) {
  await page.evaluate((high) => {
    Object.defineProperty(window.visualViewport!, 'height', { get: () => window.innerHeight - high, configurable: true });
    window.visualViewport!.dispatchEvent(new Event('resize'));
  }, high);
  await page.waitForTimeout(50);
}

test('a phone on its side, and text twice as large: the buttons and the X stay in sight', async ({ browser }) => {
  for (const look of [{ width: 812, height: 375 }, { width: 390, height: 844, text: 200 }]) {
    const page = await open(browser, '/lessons', { ...look, calm: true });
    for (const name of await stage(page)) {
      await show(page, name);
      for (const el of [page.locator('.window-glass button[aria-label^="Close"]').filter({ visible: true }), ...(await page.locator('.window-glass [data-buttons] button').filter({ visible: true }).all())]) await expect(el, `${name} ${look.width}`).toBeInViewport({ ratio: 0.99 });
      await shot(page, `${name}-${look.width}x${look.height}`);
    }
    await page.close();
  }
});

// ---- On the real pages ---------------------------------------------------------

const dialog = (page: Page, name: string | RegExp) => page.getByRole('dialog', { name });
const scrolled = (page: Page) => page.locator('main').evaluate((el) => el.scrollTop);

test("a student far down the list: Back closes the window, and the question over it, one at a time; the list stays where it was", async ({ browser }) => {
  for (const [width, height] of [[390, 664], [1366, 641]] as const) {
    const page = await open(browser, '/students', { width, height });
    const dots = page.locator('main').getByRole('button', { name: /^More actions for/ }).nth(25);
    await dots.scrollIntoViewIfNeeded();
    const place = await scrolled(page);
    expect(place).toBeGreaterThan(300);
    const start = page.url();
    const openDrop = async () => {
      await dots.click();
      await dialog(page, /^More actions/).getByRole('button', { name: 'Drop student' }).click();
      await expect(dialog(page, /^Drop /)).toBeVisible();
      await page.getByLabel('Why is this student leaving? (required)').waitFor();
    };
    await openDrop();
    await page.goBack();
    await expect(dialog(page, /./)).toHaveCount(0);
    expect([page.url(), await scrolled(page)]).toEqual([start, place]);
    await expect(dots).toBeFocused();

    await openDrop();
    await page.getByLabel('Why is this student leaving? (required)').selectOption('moved_away');
    // Beside it: nothing happens.
    await page.mouse.click(5, 60);
    await expect(dialog(page, /^Drop /)).toBeVisible();
    await page.goBack();
    await expect(dialog(page, 'Leave without saving?')).toBeVisible();
    // Someone who has read it. In the same instant it would be the first Back pressed twice, and nothing closes.
    await page.waitForTimeout(250);
    await page.goBack();
    await expect(dialog(page, 'Leave without saving?')).toHaveCount(0);
    await expect(page.getByLabel('Why is this student leaving? (required)')).toHaveValue('moved_away');
    await page.keyboard.press('Escape');
    await dialog(page, 'Leave without saving?').getByRole('button', { name: 'Leave' }).click();
    await expect(dialog(page, /./)).toHaveCount(0);
    expect([page.url(), await scrolled(page)]).toEqual([start, place]);
    await page.close();
  }
});

test('after a reload no extra Back is needed', async ({ browser }) => {
  const page = await open(browser, '/', { width: 390, height: 664 });
  await page.goto('/lessons');
  await page.goto('/students');
  await page.locator('main').getByRole('button', { name: /^More actions for/ }).first().click();
  await dialog(page, /^More actions/).getByRole('button', { name: 'Drop student' }).click();
  await expect(dialog(page, /^Drop /)).toBeVisible();
  await page.reload();
  await page.waitForLoadState('networkidle');
  await expect(dialog(page, /./)).toHaveCount(0);
  await page.goBack();
  await expect.poll(() => new URL(page.url()).pathname).toBe('/lessons');
  await page.close();
});

test('it opens in about a quarter of a second and closes faster; a press meanwhile works, and a double tap counts once', async ({ browser }) => {
  const page = await open(browser, '/students', { width: 390, height: 664 });
  const names = await stage(page);
  expect(names).toContain('delete');
  await page.evaluate(() => (window as unknown as { stage: Stage }).stage.show('delete'));
  const movement = () => page.locator('.window-glass').evaluate((el) => el.getAnimations().map((a) => Number(a.effect!.getTiming().duration)));
  expect(await movement()).toEqual([240]);
  let deletes = 0;
  await page.route(/\/api\/v1\/students\/s-long$/, (route) => {
    if (route.request().method() === 'DELETE') deletes += 1;
    return route.request().method() === 'OPTIONS' ? route.continue() : new Promise((wait) => setTimeout(wait, 300)).then(() => route.abort());
  });
  // While it still moves.
  const box = (await page.getByRole('button', { name: 'Delete permanently' }).boundingBox())!;
  await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2);
  await expect.poll(() => deletes).toBe(1);
  await expect(page.locator('.window-glass').getByRole('alert')).toBeVisible();
  expect(deletes).toBe(1);

  // Closed is gone at once; what fades can't be pressed or read out.
  await page.evaluate(() => (window as unknown as { stage: Stage }).stage.show(null));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.window-glass')).toHaveCount(0, { timeout: 400 });
  await page.close();

  const calm = await open(browser, '/students', { width: 390, height: 664, calm: true });
  await stage(calm);
  await calm.evaluate(() => (window as unknown as { stage: Stage }).stage.show('delete'));
  expect(await calm.locator('.window-glass, .window-veil').evaluateAll((all) => all.flatMap((el) => el.getAnimations()).length)).toBe(0);
  await calm.evaluate(() => (window as unknown as { stage: Stage }).stage.show(null));
  expect(await calm.locator('.window-glass').count()).toBe(0);
  await calm.close();
});
