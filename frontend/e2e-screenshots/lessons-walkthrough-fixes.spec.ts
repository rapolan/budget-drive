import { test, type Page } from '@playwright/test';

/**
 * Screenshots the Day/Week/Month/List switch in the page's top row, next to the
 * title (docs/ARCHITECTURE.md §105), both light and dark theme. The History
 * column and the row icons this file also covered are gone since redesign PR 5b:
 * new-lessons.spec.ts ("List") checks what replaced them.
 *
 * Requires both dev servers already running (backend :4100, frontend :5273 -
 * see docs/TESTING.md §2.94) and the repo's seed data loaded.
 */

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme });
  await page.reload();
}

const VIEWPORT = { width: 1600, height: 1000 };

for (const theme of ['light', 'dark'] as const) {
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
