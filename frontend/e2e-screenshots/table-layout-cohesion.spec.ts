import { test, type Page } from '@playwright/test';

/**
 * Screenshots for the table-layout-cohesion fix, on Students: row-action icons
 * at h-4 w-4 with p-1.5 padding (28x28px), and the last column's tight right
 * edge (pr-2). Both themes. Lessons has neither since redesign PR 5b; its table
 * is checked by new-lessons.spec.ts ("List").
 *
 * Requires both dev servers already running (backend :4000, frontend
 * :5173 — see docs/TESTING.md §1) and the repo's seed data loaded.
 */

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: theme });
  await page.reload();
}

const VIEWPORT = { width: 1600, height: 1000 };

for (const theme of ['light', 'dark'] as const) {
  // ── 1. Matched icon size ──────────────────────────────────────────────

  test(`Students row-action icons (h-4 w-4, reference) — ${theme}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: VIEWPORT, hasTouch: true });
    const page = await context.newPage();
    await page.goto('/students');
    await setTheme(page, theme);
    await page.waitForTimeout(800);

    // On touch contexts the action buttons are always visible
    const editButton = page.getByLabel('Edit student').first();
    await editButton.waitFor({ state: 'visible' });
    const editBox = await editButton.boundingBox();
    if (!editBox) throw new Error('Students Edit button not found');

    const row = page.locator('table tbody tr').first();
    const rowBox = await row.boundingBox();
    if (!rowBox) throw new Error('First student row not found');
    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/table-cohesion-students-icons-${theme}.png`,
      clip: { x: rowBox.x, y: Math.max(0, rowBox.y - 10), width: 600, height: rowBox.height + 20 },
    });
    await context.close();
  });

  // ── 2. Tightened right edge (scrolled fully right) ────────────────────
  //
  // History is `hidden lg:table-cell` - it only renders (and is only the
  // true last column) at >=1024px viewport width. A narrower viewport
  // would make Status the visually-last column instead, so a right-edge
  // check there wouldn't be testing the fix this task actually asked for.

  test(`Students table right edge tightened (scrolled right) — ${theme}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto('/students');
    await setTheme(page, theme);
    await page.waitForTimeout(800);

    const scrollable = page.locator('div.overflow-x-auto').first();
    await scrollable.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await page.waitForTimeout(300);

    const scrollableBox = await scrollable.boundingBox();
    const lastCell = page.locator('table tbody tr').first().locator('td').last();
    const cellBox = await lastCell.boundingBox();
    if (!scrollableBox || !cellBox) throw new Error('Scrollable container or last cell not found');

    const trailingGap = (scrollableBox.x + scrollableBox.width) - (cellBox.x + cellBox.width);
    if (trailingGap > 16) {
      throw new Error(`Students table's trailing right gap is ${trailingGap}px - expected the tightened ~8px, not the old ~24px`);
    }

    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/table-cohesion-students-right-edge-${theme}.png`,
      clip: { x: Math.max(0, scrollableBox.x + scrollableBox.width - 300), y: scrollableBox.y, width: 300, height: 250 },
    });
    await context.close();
  });
}
