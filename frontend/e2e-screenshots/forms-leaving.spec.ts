import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Locator, type Page } from '@playwright/test';
import { pressTime } from './whoTeaches';

/**
 * The forms ask before typed work is lost (docs/ARCHITECTURE.md §116,
 * TESTING.md §2.157), with a real browser's Back, history and reload.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000. Books one lesson for each size and role.
 *
 *   npx playwright test forms-leaving --trace off
 */
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const sessions: Record<string, { token: string; tenantId: string }> = {};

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

const button = (page: Page | Locator, name: string | RegExp) => page.getByRole('button', { name }).filter({ visible: true }).first();
const question = (page: Page) => page.getByRole('dialog', { name: 'Leave without saving?' });
const calm = async (page: Page) => {
  await page.waitForLoadState('networkidle');
  await expect(page.locator('main .animate-pulse')).toHaveCount(0);
};
/** Home, without the setup of a new school over it. */
const openAt = async (page: Page, at: string) => {
  await page.goto(at);
  await calm(page);
  const later = button(page, 'Finish later');
  if (at === '/' && (await later.isVisible())) await later.click();
};
const more = async (page: Page, item: string) => {
  await button(page.locator('main'), /^(More|Actions)/).click();
  await page.getByRole('dialog', { name: /^More actions/ }).getByRole('button', { name: item }).click();
};
const onStudent = async (page: Page) => {
  await page.locator('main [data-student]').first().click();
  await page.waitForURL(/\/students\/./);
  await calm(page);
};

interface Case {
  form: string;
  at: string;
  dialog: RegExp;
  open: (page: Page, wide: boolean) => Promise<void>;
  field: (dialog: Locator) => Locator;
  only?: 'wide' | 'phone';
  /** Staff can't do it, and has no button for it. */
  owner?: boolean;
  /** For a student: what is typed is in "Lesson details", which is a place of its own for Back. */
  booking?: boolean;
}
/** Where another pickup place is typed, inside "Lesson details". */
const pickup = (d: Locator) => d.getByRole('textbox', { name: 'Address of the other place' });
const search = (d: Locator) => d.getByRole('searchbox', { name: 'Find a student' });
const payNote = (d: Locator) => d.locator('[name="notes"]');
const CASES: Case[] = [
  { form: 'Book, in the bar', at: '/payments', dialog: /^Book a lesson$/, only: 'phone', open: (p) => button(p, 'Book').click(), field: search },
  { form: 'Book, Home', at: '/', dialog: /^Book a lesson$/, open: (p, wide) => button(p, wide ? 'Book a lesson' : 'Book').click(), field: search },
  { form: 'Book, Lessons', at: '/lessons', dialog: /^Book a lesson$/, open: (p) => button(p, /^Book( a lesson)?$/).click(), field: search },
  { form: 'Book, Students', at: '/students', dialog: /^Book a lesson for/, open: (p) => more(p, 'Book a lesson'), booking: true, field: pickup },
  { form: 'Book, the student’s page', at: '/students', dialog: /^Book a lesson for/, open: async (p) => { await onStudent(p); await button(p, /^Book/).click(); }, booking: true, field: pickup },
  { form: 'Add a vehicle', at: '/vehicles', dialog: /^Add a vehicle$/, open: (p) => button(p, 'Add Vehicle').click(), field: (d) => d.locator('[name="make"]') },
  { form: 'Edit a vehicle', at: '/vehicles', dialog: /^Edit vehicle$/, open: (p) => button(p, 'Edit').click(), field: (d) => d.locator('[name="make"]') },
  { form: 'Add an instructor', at: '/instructors', dialog: /^Add an instructor$/, owner: true, open: (p) => button(p, 'Add Instructor').click(), field: (d) => d.getByPlaceholder('First') },
  { form: 'Edit an instructor', at: '/instructors', dialog: /^Edit instructor$/, owner: true, open: (p) => p.getByRole('button', { name: /^Edit/ }).filter({ visible: true }).first().click(), field: (d) => d.getByPlaceholder('First') },
  { form: 'Book, Side by side', at: '/students', dialog: /^Book a lesson for/, only: 'wide', open: async (p) => {
    await button(p, 'Side by side').click();
    await expect(p.getByTestId('side-student').getByTestId('who')).toBeVisible();
    await p.getByTestId('side-student').getByRole('button', { name: 'Book a lesson' }).click();
  }, booking: true, field: pickup },
  { form: 'Edit a guardian', at: '/students', dialog: /^Edit guardian$/, open: async (p) => { if (await button(p, 'Guardians').isVisible()) await button(p, 'Guardians').click(); await p.locator('main tbody tr').first().click(); }, field: (d) => d.getByPlaceholder('First') },
  { form: 'Add a student', at: '/students', dialog: /^Add a student$/, open: (p) => button(p, /^Add a student$|^Add student$/).click(), field: (d) => d.getByPlaceholder('First').first() },
  { form: 'The full record', at: '/students', dialog: /^Full record of/, open: (p) => more(p, 'Full record'), field: (d) => d.locator('[name="student_notes_input"]') },
  { form: 'Take a payment, Home', at: '/', dialog: /^Take a payment/, only: 'wide', open: (p) => button(p, 'Take a payment').click(), field: payNote },
  { form: 'Take a payment, Payments', at: '/payments', dialog: /^Take a payment/, open: (p) => button(p, 'Record Payment').click(), field: payNote },
  { form: 'Add a guardian', at: '/students', dialog: /^Add a guardian$/, open: async (p) => { if (await button(p, 'Guardians').isVisible()) await button(p, 'Guardians').click(); await button(p, 'Add a guardian').click(); }, field: (d) => d.getByPlaceholder('First') },
];

for (const [width, height] of [[375, 812], [1366, 768]] as const)
  for (const role of ['owner', 'staff'] as const)
    test.describe(`${width}px, ${role}`, () => {
      const wide = width > 1000;
      test.use({ viewport: { width, height }, hasTouch: !wide, isMobile: !wide, deviceScaleFactor: 1 });
      let broken: string[];
      test.beforeEach(async ({ page }) => {
        broken = [];
        page.on('pageerror', (e) => broken.push(String(e)));
        const { token, tenantId } = sessions[role];
        await page.addInitScript(([token, tenantId]) => {
          localStorage.setItem('auth_token', token);
          localStorage.setItem('tenant_id', tenantId);
        }, [token, tenantId]);
        await page.goto('/profile');
      });
      test.afterEach(async ({ page }) => {
        expect(broken).toEqual([]);
        await expect(page.getByText('Something went wrong')).toHaveCount(0);
      });

      for (const { form, at, dialog: name, open, field } of CASES.filter((c) => !c.booking && (!c.only || (c.only === 'wide') === wide) && (!c.owner || role === 'owner')))
        test(form, async ({ page }) => {
          await openAt(page, at);
          await open(page, wide);
          const dialog = page.getByRole('dialog', { name });
          const input = field(dialog);
          await expect(input).toBeVisible();
          await calm(page);
          const here = page.url();

          // The dialog covers the menu: nothing of it can be pressed.
          expect(await page.evaluate(() => {
            const links = [...document.querySelectorAll<HTMLElement>('nav a, nav button')].filter((a) => !a.closest('[role="dialog"], [data-modal]') && a.getClientRects().length > 0);
            return links.filter((a) => {
              const b = a.getBoundingClientRect();
              const on = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2);
              return on !== null && a.contains(on);
            }).map((a) => a.textContent);
          })).toEqual([]);

          // Nothing typed: Back closes it, and the page stays.
          await page.goBack();
          await expect(dialog).toHaveCount(0);
          expect(page.url()).toBe(here);

          const again = async () => {
            // Within 400ms the same spot would be a double tap, which a window of §133 doesn't count.
            await page.waitForTimeout(400);
            if (/^Book, the student/.test(form)) await button(page, /^Book/).click();
            else if (form === 'Add a guardian') await button(page, 'Add a guardian').click();
            else await open(page, wide);
            await expect(input).toBeVisible();
            await calm(page);
          };
          await again();
          // An empty frame comes before what is on file.
          if (form.startsWith('Edit')) await expect(input).not.toHaveValue('');
          const was = await input.inputValue();
          await input.fill('Typed by hand');
          await page.goBack();
          await expect(question(page)).toBeVisible();
          await button(question(page), 'Keep editing').click();
          await expect(input).toHaveValue('Typed by hand');
          await expect(input).toBeFocused();
          expect(page.url()).toBe(here);
          await page.keyboard.press('Escape');
          await expect(question(page)).toBeVisible();
          await page.keyboard.press('Escape');
          await expect(question(page)).toHaveCount(0);
          // The question's own place in the history goes too (§133).
          await page.waitForTimeout(150);

          // Taken out again is no change.
          await input.fill(was);
          await page.goBack();
          await expect(question(page)).toHaveCount(0);
          await expect(dialog).toHaveCount(0);

          await again();
          await input.fill('Typed by hand');
          await page.goBack();
          await button(question(page), 'Leave').click();
          await expect(dialog).toHaveCount(0);
          await page.waitForTimeout(150);
          expect(page.url()).toBe(here);

          // A reload with it open: it warns when something is typed, and one Back closes it afterwards.
          await again();
          await input.fill('Typed by hand');
          let warned = 0;
          page.on('dialog', (d) => {
            warned += 1;
            void d.accept();
          });
          await page.reload();
          expect(warned).toBe(1);
          await calm(page);
          if (at === '/') await button(page, 'Finish later').click({ timeout: 1500 }).catch(() => {});
          expect(page.url()).toBe(here);
          if (form === 'Add a guardian') await open(page, wide);
          else await again();
          await expect(input).toBeVisible();
          await page.waitForTimeout(150);
          await page.goBack();
          await expect(dialog).toHaveCount(0);
          expect(page.url()).toBe(here);
          await page.waitForTimeout(150);
          // And the next Back is the page's own.
          await page.goBack();
          await expect.poll(() => page.url()).not.toBe(here);
        });

      for (const { form, at, dialog: name, open, field } of CASES.filter((c) => c.booking && (!c.only || (c.only === 'wide') === wide)))
        test(form, async ({ page }) => {
          await openAt(page, at);
          await open(page, wide);
          const dialog = page.getByRole('dialog', { name });
          const details = page.getByRole('dialog', { name: 'Lesson details' });
          await expect(dialog.locator('[data-time]').first()).toBeVisible();
          const here = page.url();
          // Untouched: Back closes it, and the page stays.
          await page.goBack();
          await expect(dialog).toHaveCount(0);
          expect(page.url()).toBe(here);

          if (/student’s page/.test(form)) await button(page, /^Book/).click();
          else await open(page, wide);
          await expect(dialog.locator('[data-time]').first()).toBeVisible();
          await button(dialog, /lesson details/i).click();
          await details.getByRole('radio', { name: /^Another place/ }).check();
          await field(dialog).fill('1 School Rd, Los Angeles, CA 90008');
          await page.waitForTimeout(150);
          // Back shuts the details and keeps what is in them; then it asks.
          await page.goBack();
          await expect(details).toHaveCount(0);
          await expect(question(page)).toHaveCount(0);
          await page.waitForTimeout(150);
          await page.goBack();
          await button(question(page), 'Keep editing').click();
          await button(dialog, /lesson details/i).click();
          await expect(field(dialog)).toHaveValue('1 School Rd, Los Angeles, CA 90008');
          await page.keyboard.press('Escape');
          await expect(details).toHaveCount(0);
          // The place of the details is gone from the history too.
          await page.waitForTimeout(150);
          let warned = 0;
          page.on('dialog', (d) => {
            warned += 1;
            void d.accept();
          });
          await page.reload();
          expect(warned).toBe(1);
          expect(page.url()).toBe(here);
        });

      if (role === 'staff')
        test('no button to add an instructor', async ({ page }) => {
          await openAt(page, '/instructors');
          await expect(page.getByRole('heading', { level: 1, name: 'Instructors' })).toBeVisible();
          await expect(button(page, 'Add Instructor')).toHaveCount(0);
        });

      test('booking: a Back per step, booked once, and no question after it', async ({ page }) => {
        await page.goto('/students');
        await calm(page);
        // The four runs are at the same time: each its own student and instructor or time.
        const run = (wide ? 2 : 0) + (role === 'staff' ? 1 : 0);
        const name = ['Owen Castillo', 'Henry Coleman', 'Layla Cook', 'Ivy Delgado'][run];
        // Book is on the card, or else in the menu.
        if (await button(page, `Book ${name}`).isVisible()) await button(page, `Book ${name}`).click();
        else {
          await button(page, `More actions for ${name}`).click();
          await button(page, 'Book a lesson').click();
        }
        const dialog = page.getByRole('dialog', { name: /^Book a lesson for/ });
        const times = dialog.locator('[data-time]');
        await times.first().waitFor();
        await dialog.getByRole('combobox', { name: 'Instructor' }).selectOption('');
        await button(dialog, 'The week after').click();
        await button(dialog, 'The week after').click();
        await calm(page);
        if (wide) await pressTime(page, times.nth(run * 3));
        else {
          // Each its own day.
          await dialog.getByRole('group', { name: 'Days' }).locator('button:enabled').nth(run).click();
          await pressTime(page, times.first());
          await button(dialog, 'Continue').click();
        }
        await button(dialog, 'Add a note for the instructor').click();
        const note = dialog.getByRole('textbox', { name: 'Note for the instructor' });
        await note.fill('Gate code 12');
        await page.waitForTimeout(150);
        if (!wide) {
          await page.goBack();
          await expect(note).toHaveCount(0);
          await expect(dialog.getByRole('button', { name: /, picked/ })).toBeVisible();
          await page.waitForTimeout(150);
        }
        await page.goBack();
        await button(question(page), 'Keep editing').click();
        if (!wide) await button(dialog, 'Continue').click();
        await expect(note).toHaveValue('Gate code 12');
        let booked = 0;
        page.on('request', (r) => (booked += Number(r.method() === 'POST' && r.url().endsWith('/lessons'))));
        await button(dialog, /^Book (without payment|the lesson)$/).dblclick();
        await expect(button(dialog, 'Book another')).toBeVisible();
        await page.goBack();
        await expect(page.getByRole('dialog')).toHaveCount(0);
        expect(booked).toBe(1);
        expect(new URL(page.url()).pathname).toBe('/students');
      });

      test('the pages in the menu, from Students, Lessons and Home and back', async ({ page }) => {
        test.setTimeout(240_000);
        const links = async () => page.evaluate(() => [...new Set([...document.querySelectorAll<HTMLAnchorElement>('nav a[href^="/"], [role="dialog"] a[href^="/"], [role="menu"] a[href^="/"]')].map((a) => a.getAttribute('href')!.split('#')[0]))]);
        await openAt(page, '/');
        const menu = page.getByRole('button', { name: /^(More|Your account|Account)/ }).first();
        const inBar = await links();
        await menu.click();
        await page.waitForTimeout(200);
        const inMenu = (await links()).filter((l) => !inBar.includes(l));
        expect(inBar.length + inMenu.length).toBeGreaterThan(8);
        for (const from of ['/students', '/lessons', '/'])
          for (const to of [...inBar, ...inMenu]) {
            if (to === from) continue;
            await openAt(page, from);
            if (inMenu.includes(to)) await menu.click();
            await page.locator(`a[href="${to}"], a[href^="${to}#"]`).filter({ visible: true }).first().click();
            await expect.poll(() => new URL(page.url()).pathname).toBe(to);
            await page.waitForTimeout(250);
            await expect(page.getByText('Something went wrong'), `${from} to ${to}`).toHaveCount(0);
            await page.goBack();
            await expect.poll(() => new URL(page.url()).pathname).toBe(from);
            // The menu's own place in the history is passed over first.
            await page.waitForTimeout(250);
            await expect(page.locator('main')).not.toBeEmpty();
            await expect(page.getByText('Something went wrong'), `${to} back to ${from}`).toHaveCount(0);
          }
      });
    });
