import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { problems as lookProblems } from './lookProblems';

/**
 * Students, Side by side (docs/ARCHITECTURE.md §115, TESTING.md §2.156) in a
 * real browser: what fits, what scrolls, and how much is asked for.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000. One test saves a note and puts it back.
 *
 *   npx playwright test -c playwright.side-by-side.config.ts --trace off
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const OUT = 'e2e-screenshots/__screenshots__/side-by-side';
const sessions: Record<string, { token: string; tenantId: string; user: { id: string } }> = {};

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  for (const role of ['owner', 'staff']) {
    const { email, password } = logins.find((l) => l.role === role)!;
    const res = await request.post(`${API}/auth/login`, { data: { email, password } });
    expect(res.ok(), `${role} login`).toBeTruthy();
    sessions[role] = (await res.json()).data;
  }
});

const rows = (page: Page) => page.locator('button[data-row]');
/** The next lesson's button is as big as its answer (an ::after), and not as its words. */
const problems = async (page: Page) => (await lookProblems(page)).filter((p) => !/^small target: \w{3}, \w{3} \d+, [\d:]+ [AP]M /.test(p));
const right = (page: Page) => page.getByTestId('side-student');
const name = (page: Page) => right(page).locator('h2').first();
async function open(page: Page, { role = 'owner', view = 'side', color = null as string | null, mode = 'device' } = {}) {
  const { token, tenantId, user } = sessions[role];
  await page.addInitScript(
    ([token, tenantId, id, view, look]) => {
      localStorage.setItem('auth_token', token);
      localStorage.setItem('tenant_id', tenantId);
      if (!localStorage.getItem('students_view')) localStorage.setItem('students_view', view);
      localStorage.setItem(`my_look:${id}`, look);
    },
    [token, tenantId, user.id, view, JSON.stringify({ mode, color })]
  );
  await page.goto('/students');
  await expect(page.getByRole('heading', { level: 1, name: 'Students' })).toBeVisible();
}
const ready = async (page: Page) => {
  await expect(right(page).getByTestId('who')).toBeVisible();
  await expect(page.locator('main .animate-pulse')).toHaveCount(0);
};
const pick = async (page: Page, who: string) => {
  await rows(page).filter({ hasText: who }).first().click();
  await expect(name(page)).toHaveText(who);
  await ready(page);
};
/** Requests to the server from now on. */
const counting = (page: Page) => {
  const seen: string[] = [];
  page.on('request', (r) => r.url().includes('/api/v1/') && r.method() !== 'OPTIONS' && seen.push(`${r.method()} ${r.url().split('/api/v1')[1]}`));
  return seen;
};

for (const [width, height] of [[1200, 800], [1366, 768], [1920, 1080]] as const)
  for (const scheme of ['light', 'dark'] as const)
    for (const role of ['owner', 'staff'])
      test(`${width}px, ${scheme}, ${role}: everything fits, reads and can be pressed`, async ({ browser }) => {
        const page = await browser.newPage({ viewport: { width, height }, colorScheme: scheme, deviceScaleFactor: 2 });
        await open(page, { role });
        await ready(page);
        await pick(page, 'Priya Anand');
        if (role === 'owner') await page.screenshot({ path: `${OUT}/${width}-${scheme}.png` });
        for (const who of ['Priya Anand', 'Nora Quinn', 'Diego Fuentes']) {
          await pick(page, who);
          expect(await problems(page), who).toEqual([]);
          const box = await page.evaluate(() => {
            const main = document.querySelector('main')!;
            const wide = [...document.querySelectorAll<HTMLElement>('[data-testid=side-student], [data-testid=side-scroll]')].filter((el) => el.scrollWidth > el.clientWidth);
            return { page: main.scrollHeight - main.clientHeight, sideways: wide.map((el) => el.dataset.testid) };
          });
          expect(box, who).toEqual({ page: 0, sideways: [] });
        }
        // Every part of it, down to the last one.
        await right(page).evaluate((el) => el.scrollTo(0, el.scrollHeight));
        await expect(right(page).getByRole('region', { name: 'History' })).toBeInViewport();
        await page.close();
      });

test('every accent color can be read, light and dark', async ({ browser }) => {
  for (const mode of ['light', 'dark'])
    for (const color of ['#DC2626', '#FACC15', '#16A34A', '#7C3AED', '#111827']) {
      const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
      await open(page, { color, mode });
      await ready(page);
      expect(await problems(page), `${color} ${mode}`).toEqual([]);
      await page.close();
    }
});

test('the two scroll apart; another student starts at the top; the row stays in sight with the keys', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 600 });
  await open(page);
  await ready(page);
  await pick(page, 'Priya Anand');
  const list = page.getByTestId('side-scroll');
  const at = (el: typeof list) => el.evaluate((e) => e.scrollTop);
  await right(page).hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(() => at(right(page))).toBeGreaterThan(100);
  expect(await at(list)).toBe(0);
  await list.hover();
  await page.mouse.wheel(0, 200);
  await expect.poll(() => at(list)).toBeGreaterThan(100);
  const kept = await at(list);
  await rows(page).nth(6).click();
  await ready(page);
  expect(await at(right(page))).toBe(0);
  expect(await at(list)).toBe(kept);
  await page.keyboard.press('End');
  await expect(rows(page).last()).toBeFocused();
  await expect(rows(page).last()).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Home');
  await expect(rows(page).first()).toBeInViewport({ ratio: 1 });
  expect(await at(list)).toBeLessThan(5);
  expect(await page.evaluate(() => document.querySelector('main')!.scrollTop + document.documentElement.scrollTop)).toBe(0);
});

test('how much is asked for: one student, and ten fast Down presses', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page);
  await ready(page);
  await page.waitForLoadState('networkidle');
  const seen = counting(page);
  await pick(page, 'Priya Anand');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(500);
  const one = [...seen];
  await rows(page).first().click();
  await ready(page);
  await page.waitForTimeout(500);
  seen.length = 0;
  for (let i = 0; i < 10; i++) await page.keyboard.press('ArrowDown', { delay: 40 });
  await expect(rows(page).nth(10)).toBeFocused();
  await ready(page);
  await page.waitForTimeout(500);
  console.log(`one student: ${one.length} requests\n  ${one.join('\n  ')}\nten Down: ${seen.length} requests`);
  expect(one.length).toBeLessThanOrEqual(9);
  expect(seen.length).toBeLessThanOrEqual(9);
  expect(seen.filter((c) => c.endsWith('/overview'))).toHaveLength(1);
});

test('there and back: the full page, Payments, and a window that gets narrower', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 600 });
  await open(page);
  await ready(page);
  const list = page.getByTestId('side-scroll');
  await rows(page).nth(12).click();
  await ready(page);
  const [who, top] = [await name(page).innerText(), await list.evaluate((e) => e.scrollTop)];
  expect(top).toBeGreaterThan(100);
  const same = async () => {
    await expect(name(page)).toHaveText(who);
    await expect(page.locator('button[data-row][aria-current=true]')).toContainText(who);
    await expect.poll(() => list.evaluate((e) => e.scrollTop)).toBe(top);
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe('/students');
  };
  await right(page).getByRole('button', { name: 'Open the full page' }).click();
  await expect(page.getByRole('heading', { level: 1, name: who })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  await same();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Payments' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Payments & Balances' })).toBeVisible();
  await page.goBack();
  await same();
  await page.setViewportSize({ width: 1199, height: 600 });
  await expect(list).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cards', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Side by side' })).toHaveCount(0);
  await page.setViewportSize({ width: 1366, height: 600 });
  await expect(name(page)).toHaveText(who);
});

test('a note saved beside the list is there at once', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 768 });
  await open(page, { role: 'staff' });
  await ready(page);
  await pick(page, 'Layla Cook');
  const write = async (words: string) => {
    await right(page).getByRole('button', { name: 'Edit notes' }).click();
    const panel = page.getByRole('dialog', { name: /notes/i });
    await panel.getByRole('textbox').fill(words);
    await panel.getByRole('button', { name: 'Save' }).click();
    await expect(panel).toHaveCount(0);
  };
  const before = await right(page).getByRole('region', { name: 'Notes' }).locator('p').last().innerText();
  await write('Prefers mornings.');
  await expect(right(page).getByRole('region', { name: 'Notes' })).toContainText('Prefers mornings.');
  await write(before === 'None' ? '' : before);
  await expect(name(page)).toHaveText('Layla Cook');
});
