import { expect, type Locator, type Page } from '@playwright/test';

/** "Who teaches?" (docs/ARCHITECTURE.md §130), for every spec that picks a time of a new lesson. */
export const asks = (page: Page) => page.getByRole('dialog', { name: /^Who teaches\?/ });
export const changes = (page: Page) => page.getByRole('dialog', { name: /^Lesson \d, / }).filter({ has: page.locator('[data-choice]') });
export const people = (card: Locator) => card.getByRole('list', { name: 'Instructors' }).getByRole('button');

/** Presses a time that isn't picked. When it asks, the `nth` name is pressed (-1: the last). Says who, or null when it didn't ask. */
export async function pressTime(page: Page, time: Locator, nth = 0): Promise<string | null> {
  const opens = (await time.getAttribute('aria-haspopup')) === 'dialog';
  await time.click();
  if (!opens) return null;
  await expect(asks(page)).toBeVisible();
  // A second click on the same spot is swallowed for a moment: it could be a double tap.
  await page.waitForTimeout(420);
  const row = people(asks(page)).nth(nth);
  const name = (await row.getAttribute('aria-label'))!.split(',')[0];
  await row.click();
  await expect(asks(page)).toHaveCount(0);
  await page.waitForTimeout(420);
  return name;
}

/** The same with the keyboard alone: the time has the focus, and has it again at the end. */
export async function enterOnTime(page: Page) {
  const [opens, id] = await page.evaluate(() => [document.activeElement!.getAttribute('aria-haspopup'), (document.activeElement as HTMLElement).dataset.time]);
  await page.keyboard.press('Enter');
  if (opens !== 'dialog') return;
  const card = asks(page).or(changes(page));
  await expect(card).toBeVisible();
  // One that is picked is taken off: that is the last thing in it.
  await page.keyboard.press((await changes(page).count()) ? 'ArrowUp' : 'ArrowDown');
  await page.keyboard.press('Enter');
  await expect(card).toHaveCount(0);
  await expect(page.locator(`[data-time="${id}"]`)).toBeFocused();
}
