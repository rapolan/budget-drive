import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type CDPSession, type Locator, type Page } from '@playwright/test';

/**
 * A swipe in the middle of the screen never goes back a page
 * (docs/ARCHITECTURE.md §114, TESTING.md §2.155), with real touches in Chromium
 * at 320px and 375px. This is about the app's own code: Chromium's own swipe is
 * switched off in the config, and a phone's can only be tried on a phone.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000. Writes nothing.
 *
 *   npx playwright test -c playwright.swipe-back.config.ts --trace off
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const PAGES = {
  '/students': 'Students', '/lessons': 'Lessons', '/payments': 'Payments', '/instructors': 'Instructors',
  '/vehicles': 'Vehicles', '/treasury': 'Treasury Dashboard', '/notification-history': 'Notification History',
};
const OWN_BACK = ['/payments', '/instructors', '/vehicles', '/notification-history'];
let session: { token: string; tenantId: string };

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const { email, password } = logins.find((l) => l.role === 'owner')!;
  const res = await request.post(`${API}/auth/login`, { data: { email, password } });
  expect(res.ok(), 'owner login').toBeTruthy();
  session = (await res.json()).data;
});

/** A finger from one point to another, in about `ms`. */
async function slide(cdp: CDPSession, from: [number, number], to: [number, number], ms = 120) {
  const steps = 8;
  const at = (i: number) => [{ x: from[0] + ((to[0] - from[0]) * i) / steps, y: from[1] + ((to[1] - from[1]) * i) / steps }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
  for (let i = 1; i <= steps; i += 1) {
    await new Promise((r) => setTimeout(r, ms / steps));
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i) });
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
const middle = async (what: Locator) => {
  const box = (await what.boundingBox())!;
  return box.y + Math.min(box.height / 2, 60);
};

for (const [width, height] of [[320, 640], [375, 812]] as const) {
  test.describe(`${width}px, touch`, () => {
    test.use({ viewport: { width, height }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

    let cdp: CDPSession;
    test.beforeEach(async ({ page, context }) => {
      await context.addInitScript(({ token, tenantId }) => {
        localStorage.setItem('auth_token', token);
        localStorage.setItem('tenant_id', tenantId);
      }, session);
      cdp = await context.newCDPSession(page);
      // A page to go back to, so that going back would show.
      await page.goto('/profile');
    });

    const open = async (page: Page, to: string) => {
      await page.goto(to);
      // Treasury answers 501 while BSV is off, and then has no title and no Back of its own.
      const there = page.getByRole('heading', { level: 1, name: PAGES[to as keyof typeof PAGES] });
      await expect(to === '/treasury' ? there.or(page.getByText('Error loading treasury data')) : there).toBeVisible();
      await page.waitForLoadState('networkidle');
    };
    /** Nothing went anywhere, also a moment later. */
    const stays = async (page: Page, to: string) => {
      await page.waitForTimeout(400);
      expect(new URL(page.url()).pathname).toBe(to);
    };
    const right = (y: number) => slide(cdp, [width * 0.3, y], [width * 0.9, y]);
    const left = (y: number) => slide(cdp, [width * 0.9, y], [width * 0.2, y]);
    /** Slides a row to its end, on past it, all the way back, and on past that. */
    const toTheEndAndBack = async (page: Page, row: Locator, to: string) => {
      expect(await row.evaluate((el) => getComputedStyle(el).overscrollBehaviorX)).toBe('contain');
      const room = await row.evaluate((el) => el.scrollWidth - el.clientWidth);
      expect(room, 'there is something to slide').toBeGreaterThan(20);
      const y = await middle(row);
      const now = () => row.evaluate((el) => el.scrollLeft);
      for (let i = 0; i < 12 && (await now()) < room - 1; i += 1) await left(y).then(() => page.waitForTimeout(250));
      expect(await now()).toBeGreaterThanOrEqual(room - 1);
      await left(y);
      await stays(page, to);
      for (let i = 0; i < 12 && (await now()) > 0; i += 1) await right(y).then(() => page.waitForTimeout(250));
      expect(await now()).toBe(0);
      await right(y);
      await right(y);
      await stays(page, to);
    };

    for (const to of Object.keys(PAGES)) {
      test(`${to}: a swipe in the middle goes nowhere, and there is a way on`, async ({ page }) => {
        await open(page, to);
        for (const y of [height * 0.3, height * 0.5, height * 0.7]) await right(y);
        await stays(page, to);
        await expect(page.getByRole('navigation', { name: 'Main' })).toBeInViewport();
        if (OWN_BACK.includes(to)) await expect(page.getByRole('button', { name: 'Back', exact: true })).toBeVisible();
        await page.goBack();
        await expect(page).toHaveURL(/\/profile$/);
      });
    }

    test('Students: the filter row to its end and back, and the page up and down', async ({ page }) => {
      await open(page, '/students');
      const row = page.getByRole('group', { name: 'Show' }).locator('..');
      await toTheEndAndBack(page, row, '/students');

      const main = page.locator('main');
      const top = () => main.evaluate((el) => el.scrollTop);
      const x = width / 2;
      // From the filter row itself too: only its sideways slide is its own.
      const y = await middle(row);
      await slide(cdp, [x, y], [x, y - 150]);
      await expect.poll(top).toBeGreaterThan(50);
      await slide(cdp, [x, height * 0.7], [x, height * 0.2]);
      await page.waitForTimeout(500);
      const down = await top();
      expect(down).toBeGreaterThan(200);
      for (let i = 0; i < 12 && (await top()) > 0; i += 1) await slide(cdp, [x, height * 0.3], [x, height * 0.75]).then(() => page.waitForTimeout(400));
      expect(await top()).toBe(0);
      await stays(page, '/students');
    });

    for (const to of ['/instructors', '/vehicles']) {
      test(`${to}: its wide table to its end and back`, async ({ page }) => {
        await open(page, to);
        const box = page.locator('div.overflow-x-auto', { has: page.getByRole('table') }).first();
        await box.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await toTheEndAndBack(page, box, to);
      });
    }

    test('a form over the page stays, with what was typed', async ({ page }) => {
      await open(page, '/vehicles');
      await page.getByRole('button', { name: 'Add Vehicle' }).click();
      await page.locator('[name="make"]').fill('Typed so far');
      await right(await middle(page.getByRole('heading', { name: 'Add New Vehicle' })));
      await right(height * 0.5);
      await stays(page, '/vehicles');
      await expect(page.locator('[name="make"]')).toHaveValue('Typed so far');
    });
  });
}
