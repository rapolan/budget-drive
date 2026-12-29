import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { pressTime } from './whoTeaches';

/**
 * A moved lesson keeps its price, and a lesson has no kind to choose
 * (docs/ARCHITECTURE.md §119, TESTING.md §2.160): one lesson is booked at $70 in
 * a school with another price, moved twice, moved with a new price, and saved
 * from its details, held against what the server saved each time.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000. WRITES: one student and one lesson each time.
 *
 *   npx playwright test -c playwright.new-booking.config.ts moved-price --trace off
 */
const OUT = 'e2e-screenshots/__screenshots__/moved-price';
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
let session: { token: string; tenantId: string };

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const { email, password } = logins.find((l) => l.role === 'owner')!;
  session = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
});

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const times = (page: Page) => page.locator('[data-time]');
const box = (page: Page) => page.getByRole('spinbutton', { name: 'Price ($)' });

for (const [width, height, weeks] of [[375, 812, 1], [1366, 768, 3]] as const)
  for (const colorScheme of ['light', 'dark'] as const)
    test(`$70 stays $70, ${width}px, ${colorScheme}`, async ({ browser, request }) => {
      const page = await browser.newPage({ viewport: { width, height }, colorScheme, deviceScaleFactor: 2, reducedMotion: 'reduce' });
      const wide = width > 1000;
      const headers = { Authorization: `Bearer ${session.token}` };
      await page.addInitScript(([token, tenantId]) => {
        localStorage.setItem('auth_token', token);
        localStorage.setItem('tenant_id', tenantId);
      }, [session.token, session.tenantId]);
      const run = `${Date.now()}`.slice(-7) + width + colorScheme;
      const made = await request.post(`${API}/students`, {
        headers,
        data: { fullName: `Priya Move${run}`, email: `move${run}@example.com`, phone: '(555) 010-0042', dateOfBirth: '1995-01-01', addressLine1: '1 Test St', city: 'Los Angeles', state: 'CA', zipCode: '90001' },
      });
      expect(made.status()).toBe(201);
      const { id } = (await made.json()).data as { id: string };
      const get = async (url: string) => (await (await request.get(`${API}${url}`, { headers })).json()).data;
      const saved = async () => {
        const lessons = await get(`/lessons/student/${id}`);
        expect(lessons).toHaveLength(1);
        const { cost, lessonType, date, startTime, duration, pickupAddress, notes, deDiscountApplied, instructorId } = lessons[0];
        return { cost, lessonType, at: `${date.slice(0, 10)} ${startTime.slice(0, 5)}`, minutes: Number(duration), pickupAddress, notes, deDiscountApplied, instructorId };
      };
      const balance = async () => (await get(`/students/${id}`)).enrollments[0].paymentSummary;
      const bodies: Record<string, unknown>[] = [];
      page.on('request', (r) => { if (/POST|PUT/.test(r.method()) && /\/lessons(\/|$)/.test(new URL(r.url()).pathname)) bodies.push(r.postDataJSON()); });

      const shot = (name: string) => page.screenshot({ path: `${OUT}/${name}-${width}-${colorScheme}.png` });
      const details = async (more = true) => {
        await page.getByRole('button', { name: /^(Change the lesson details|Lesson details: .*)$/ }).click();
        if (more) await page.getByRole('button', { name: /^More/ }).last().click();
      };
      const showTimes = async () => { await button(page, 'Show times').click(); await expect(page.getByTestId('times-busy')).toHaveCount(0); };
      // Each size in a week of its own, as they run side by side.
      const pick = async (which: 'first' | 'last') => {
        for (let i = 0; i < weeks + (colorScheme === 'dark' ? 1 : 0); i += 1) {
          await button(page, 'The week after').click();
          await expect(page.getByTestId('times-busy')).toHaveCount(0);
        }
        await pressTime(page, times(page)[which]());
        await expect(page.locator('[data-time][aria-label*=", picked"]')).toHaveCount(1);
        return (await page.locator('[data-time][aria-label*=", picked"]').getAttribute('data-time'))!;
      };
      const openLesson = async () => {
        // A form that closes steps back in the browser's history, which can cut this off.
        await expect(() => page.goto(`/students/${id}`)).toPass({ timeout: 10_000 });
        await page.locator('main').getByRole('button', { name: /AM|PM/ }).first().click();
        await expect(button(page, 'Save changes')).toBeVisible();
      };
      const openMove = async () => {
        await openLesson();
        await button(page, 'Reschedule').last().click();
        await expect(page.getByText('Now booked')).toBeVisible();
        await expect(times(page).first()).toBeVisible();
      };
      const move = async () => { await button(page, 'Move the lesson').click(); await expect(page.getByRole('dialog')).toHaveCount(0); await page.waitForLoadState('networkidle'); };

      // Booked at $70.
      await page.goto(`/students/${id}`);
      await page.getByRole('button', { name: /^Book a lesson/ }).filter({ visible: true }).first().click();
      await expect(times(page).first()).toBeVisible();
      await details();
      await expect(page.getByRole('dialog', { name: 'Lesson details' })).not.toContainText(/kind of lesson|road test|observation/i);
      await expect(box(page)).not.toHaveValue('70');
      await button(page, 'Show times').scrollIntoViewIfNeeded();
      await shot('details-new');
      await box(page).fill('70');
      await showTimes();
      const first = await pick('first');
      if (!wide) await button(page, 'Continue').click();
      await button(page, 'Book without payment').click();
      await button(page, 'Done').click();
      const one = await saved();
      expect(one).toEqual({ cost: '70.00', lessonType: 'behind_wheel', at: first, minutes: 120, pickupAddress: '1 Test St, Los Angeles, CA, 90001', notes: null, deDiscountApplied: null, instructorId: expect.any(String) });
      const owed = await balance();
      expect(owed.outstandingBalance).toBe(70);

      // Moved, with another length.
      await openMove();
      await details();
      await expect(box(page)).toHaveValue('70');
      await button(page, 'Show times').scrollIntoViewIfNeeded();
      await shot('details-moving');
      await page.getByRole('radio', { name: '1 hour' }).check({ force: true });
      await showTimes();
      const second = await pick('last');
      await expect(page.getByText('The price will be')).toHaveCount(0);
      await move();
      expect(second).not.toBe(first);
      expect(await saved()).toEqual({ ...one, at: second, minutes: 60 });

      // And again, with another instructor and pickup. An emptied price is not a change.
      const other = ((await get('/instructors')) as { id: string; fullName: string }[]).find((i) => i.id !== one.instructorId && /Marcus|Devon/.test(i.fullName))!;
      await openMove();
      await details();
      await box(page).fill('');
      await box(page).blur();
      await expect(box(page)).toHaveValue('70');
      await page.getByRole('radio', { name: /^Another place/ }).check({ force: true });
      await page.getByRole('textbox', { name: 'Address of the other place' }).fill('9 School Rd, Los Angeles, CA 90001');
      await showTimes();
      await page.getByRole('combobox', { name: 'Instructor' }).first().selectOption({ label: other.fullName });
      await expect(page.getByTestId('times-busy')).toHaveCount(0);
      const third = await pick('first');
      await move();
      const again = { ...one, at: third, minutes: 60, pickupAddress: '9 School Rd, Los Angeles, CA 90001', instructorId: other.id };
      expect(await saved()).toEqual(again);
      expect(await balance()).toEqual(owed);

      // A price somebody typed is said, and saved.
      await openMove();
      await details();
      await box(page).fill('85');
      await showTimes();
      const fourth = await pick('last');
      await expect(page.getByText('The price will be $85.00. It is $70.00 now.')).toBeVisible();
      await shot('price-changed');
      await move();
      expect(await saved()).toEqual({ ...again, at: fourth, cost: '85.00' });

      // The details: no kind there either, and saving them changes only the note.
      await openLesson();
      await button(page, 'Admin details').click();
      await expect(page.getByText(/lesson type|kind of lesson/i)).toHaveCount(0);
      await page.getByRole('textbox', { name: 'Note for the instructor' }).fill('Gate code 12');
      await button(page, 'Save changes').scrollIntoViewIfNeeded();
      await shot('panel');
      await button(page, 'Save changes').click();
      await expect(button(page, 'Save changes')).toHaveCount(0);
      expect(await saved()).toEqual({ ...again, at: fourth, cost: '85.00', notes: 'Gate code 12' });

      // One booked, three moves and the details: a price only where it was typed, or in the details.
      expect(bodies.map((b) => [b.lessonType, b.cost])).toEqual([['behind_wheel', 70], [undefined, undefined], [undefined, undefined], [undefined, 85], [undefined, 85]]);
      await page.close();
    });
