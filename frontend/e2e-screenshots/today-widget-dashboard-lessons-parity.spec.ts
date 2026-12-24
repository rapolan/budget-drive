import { test, type Page } from '@playwright/test';

/**
 * Screenshots item 3's fix: TodaysScheduleWidget renders identically on
 * the Dashboard and the Lessons page for the same day, both light and
 * dark theme - specifically the "all done" celebration and the
 * completion progress bar, which previously only appeared on the
 * Dashboard (via its own hand-rolled, incorrect copy of the widget) and
 * never matched the real shared widget's behavior on Lessons.
 *
 * Reproduced live before fixing: Dashboard showed "All done for today!
 * 2/2" for two lessons that were still status: 'scheduled' (its
 * completedLessons check was lesson.endTime <= now, a clock inference),
 * while the Lessons page's real TodaysScheduleWidget correctly showed
 * "0/2 complete" with those same two lessons under "Upcoming" - and the
 * Dashboard's own "Lessons Need Review" alert simultaneously listed
 * those same 2 lessons as still needing a status, contradicting its own
 * "all done" claim.
 *
 * Fix: Dashboard now renders the actual shared TodaysScheduleWidget
 * (same component, same props shape as Lessons.tsx's own usage) instead
 * of a hand-rolled duplicate - "completed" everywhere means status ===
 * 'completed', never a clock inference.
 *
 * Since feat/new-home (docs/ARCHITECTURE.md §104) the Dashboard is Home and has
 * its own day grid instead of the widget, and since §105 so has Lessons. The rule is the same: only status
 * 'completed' is done, so the two pages must still agree.
 *
 * Not a general E2E suite. Requires both dev servers already running
 * (backend :4000, frontend :5173 - see docs/TESTING.md §1). This spec
 * itself drives today's real seeded lessons to completion via the
 * Lessons page's own "Mark as completed" action (an idempotent,
 * data-mutating precondition - matching how earlier specs in this
 * cluster create real test data) so that the "all done" state being
 * screenshotted is genuine, not mocked.
 */

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme });
  await page.reload();
}

const NOT_DONE = '[data-state="mark"], [data-state="now"], [data-state="upcoming"]';

/** Marks today's lessons completed from the List, then opens Day; returns how many there are. */
async function completeAllOfTodaysLessons(page: Page): Promise<number> {
  await page.goto('/lessons');
  const view = (name: string) => page.getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true }).click();
  await view('List');
  await page.getByRole('button', { name: /^Today\s*\d+$/ }).click();
  page.on('dialog', (d) => d.accept());
  const complete = page.getByRole('button', { name: 'Mark lesson as completed' });
  for (let i = 0; i < 10 && (await complete.count()) > 0; i++) {
    await page.getByRole('row').filter({ has: complete }).first().hover();
    await complete.first().click();
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: /^Today\s*\d+$/ }).click();
  }
  await view('Day');
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await page.getByRole('list', { name: /^Lessons on/ }).waitFor();
  return page.locator('[data-state="done"]').count();
}

for (const theme of ['light', 'dark'] as const) {
  test(`Lessons' day calls every completed lesson done (${theme})`, async ({ page }) => {
    const done = await completeAllOfTodaysLessons(page);
    await setTheme(page, theme);
    await page.getByRole('list', { name: /^Lessons on/ }).waitFor();
    if (done === 0 || (await page.locator(NOT_DONE).count())) throw new Error('Lessons shows a completed lesson as not done');
    await page.screenshot({ path: `e2e-screenshots/__screenshots__/today-widget-parity-lessons-${theme}.png` });
  });

  test(`Home calls the same lessons done as the Lessons page (${theme})`, async ({ page }) => {
    const total = await completeAllOfTodaysLessons(page);
    await page.goto('/');
    await setTheme(page, theme);
    await page.getByText(new RegExp(`^${total} lessons?, ${total} done`)).waitFor({ state: 'visible' });
    if (await page.locator(NOT_DONE).count()) throw new Error('Home shows a lesson of today as not done');
    await page.screenshot({ path: `e2e-screenshots/__screenshots__/today-widget-parity-dashboard-${theme}.png` });
  });
}
