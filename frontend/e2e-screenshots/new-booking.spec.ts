import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { enterOnTime, pressTime } from './whoTeaches';

/**
 * The booking form (docs/ARCHITECTURE.md §117, TESTING.md §2.158) in a real
 * browser: a crowded week at every size, light and dark, and then a lesson
 * booked, another one, and one moved, held against what the server saved.
 *
 * Runs against `npm run local-env` only, started with
 * RATE_LIMIT_MAX_REQUESTS=100000. WRITES: two students, and three lessons for
 * each.
 *
 *   npx playwright test --project new-booking --project moved-price --trace off
 */
const OUT = 'e2e-screenshots/__screenshots__/new-booking';
const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
let session: { token: string; tenantId: string };

test.beforeAll(async ({ request }) => {
  const file = path.join(os.tmpdir(), 'bdp-local-env', 'bdp_local_test.json');
  const { logins } = JSON.parse(fs.readFileSync(file, 'utf8')) as { logins: { role: string; email: string; password: string }[] };
  const { email, password } = logins.find((l) => l.role === 'owner')!;
  session = (await (await request.post(`${API}/auth/login`, { data: { email, password } })).json()).data;
});
const headers = () => ({ Authorization: `Bearer ${session.token}` });
const signIn = (page: Page) =>
  page.addInitScript(([token, tenantId]) => {
    localStorage.setItem('auth_token', token);
    localStorage.setItem('tenant_id', tenantId);
  }, [session.token, session.tenantId]);

let made = 0;
/** A new one for each run, so that nobody else books for them. */
async function student(request: APIRequestContext) {
  const run = `${Date.now()}`.slice(-7) + ++made;
  const res = await request.post(`${API}/students`, {
    headers: headers(),
    data: { fullName: `Testa Run${run}`, email: `testa${run}@example.com`, phone: '(555) 010-0042', dateOfBirth: '1995-01-01', addressLine1: '1 Test St', city: 'Los Angeles', state: 'CA', zipCode: '90001' },
  });
  expect(res.status()).toBe(201);
  return (await res.json()).data as { id: string; fullName: string };
}
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true });
const times = (page: Page) => page.locator('[data-time]');

/** Seven full days and one with twelve times, with a long name: put into the answer on its way to the page. */
async function crowded(page: Page) {
  const names = ['Bartholomew Featherstonehaugh-Ramirez', 'Devon Ashby', 'Renee Okafor'];
  const starts = ['05:30', '07:15', '08:30', '09:45', '11:00', '12:15', '13:30', '14:45', '16:00', '17:15', '18:30', '21:15'];
  await page.route('**/find-slots-ranked', async (route) => {
    const { startDate } = route.request().postDataJSON();
    const at = (n: number) => new Date(Date.parse(startDate) + n * 86_400_000);
    // The whole week after the one it starts in.
    const sunday = 7 - at(0).getUTCDay();
    const slots = Array.from({ length: 7 }, (_, d) => d).flatMap((d) =>
      starts.filter((_, i) => d === 2 || i % 2 === d % 2).flatMap((start) =>
        names.slice(0, (d % 3) + 1).map((instructorName, i) => ({
          date: at(sunday + d).toISOString().slice(0, 10), startTime: start, endTime: start, startTimeLocal: start, endTimeLocal: start, instructorId: `x${i}`, vehicleId: null,
          available: true, proximityScore: [85, 70, 50][i], instructorName, instructorZip: '90001', comingFrom: 'home', outsideServiceArea: i === 2,
        }))
      )
    );
    await route.fulfill({ json: { success: true, data: slots, failedInstructors: [] } });
  });
}

/** What can be measured of the form that is open. */
const measure = (page: Page) =>
  page.evaluate(() => {
    const seen = (el: Element) => el.getClientRects().length > 0 && !el.closest('.sr-only, [hidden]');
    const all = [...document.querySelectorAll('[data-modal] *')].filter(seen);
    const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const light = ([r, g, b]: number[]) => {
      const [x, y, z] = [r, g, b].map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
      return 0.2126 * x + 0.7152 * y + 0.0722 * z;
    };
    const ratio = (a: number[], b: number[]) => {
      const [x, y] = [light(a), light(b)].sort((m, n) => n - m);
      return (x + 0.05) / (y + 0.05);
    };
    const behind = (el: Element | null): number[] => {
      for (let at = el; at; at = at.parentElement) {
        const c = parse(getComputedStyle(at).backgroundColor);
        if (c.length === 3 || c[3] === 1) return c;
      }
      return [255, 255, 255];
    };
    const words = all.filter((el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && !el.closest('option, :disabled'));
    return {
      small: all.filter((el) => el.matches('button, select, textarea, input:not([type=radio])') && !el.closest('label')).filter((el) => el.getBoundingClientRect().height < 43.5).map((el) => el.outerHTML.slice(0, 120)),
      tiny: words.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 14).map((el) => el.textContent),
      faint: words.filter((el) => ratio(parse(getComputedStyle(el).color), behind(el)) < 4.5).map((el) => `${el.textContent} ${ratio(parse(getComputedStyle(el).color), behind(el)).toFixed(2)}`),
      edges: all.filter((el) => el.matches('button, textarea, fieldset > div') && /edge-strong/.test(el.className) && !el.closest(':disabled')).filter((el) => ratio(parse(getComputedStyle(el).borderTopColor), behind(el.parentElement)) < 3).map((el) => el.outerHTML.slice(0, 120)),
      sideways: [...all.filter((el) => el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX)), ...all.filter((el) => !el.closest('.page-glow') && el.getBoundingClientRect().right > innerWidth + 1)].map((el) => el.outerHTML.slice(0, 120)),
    };
  });
const FINE = { small: [], tiny: [], faint: [], edges: [], sideways: [] };

for (const [width, height] of [[375, 812], [768, 1024], [1024, 768], [1280, 720], [1366, 768], [1920, 1080]] as const)
  for (const colorScheme of ['light', 'dark'] as const)
    test(`a crowded week, ${width}px, ${colorScheme}`, async ({ browser, request }) => {
      const page = await browser.newPage({ viewport: { width, height }, colorScheme, reducedMotion: 'reduce' });
      const wide = width >= 1280;
      await signIn(page);
      await crowded(page);
      const { id, fullName } = await student(request);
      await page.goto(`/students/${id}`);
      await page.getByRole('button', { name: /^Book a lesson/ }).filter({ visible: true }).first().click();
      const form = page.getByRole('dialog', { name: `Book a lesson for ${fullName}` });
      await expect(times(page).first()).toBeVisible();
      const shot = (name: string) => page.screenshot({ path: `${OUT}/${name}-${width}-${colorScheme}.png` });
      if (wide) await expect(times(page)).toHaveCount(48);
      else {
        await form.getByRole('button', { name: /^Tuesday, .*, 12 open times$/ }).click();
        await expect(times(page)).toHaveCount(12);
      }
      await page.waitForTimeout(200);
      expect(await measure(page)).toEqual(FINE);
      await shot('times');
      await pressTime(page, times(page).nth(wide ? 20 : 4));
      await expect(times(page).filter({ hasText: '11:00 AM' }).first()).toBeVisible();
      if (!wide) {
        // At the end the bar covers nothing.
        await times(page).last().focus();
        await page.waitForTimeout(150);
        const [last, bar] = [await times(page).last().boundingBox(), await page.getByTestId('booking-bar').locator('> div').boundingBox()];
        expect(last!.y + last!.height).toBeLessThanOrEqual(bar!.y);
        await shot('picked');
        await button(page, 'Continue').click();
      }
      await page.waitForTimeout(200);
      expect(await measure(page)).toEqual(FINE);
      await shot('check');
      if (wide) {
        await page.getByRole('button', { name: /lesson details/i }).first().click();
        await page.getByRole('button', { name: /^More/ }).last().click();
      } else {
        // One lesson is a row; the details, with "More" open, are behind its "Change" (§129).
        await button(page, /^Change lesson 1/).click();
        await button(page, 'Length, price and lesson number').click();
      }
      await page.waitForTimeout(200);
      expect(await measure(page)).toEqual(FINE);
      await shot('details');
      await page.close();
    });

for (const [width, height] of [[375, 812], [1366, 768]] as const)
  test(`book, book another and move, ${width}px`, async ({ browser, request }) => {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: width < 700, isMobile: width < 700 });
    const wide = width > 1000;
    await signIn(page);
    const { id, fullName } = await student(request);
    const saved = async () =>
      ((await (await request.get(`${API}/lessons/student/${id}`, { headers: headers() })).json()).data as { id: string; date: string; startTime: string; lessonNumber: number; lessonType: string; notes: string | null; pickupAddress: string; status: string }[])
        .sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime));
    const asked: string[] = [];
    page.on('request', (r) => { if (r.url().endsWith('/find-slots-ranked') || (/POST|PUT/.test(r.method()) && /\/lessons(\/|$)/.test(new URL(r.url()).pathname))) asked.push(`${r.method()} ${new URL(r.url()).pathname.split('/').slice(3, 5).join('/')}`); });

    // With no student: who first, from the server's own search.
    await page.goto('/lessons');
    await page.getByRole('button', { name: /^Book( a lesson)?$/ }).filter({ visible: true }).first().click();
    const search = page.getByRole('searchbox', { name: 'Find a student' });
    // Below 1024px the keyboard stays shut (§129).
    if (wide) await expect(search).toBeFocused();
    else await expect(search).not.toBeFocused();
    await search.fill(fullName);
    await page.getByRole('button', { name: new RegExp(`^${fullName}`) }).click();
    await expect(times(page).first()).toBeVisible();
    // The weeks after are far from the notice period; each size its own, as they run side by side.
    for (let i = 0; i < (wide ? 3 : 2); i += 1) await button(page, 'The week after').click();
    await expect(page.getByTestId('times-busy')).toHaveCount(0);
    // The first search is of two weeks: which weeks that is, is the weekday's to say.
    expect(asked.length).toBeLessThanOrEqual(wide ? 3 : 2);

    const go = async () => { if (!wide) await button(page, 'Continue').click(); };
    // By keyboard: to the second time, and picked.
    await times(page).first().focus();
    await page.keyboard.press('ArrowDown');
    await enterOnTime(page);
    const first = (await page.locator('[data-time][aria-label*=", picked"]').getAttribute('data-time'))!;
    await go();
    await button(page, 'Add a note for the instructor').click();
    await page.getByRole('textbox', { name: 'Note for the instructor' }).fill('Gate code 12');
    await button(page, 'Book without payment').dblclick();
    await expect(page.getByRole('heading', { name: 'Lesson booked' })).toBeFocused();
    const at = (l: { date: string; startTime: string }) => `${l.date.slice(0, 10)} ${l.startTime.slice(0, 5)}`;
    expect((await saved()).map((l) => [at(l), l.lessonNumber, l.lessonType, l.notes, l.pickupAddress, l.status])).toEqual([[first, 1, 'behind_wheel', 'Gate code 12', '1 Test St, Los Angeles, CA, 90001', 'scheduled']]);

    await button(page, 'Book another').click();
    await expect(page.getByTestId('times-busy')).toHaveCount(0);
    await times(page).first().waitFor();
    const next = times(page).last();
    const second = (await next.getAttribute('data-time'))!;
    expect(second > first).toBe(true);
    await pressTime(page, next);
    await go();
    await button(page, 'Book without payment').click();
    await button(page, 'Done').click();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect((await saved()).map((l) => [at(l), l.lessonNumber, l.notes])).toEqual([[first, 1, 'Gate code 12'], [second, 2, null]]);

    // Moving: the same row, with its number and its note.
    const [{ id: lessonId }] = await saved();
    await page.goto(`/students/${id}`);
    await page.locator('main').getByRole('button', { name: /^(Lesson 1|1|.*Lesson 1)/ }).or(page.locator('main').getByRole('button', { name: /AM|PM/ })).first().click();
    await page.getByRole('button', { name: /^Reschedule/ }).last().click();
    await expect(page.getByText('Now booked')).toBeVisible();
    await button(page, 'The week after').click();
    await expect(page.getByTestId('times-busy')).toHaveCount(0);
    await times(page).first().click();
    const third = (await page.locator('[data-time][aria-label*=", picked"]').getAttribute('data-time'))!;
    await button(page, 'Move the lesson').dblclick();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const moved = (await saved()).find((l) => l.id === lessonId)!;
    expect([at(moved), moved.lessonNumber, moved.notes]).toEqual([third, 1, 'Gate code 12']);
    expect(asked.filter((a) => a.startsWith('POST lessons'))).toHaveLength(2);
    expect(asked.filter((a) => a.startsWith('PUT'))).toHaveLength(1);
    await page.close();
  });
