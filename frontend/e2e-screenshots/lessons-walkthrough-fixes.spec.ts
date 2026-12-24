import { test, type Page } from '@playwright/test';

/**
 * Screenshots three independent Lessons-page fixes, both light and dark
 * theme:
 *
 * 1. The History column (AuditColumn) now populates real creator/editor
 *    names instead of "Unknown" - getAllLessons/getLessonById now LEFT
 *    JOIN users on created_by/updated_by, mirroring studentService's
 *    identical fix, and the seed now sets created_by/updated_by on every
 *    lesson row.
 * 2. The sticky right-side Actions column is replaced with the same
 *    hover-reveal pattern shipped on the Students list, anchored under
 *    Date & Time (a lesson row has no single "name" column) - shown
 *    hidden, revealed on hover, and always-visible on a touch device.
 * 3. The Day/Week/Month/List switch is in the page's top row, next to the
 *    title (docs/ARCHITECTURE.md §105; it was in the filter bar before, and
 *    the Cards view is gone).
 *
 * Not a general E2E suite: no visual-regression assertions. Requires both
 * dev servers already running (backend :4000, frontend :5173 - see
 * docs/TESTING.md §1) and the repo's seed data loaded (every seeded
 * lesson now carries created_by/updated_by, so the History column has
 * something to resolve without any manual setup).
 */

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme });
  await page.reload();
}

const VIEWPORT = { width: 1600, height: 1000 };

for (const theme of ['light', 'dark'] as const) {
  test(`Lessons list History column shows resolved creator/editor names, not "Unknown" (${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    // The table is the List view (docs/ARCHITECTURE.md §105).
    await page.addInitScript(() => sessionStorage.setItem('lessons-view-mode', 'list'));
    await page.goto('/lessons');
    await setTheme(page, theme);
    await page.waitForTimeout(800);

    const firstRow = page.locator('table tbody tr').filter({ hasText: /AM|PM/ }).first();
    await firstRow.waitFor({ state: 'visible' });

    // The regression this guards: History previously always read "Unknown"
    // because getAllLessons never joined users, regardless of seed data.
    const rowText = await firstRow.textContent();
    if (rowText?.includes('Unknown')) {
      throw new Error('History column still shows "Unknown" - the users join or seed audit columns are missing');
    }

    const box = await firstRow.boundingBox();
    if (!box) throw new Error('First lesson row not found');
    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/lessons-history-column-${theme}.png`,
      clip: { x: box.x, y: Math.max(0, box.y - 60), width: box.width, height: box.height + 60 },
    });

    await context.close();
  });

  test(`Lessons list row actions (under Date & Time) are hidden with no hover (${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    // The table is the List view (docs/ARCHITECTURE.md §105).
    await page.addInitScript(() => sessionStorage.setItem('lessons-view-mode', 'list'));
    await page.goto('/lessons');
    await setTheme(page, theme);
    await page.waitForTimeout(800);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(300);

    const firstRow = page.locator('table tbody tr').filter({ hasText: /AM|PM/ }).first();
    const box = await firstRow.boundingBox();
    if (!box) throw new Error('First lesson row not found');
    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/lessons-actions-hidden-${theme}.png`,
      clip: { x: box.x, y: Math.max(0, box.y - 20), width: 550, height: box.height + 40 },
    });

    await context.close();
  });

  test(`Lessons list row actions reveal under Date & Time when hovering the row (${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    // The table is the List view (docs/ARCHITECTURE.md §105).
    await page.addInitScript(() => sessionStorage.setItem('lessons-view-mode', 'list'));
    await page.goto('/lessons');
    await setTheme(page, theme);
    await page.waitForTimeout(800);

    const firstRow = page.locator('table tbody tr').filter({ hasText: /AM|PM/ }).first();
    const box = await firstRow.boundingBox();
    if (!box) throw new Error('First lesson row not found');

    // Near the top of the row, not vertically centered - matches the
    // Students list screenshot spec's empirically-confirmed reliable
    // hover position for this table layout.
    await page.mouse.move(box.x + box.width / 2, box.y + 20);
    await page.waitForTimeout(300);

    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/lessons-actions-revealed-${theme}.png`,
      clip: { x: box.x, y: Math.max(0, box.y - 20), width: 550, height: box.height + 40 },
    });

    await context.close();
  });

  test(`Lessons list row actions stay always-visible on a touch/coarse-pointer device (${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: VIEWPORT, hasTouch: true });
    const page = await context.newPage();
    // The table is the List view (docs/ARCHITECTURE.md §105).
    await page.addInitScript(() => sessionStorage.setItem('lessons-view-mode', 'list'));
    await page.goto('/lessons');
    await setTheme(page, theme);
    await page.waitForTimeout(800);

    const firstRow = page.locator('table tbody tr').filter({ hasText: /AM|PM/ }).first();
    const box = await firstRow.boundingBox();
    if (!box) throw new Error('First lesson row not found');
    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/lessons-actions-touch-fallback-${theme}.png`,
      clip: { x: box.x, y: Math.max(0, box.y - 20), width: 550, height: box.height + 40 },
    });

    await context.close();
  });

  test(`View switch sits in the page's top row, level with the title (${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    await page.goto('/lessons');
    await setTheme(page, theme);
    const title = await page.getByRole('heading', { name: 'Lessons', level: 1 }).boundingBox();
    const views = await page.getByRole('group', { name: 'View' }).boundingBox();
    if (!title || !views) throw new Error('Title or view switch not found');
    const apart = Math.abs(title.y + title.height / 2 - (views.y + views.height / 2));
    if (apart > 6) throw new Error(`View switch is ${apart}px off the title's line`);
    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/lessons-view-toggle-relocated-${theme}.png`,
      clip: { x: 0, y: 0, width: VIEWPORT.width, height: 650 },
    });
    await context.close();
  });
}
