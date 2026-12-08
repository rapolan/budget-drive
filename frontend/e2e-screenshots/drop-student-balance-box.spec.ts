import { test, expect, type Page, type Browser } from '@playwright/test';

/**
 * feat/drop-student-balance-box (docs/ARCHITECTURE.md section 67): Drop
 * student, the Balance box, Refund credit, Credits to refund, the
 * Active/Dropped/Completed/Archived filter and the Archive waiting counts,
 * clicked through as owner and staff at desktop (1280) and phone (375).
 *
 * Runs against `npm run local-env` only (playwright.drop-student.config.ts,
 * docs/TESTING.md section 2.99), whose fake data includes Paige Prepaid
 * (dropped, $200 credit) and Owen Owes (dropped, still owes). Read-only
 * checks run first; the last test records a refund, a write-off and a drop.
 */

const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const PASSWORD = 'LocalTest123!'; // local-env fake logins
const OWNER = 'owner@example.com';
const STAFF = 'staff@example.com';
const SHOTS = process.env.E2E_SHOTS_DIR || 'e2e-screenshots/__screenshots__';

type Session = { token: string; tenantId: string };
const sessions: Record<string, Session> = {};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ request }) => {
  for (const email of [OWNER, STAFF]) {
    const res = await request.post(`${API}/auth/login`, { data: { email, password: PASSWORD } });
    expect(res.ok(), `${email} login`).toBeTruthy();
    const body = await res.json();
    sessions[email] = { token: body.data.token, tenantId: body.data.tenantId };
  }
});

async function openAs(browser: Browser, email: string, width: number, path: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width, height: width < 500 ? 812 : 900 } });
  const s = sessions[email];
  await context.addInitScript(
    ({ token, tenantId }) => {
      window.localStorage.setItem('auth_token', token);
      window.localStorage.setItem('tenant_id', tenantId);
      window.sessionStorage.clear();
    },
    s
  );
  const page = await context.newPage();
  await page.goto(path);
  return page;
}

const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/drop-${name}.png`, fullPage: true });

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1);
}

async function showDropped(page: Page) {
  const group = page.getByRole('group', { name: 'Student status' });
  await expect(group).toBeVisible();
  await group.getByRole('button', { name: /^Dropped/ }).click();
}

async function openStudent(page: Page, name: string) {
  await page.getByText(name, { exact: true }).first().click();
  // The Balance box lives on the Enrollments tab (fix/balance-placement).
  await page.getByRole('navigation', { name: 'Tabs' }).getByRole('button', { name: 'Enrollments' }).click();
  await expect(page.getByRole('region', { name: 'Balance' })).toBeVisible();
}

for (const width of [375, 1280]) {
  const vp = width === 375 ? 'phone' : 'desktop';

  test(`${vp} / owner: Students defaults to Active, Dropped shows both dropped students, Balance box states`, async ({ browser }) => {
    const page = await openAs(browser, OWNER, width, '/students');
    const group = page.getByRole('group', { name: 'Student status' });
    await expect(group.getByRole('button', { name: /^Active/ })).toBeVisible();
    // Default Active: the dropped students are not listed.
    await expect(page.getByText('Ava Mitchell', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Paige Prepaid', { exact: true })).toHaveCount(0);
    await noHorizontalScroll(page);
    await shot(page, `students-active-${vp}-owner`);

    await showDropped(page);
    await expect(page.getByText('Paige Prepaid', { exact: true }).first()).toBeVisible();
    await expect(page.getByText('Owen Owes', { exact: true }).first()).toBeVisible();
    await shot(page, `students-dropped-${vp}-owner`);

    await openStudent(page, 'Paige Prepaid');
    const box = page.getByRole('region', { name: 'Balance' });
    await expect(box).toContainText('You owe them $200.00 credit');
    await expect(box.getByRole('button', { name: 'Refund credit' })).toBeVisible();
    await expect(box.getByRole('button', { name: 'Write off' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Drop student' })).toHaveCount(0); // already dropped
    await shot(page, `balance-credit-${vp}-owner`);

    await box.getByRole('button', { name: 'Refund credit' }).click();
    const dialog = page.getByRole('heading', { name: 'Refund credit - Paige Prepaid' });
    await expect(dialog).toBeVisible();
    await expect(page.getByText('Refunding $200.00 of $200.00 credit')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Refund $200.00' })).toBeEnabled();
    await noHorizontalScroll(page);
    await shot(page, `refund-credit-dialog-${vp}-owner`);
    await page.getByRole('button', { name: 'Close the refund credit dialog' }).click();
    await expect(dialog).toHaveCount(0);
    await page.context().close();
  });

  test(`${vp} / owner: Payments Credits to refund menu, Archive waiting counts`, async ({ browser }) => {
    const page = await openAs(browser, OWNER, width, '/payments');
    await expect(page.getByRole('heading', { name: 'Credits to refund' })).toBeVisible();
    await page.getByRole('button', { name: 'More actions for Paige Prepaid' }).click();
    const menu = page.getByRole('menu');
    await expect(menu.getByRole('menuitem')).toHaveText(['Refund credit', 'Open student']);
    await noHorizontalScroll(page);
    await shot(page, `payments-credits-menu-${vp}-owner`);
    await page.keyboard.press('Escape');

    await page.goto('/archive');
    await expect(page.getByRole('link', { name: /waiting on a refund/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /waiting on an unpaid balance/ })).toBeVisible();
    await shot(page, `archive-waiting-${vp}-owner`);
    await page.context().close();
  });

  test(`${vp} / staff: Balance box has Record payment and History only; no Drop student; Credits menu is Open student only`, async ({ browser }) => {
    const page = await openAs(browser, STAFF, width, '/students');
    await showDropped(page);
    await openStudent(page, 'Owen Owes');
    const box = page.getByRole('region', { name: 'Balance' });
    await expect(box).toContainText(/Owes you \$/);
    await expect(box.getByRole('button')).toHaveText(['Record payment', 'History']);
    await expect(page.getByRole('button', { name: 'Drop student' })).toHaveCount(0);
    await shot(page, `balance-owes-${vp}-staff`);

    await page.goto('/payments');
    await page.getByRole('button', { name: 'More actions for Paige Prepaid' }).click();
    await expect(page.getByRole('menu').getByRole('menuitem')).toHaveText(['Open student']);
    await page.context().close();
  });
}

test('desktop / owner: refund the credit, write off the debt, drop an active student - nothing archives by itself', async ({ browser }) => {
  const page = await openAs(browser, OWNER, 1280, '/students');
  await showDropped(page);

  // Refund Paige's credit: settled, and she becomes Ready to Archive.
  await openStudent(page, 'Paige Prepaid');
  await page.getByRole('region', { name: 'Balance' }).getByRole('button', { name: 'Refund credit' }).click();
  await page.getByRole('button', { name: 'Refund $200.00' }).click();
  await expect(page.getByRole('region', { name: 'Balance' })).toContainText('Balance settled');
  await shot(page, 'balance-after-refund-desktop-owner');
  await page.keyboard.press('Escape');

  // Write off Owen's debt from the Balance box.
  await page.goto('/students');
  await showDropped(page);
  await openStudent(page, 'Owen Owes');
  const owenBox = page.getByRole('region', { name: 'Balance' });
  await owenBox.getByRole('button', { name: 'Write off' }).click();
  await page.getByLabel(/reason/i).last().selectOption('goodwill');
  await page.getByRole('button', { name: /^Write off \$/ }).click();
  await expect(owenBox).toContainText('Balance settled');
  await page.keyboard.press('Escape');

  // Archive now lists both as ready; nothing was archived automatically.
  await page.goto('/archive');
  await expect(page.getByText(/Dropped .* - Moved away - balance settled/).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /waiting on a refund/ })).toHaveCount(0);
  await shot(page, 'archive-ready-desktop-owner');

  // Drop an active student from the list menu: the dialog has the money line and no write-off / archive choice.
  await page.goto('/students');
  await page.getByRole('button', { name: 'More actions for Ava Mitchell' }).first().click();
  await page.getByRole('menuitem', { name: 'Drop student' }).click();
  await expect(page.getByRole('heading', { name: 'Drop Ava Mitchell' })).toBeVisible();
  await expect(page.getByText('Settle it any time from the Balance box.')).toBeVisible();
  await expect(page.getByText(/write off/i)).toHaveCount(0);
  await shot(page, 'drop-dialog-desktop-owner');
  await page.locator('#drop-reason').selectOption('moved_away');
  await page.getByRole('button', { name: 'Drop student' }).last().click();
  await expect(page.getByRole('heading', { name: 'Drop Ava Mitchell' })).toHaveCount(0);

  // Ava is now under Dropped, not archived.
  await showDropped(page);
  await expect(page.getByText('Ava Mitchell', { exact: true }).first()).toBeVisible();
  await shot(page, 'students-dropped-after-drop-desktop-owner');
  await page.context().close();
});
