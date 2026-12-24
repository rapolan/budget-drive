import { test, expect, type Browser, type Page } from '@playwright/test';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * The shared look, light and dark (docs/ARCHITECTURE.md §99, TESTING.md
 * §2.137): walks the main screens as owner, staff and instructor at 375px and
 * desktop in both themes, against `npm run local-env` (fake data only).
 * Each screen is checked for sideways scrolling and for buttons that are cut
 * off, then photographed. It opens forms but never submits one.
 *
 *   npx playwright test -c playwright.shared-look.config.ts --trace off
 *
 * LOOK_TAG names the output folder; the school color (and a finished setup
 * wizard) is put into the settings RESPONSE, so nothing is written to the database. Passwords come
 * from the launcher's own summary file, never from here.
 */
const TAG = process.env.LOOK_TAG || 'after';
const OUT = `e2e-screenshots/__screenshots__/shared-look/${TAG}`;
const SIZES = { 375: { width: 375, height: 812 }, desktop: { width: 1366, height: 900 } } as const;
type Size = keyof typeof SIZES;
type Mode = 'light' | 'dark';

function login(role: string) {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as {
    logins: { role: string; email: string; password: string }[];
  };
  const found = logins.find((l) => l.role === role);
  if (!found) throw new Error(`No local ${role} login`);
  return found;
}

async function open(browser: Browser, size: Size, mode: Mode, color?: string): Promise<Page> {
  const context = await browser.newContext({ viewport: SIZES[size], deviceScaleFactor: size === '375' ? 2 : 1 });
  await context.addInitScript((m) => localStorage.setItem('theme', m), mode);
  const page = await context.newPage();
  await page.route('**/tenant/settings', async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const body = await response.json();
    if (color) body.data.primaryColor = color;
    // The fake school never finished the setup wizard; show its Dashboard.
    body.data.onboardingCompletedAt ??= '2026-01-01T00:00:00.000Z';
    await route.fulfill({ response, json: body });
  });
  return page;
}

async function signIn(page: Page, role: string) {
  const { email, password } = login(role);
  await page.goto('/login');
  await page.locator('#email').fill(email);
  await page.locator('#password').fill(password);
  await page.getByRole('button', { name: 'Sign In', exact: true }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'));
}

/** Sideways scrolling and cut-off buttons on what is showing now. */
const layoutProblems = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = [];
    const modal = [...document.querySelectorAll<HTMLElement>('div.fixed.inset-0.z-50')].pop();
    const wide = [document.documentElement, ...document.querySelectorAll<HTMLElement>('main, div.fixed.inset-0.z-50 .overflow-y-auto')];
    for (const el of wide) if (el.scrollWidth > el.clientWidth + 1) out.push(`sideways scroll in ${el.tagName} (+${el.scrollWidth - el.clientWidth}px)`);
    for (const b of (modal ?? document).querySelectorAll<HTMLElement>('button')) {
      const r = b.getBoundingClientRect();
      if (r.width === 0) continue;
      const name = (b.innerText || b.getAttribute('aria-label') || b.title).trim().slice(0, 30);
      if (b.scrollWidth > b.clientWidth + 2 || b.scrollHeight > b.clientHeight + 2) out.push(`clipped text: "${name}"`);
      const inScroller = (() => {
        for (let p = b.parentElement; p; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowX) && p.scrollWidth > p.clientWidth + 1) return true;
        return false;
      })();
      if (!inScroller && r.left >= 0 && r.left < innerWidth && r.right > innerWidth + 1) out.push(`button off screen: "${name}"`);
    }
    return out;
  });

async function shoot(page: Page, name: string, problems: string[]) {
  await page.waitForLoadState('networkidle');
  // Loading placeholders: wait for the real page.
  await page.waitForFunction(() => !document.querySelector('.animate-pulse'), null, { timeout: 15_000 }).catch(() => undefined);
  await page.waitForTimeout(350);
  for (const p of await layoutProblems(page)) problems.push(`${name}: ${p}`);
  await page.screenshot({ path: `${OUT}/${name}.png` });
}

function finish(id: string, problems: string[]) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(`${OUT}/${id}.txt`, problems.join('\n'));
  // Older than this work and unchanged by it (TESTING.md §2.137).
  const known = /^student-record-.*-375: sideways scroll in DIV \(\+125px\)$/;
  if (TAG === 'after') expect(problems.filter((p) => !known.test(p))).toEqual([]);
}

async function booking(page: Page, id: string, problems: string[]) {
  await page.goto('/lessons');
  await page.getByRole('button', { name: 'Book New Lesson' }).click();
  await shoot(page, `booking-${id}`, problems);
}

for (const size of ['375', 'desktop'] as unknown as Size[]) {
  for (const mode of ['light', 'dark'] as const) {
    const suffix = `${mode}-${size}`;

    for (const role of ['owner', 'staff']) {
      test(`${role} ${suffix}`, async ({ browser }) => {
        const problems: string[] = [];
        const page = await open(browser, size, mode);
        const id = `${role}-${suffix}`;
        if (role === 'owner') {
          await page.goto('/login');
          await shoot(page, `sign-in-${id}`, problems);
        }
        await signIn(page, role);
        await shoot(page, `dashboard-${id}`, problems);
        await page.goto('/students');
        await shoot(page, `students-${id}`, problems);
        await page.getByText('Aiden Foster', { exact: true }).first().click();
        await shoot(page, `student-record-${id}`, problems);
        await page.goto('/lessons');
        await shoot(page, `lessons-${id}`, problems);
        await booking(page, id, problems);
        await page.goto('/payments');
        await shoot(page, `payments-${id}`, problems);
        await page.getByRole('button', { name: 'Record Payment' }).first().click();
        await shoot(page, `taking-payment-${id}`, problems);
        await page.goto('/certificates');
        await shoot(page, `certificates-${id}`, problems);
        if (role === 'owner') {
          await page.goto('/settings');
          await shoot(page, `settings-${id}`, problems);
          await page.getByRole('button', { name: /branding/i }).click();
          await shoot(page, `settings-branding-${id}`, problems);
        }
        finish(id, problems);
      });
    }

    test(`instructor ${suffix}`, async ({ browser }) => {
      const problems: string[] = [];
      const page = await open(browser, size, mode);
      await signIn(page, 'instructor');
      for (const where of ['today', 'students', 'certificates', 'profile']) {
        await page.goto(`/my/${where}`);
        await shoot(page, `my-${where}-instructor-${suffix}`, problems);
      }
      finish(`instructor-${suffix}`, problems);
    });

    for (const [name, color] of [['midnight', '#1E40AF'], ['yellow', '#FACC15']]) {
      test(`${name} school ${suffix}`, async ({ browser }) => {
        const problems: string[] = [];
        const page = await open(browser, size, mode, color);
        await signIn(page, 'owner');
        await shoot(page, `dashboard-${name}-${suffix}`, problems);
        await booking(page, `${name}-${suffix}`, problems);
        finish(`${name}-${suffix}`, problems);
      });
    }
  }
}
