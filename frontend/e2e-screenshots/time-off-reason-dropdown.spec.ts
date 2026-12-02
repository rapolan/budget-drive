import { test, expect, type Page, type BrowserContext } from '@playwright/test';

/**
 * fix/time-off-reason-dropdown (docs/ARCHITECTURE.md section 59): the Time
 * Off form's Reason is a dropdown of the exact codes the database accepts,
 * and saved time off shows the friendly label.
 *
 * Runs against a LOCAL stack on a throwaway, seeded database only (see
 * playwright.time-off-reason.config.ts / docs/TESTING.md section 2.88). Uses
 * the seed's fake admin; creates one time-off row per run.
 *
 * Screenshots: desktop 1280x800 and phone 390x844, light and dark -
 * the form with the dropdown open-state value "Choose a reason", then the
 * saved row showing "Vehicle maintenance".
 */

const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const ADMIN = { email: 'admin@budgetdrivingschool.com', password: 'AdminPassword123!' }; // seed data (fake)
const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
];
const THEMES = ['light', 'dark'];

type Session = { token: string; tenantId: string };
let session: Session;

test.beforeAll(async ({ request }) => {
  const res = await request.post(`${API}/auth/login`, { data: ADMIN });
  expect(res.ok(), 'seed admin login').toBeTruthy();
  const body = await res.json();
  session = { token: body.data.token, tenantId: body.data.tenantId };
});

async function openScheduling(context: BrowserContext, theme: string): Promise<Page> {
  await context.addInitScript(
    ({ token, tenantId, themeName }) => {
      window.localStorage.setItem('auth_token', token);
      window.localStorage.setItem('tenant_id', tenantId);
      window.localStorage.setItem('theme', themeName);
    },
    { token: session.token, tenantId: session.tenantId, themeName: theme }
  );
  const page = await context.newPage();
  await page.goto('/scheduling');
  const instructorSelect = page.locator('select').first();
  await expect(instructorSelect.locator('option')).not.toHaveCount(1); // instructors loaded
  await instructorSelect.selectOption({ index: 1 });
  await page.getByRole('button', { name: /Time Off/ }).click();
  return page;
}

const shot = (page: Page, name: string, viewport: string, theme: string) =>
  page.screenshot({ path: `e2e-screenshots/__screenshots__/time-off-reason-${name}-${viewport}-${theme}.png`, fullPage: true });

for (const viewport of VIEWPORTS) {
  for (const theme of THEMES) {
    test(`${viewport.name} / ${theme}: Reason dropdown, required choice, friendly label after saving`, async ({ browser }) => {
      const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
      const page = await openScheduling(context, theme);

      await page.getByRole('button', { name: '+ Request Time Off' }).click();
      const reason = page.getByLabel('Reason *');
      await expect(reason).toHaveJSProperty('tagName', 'SELECT');
      await expect(reason).toHaveValue('');
      await reason.scrollIntoViewIfNeeded(); // the page scrolls inside a panel, so bring the field into the shot
      await shot(page, 'form', viewport.name, theme);

      // Can't save without a reason: the browser blocks the submit.
      const dates = page.locator('form input[type="date"]');
      await dates.nth(0).fill('2099-09-01');
      await dates.nth(1).fill('2099-09-02');
      await page.getByRole('button', { name: 'Submit Request' }).click();
      expect(await reason.evaluate((el: HTMLSelectElement) => el.validity.valueMissing)).toBe(true);

      // Choose a friendly label; the saved row shows the same label.
      await reason.selectOption({ label: 'Vehicle maintenance' });
      await page.getByRole('button', { name: 'Submit Request' }).click();
      // Saving reloads the list (the table is briefly replaced by a loading
      // message) and then closes the form - wait for that to finish before
      // touching a row, or the row can be swapped out mid-action.
      await expect(page.getByRole('button', { name: '+ Request Time Off' })).toBeVisible();
      const savedCell = page.getByRole('cell', { name: 'Vehicle maintenance' }).first();
      await expect(savedCell).toBeVisible();
      await savedCell.scrollIntoViewIfNeeded();
      await shot(page, 'saved', viewport.name, theme);

      await context.close();
    });
  }
}
