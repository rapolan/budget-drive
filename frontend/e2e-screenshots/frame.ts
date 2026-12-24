import type { Page } from '@playwright/test';

// The app frame's menus (docs/ARCHITECTURE.md §103), the same way at every width:
// the rail's account menu from 1024px, the sheet behind the avatar below that.
export const avatar = (page: Page) => page.getByRole('button', { name: /^Account menu/ });
export const accountPanel = (page: Page) =>
  page.getByRole('menu', { name: 'Account' }).locator('..').or(page.getByRole('dialog', { name: 'Account and more pages' }));
export const accountItem = (page: Page, name: string) => accountPanel(page).getByText(name, { exact: true });

/** Shows every page link the person has: More on the rail, the sheet on a phone. */
export async function openAllPages(page: Page) {
  const wide = (page.viewportSize()?.width ?? 0) >= 1024;
  const button = wide ? page.getByRole('button', { name: 'More', exact: true }) : avatar(page);
  await page.getByRole('navigation', { name: 'Main' }).waitFor();
  if (await button.count()) await button.click();
}
