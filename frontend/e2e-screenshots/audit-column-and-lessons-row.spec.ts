import { test, type Page } from '@playwright/test';

/**
 * Screenshots AuditColumn, both light and dark theme: a single muted inline
 * line (Created by/Edited by + relative time) with the full trail (both
 * absolute-time entries) in a hover/focus tooltip. On Students only: Lessons
 * has no History column or row icons since redesign PR 5b; who booked and
 * changed a lesson is in its panel, checked by new-lessons.spec.ts ("List").
 *
 * Requires both dev servers already running (backend :4000, frontend
 * :5173 - see docs/TESTING.md §1) and the repo's seed data loaded.
 */

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme });
  await page.reload();
}

const VIEWPORT = { width: 1600, height: 1000 };

for (const theme of ['light', 'dark'] as const) {
  test(`Students History column: single-line inline + full-trail hover tooltip (${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: VIEWPORT });
    const page = await context.newPage();
    await page.goto('/students');
    await setTheme(page, theme);
    await page.waitForTimeout(800);

    const trigger = page.getByText(/^(Created|Edited) by/).first();
    await trigger.waitFor({ state: 'visible' });

    const inlineBox = await trigger.boundingBox();
    if (!inlineBox) throw new Error('AuditColumn inline trigger not found');
    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/audit-column-students-inline-${theme}.png`,
      clip: { x: Math.max(0, inlineBox.x - 200), y: Math.max(0, inlineBox.y - 20), width: 500, height: inlineBox.height + 40 },
    });

    await trigger.hover();
    await page.waitForTimeout(300);
    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/audit-column-students-hover-${theme}.png`,
      clip: { x: Math.max(0, inlineBox.x - 200), y: Math.max(0, inlineBox.y - 20), width: 500, height: inlineBox.height + 100 },
    });

    await context.close();
  });

}
