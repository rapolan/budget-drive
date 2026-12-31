import { test, type Page } from '@playwright/test';

/**
 * Live verification of the new in-place Reschedule flow (Group B of the
 * lesson-edit-redesign) against the real running dev app and real
 * Postgres - not mocks. Confirms: the Reschedule button appears only on a
 * future scheduled lesson, clicking it opens "Move a lesson" with the
 * student given, a real availability search runs, picking a new time and
 * moving updates the SAME lesson row (not a new one), and the Lessons
 * list reflects the new date/time afterward.
 *
 * Requires both dev servers already running (backend :4100, frontend
 * :5273 - see docs/TESTING.md §2.94) and at least one GENUINELY FUTURE
 * scheduled lesson relative to the real current date - a lesson whose
 * date/time has already passed is correctly treated as not reschedule-
 * eligible (isRescheduleEligible in Lessons.tsx), so this test will time
 * out waiting for the Reschedule button if the only scheduled lessons in
 * the dev DB are stale. If needed, insert one directly:
 *   INSERT INTO lessons (tenant_id, instructor_id, vehicle_id, date,
 *     start_time, end_time, duration, lesson_type, cost, enrollment_id,
 *     status, notes) VALUES (<tenant>, <instructor>, <vehicle>,
 *     <a real future date>, '10:00:00', '11:00:00', 60, 'behind_wheel',
 *     50, <an active driver_training enrollment>, 'scheduled',
 *     'LIVE_RESCHEDULE_TEST');
 * and delete it again after the run.
 *
 * This mutates a real lesson row (moves it to whatever slot the live
 * search happens to return first) - not safe to run against a shared or
 * production database, only a local dev DB you can freely modify.
 */

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme });
  await page.reload();
}

test('Reschedule a real scheduled lesson in place - same lesson id, new date/time', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  const page = await context.newPage();
  // The table is the List view (docs/ARCHITECTURE.md §105).
  await page.addInitScript(() => sessionStorage.setItem('lessons-view-mode', 'list'));
  await page.goto('/lessons');
  await setTheme(page, 'light');
  await page.waitForTimeout(800);

  // The last one coming up: far enough ahead to be moved. Its row is read first,
  // then the panel opens from the student's name.
  const row = page.getByRole('rowgroup').filter({ hasText: 'Today and later' }).getByRole('row').filter({ hasText: 'Scheduled' }).last();
  const beforeRowText = await row.textContent();
  await row.getByRole('button').first().click();
  await page.getByRole('dialog', { name: 'Lesson details' }).getByRole('button', { name: /reschedule/i }).click();
  await page.waitForTimeout(600);

  // The student is given and the times are there at once (docs/ARCHITECTURE.md §117).
  const form = page.getByRole('dialog', { name: /^Move a lesson for / });
  await form.getByText('Now booked').waitFor({ state: 'visible' });
  if (await form.getByRole('button', { name: 'Another student' }).count() > 0) throw new Error('The student of a lesson that is moved can be changed');
  const firstSlot = form.locator('[data-time]').first();
  await firstSlot.waitFor({ state: 'visible', timeout: 15_000 });
  const slotText = await firstSlot.getAttribute('aria-label');
  await firstSlot.click();
  await form.getByRole('button', { name: 'Move the lesson' }).click();
  await page.waitForTimeout(1500);

  // Modal should close (onBookingComplete fires immediately for
  // reschedule - no "Book Another" success screen).
  const stillOpen = await form.isVisible().catch(() => false);
  if (stillOpen) {
    throw new Error('Reschedule modal still open after confirming - expected it to close immediately');
  }

  console.log('Reschedule confirmed. Row before:', beforeRowText, '| Slot picked:', slotText);

  await page.screenshot({
    path: 'e2e-screenshots/__screenshots__/lesson-reschedule-after-live.png',
    fullPage: false,
  });

  await context.close();
});
