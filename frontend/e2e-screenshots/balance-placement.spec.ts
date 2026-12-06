import { test, expect, type Page, type Browser } from '@playwright/test';

/**
 * fix/balance-placement (docs/ARCHITECTURE.md section 67): the record
 * header's status chip and Balance chip, the Balance box on the Enrollments
 * tab, "Paid ahead" wording for an active student, and Credits to refund
 * leaving active students out. Owner and staff, phone (375) and desktop
 * (1280).
 *
 * Runs against `npm run local-env` only (playwright.balance-placement.config.ts,
 * docs/TESTING.md section 2.100). Uses its fake data: Paige Prepaid (dropped,
 * $200 credit), Owen Owes (dropped, owes) and Nora Quinn (active, paid $75
 * ahead). Read-only.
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
  await context.addInitScript(
    ({ token, tenantId }) => {
      window.localStorage.setItem('auth_token', token);
      window.localStorage.setItem('tenant_id', tenantId);
      window.sessionStorage.clear();
    },
    sessions[email]
  );
  const page = await context.newPage();
  await page.goto(path);
  return page;
}

const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/balance-${name}.png`, fullPage: false });

async function noHorizontalScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, 'no sideways scrolling').toBeLessThanOrEqual(1);
}

/** The header chips are fully on screen and never under a header button. */
async function chipsClearOfHeaderButtons(page: Page) {
  const chips = [page.getByTestId('lifecycle-status-chip'), page.getByTestId('balance-chip')];
  const buttons = [
    page.getByRole('button', { name: /^(Book|Book Lesson)$/ }),
    page.getByRole('button', { name: 'Drop student' }),
    page.getByRole('button', { name: 'Close modal' }),
  ];
  const width = page.viewportSize()!.width;
  for (const chip of chips) {
    if ((await chip.count()) === 0) continue;
    const c = (await chip.boundingBox())!;
    expect(c.x, 'chip starts on screen').toBeGreaterThanOrEqual(0);
    expect(c.x + c.width, 'chip ends on screen').toBeLessThanOrEqual(width);
    for (const button of buttons) {
      if ((await button.count()) === 0) continue;
      const b = (await button.first().boundingBox())!;
      const overlaps = c.x < b.x + b.width && b.x < c.x + c.width && c.y < b.y + b.height && b.y < c.y + c.height;
      expect(overlaps, 'chip overlaps a header button').toBe(false);
    }
  }
}

async function showStatus(page: Page, label: 'Active' | 'Dropped') {
  const group = page.getByRole('group', { name: 'Student status' });
  await expect(group).toBeVisible();
  await group.getByRole('button', { name: new RegExp(`^${label}`) }).click();
}

async function openStudent(page: Page, name: string) {
  await page.getByText(name, { exact: true }).first().click();
  await expect(page.getByRole('heading', { name })).toBeVisible();
}

const tabs = (page: Page) => page.getByRole('navigation', { name: 'Tabs' });

async function chipOpensBalanceBox(page: Page, chipName: RegExp) {
  // Details tab: student info only, no Balance box.
  await expect(page.getByRole('region', { name: 'Balance' })).toHaveCount(0);
  await page.getByRole('button', { name: chipName }).click();
  const box = page.getByRole('region', { name: 'Balance' });
  await expect(box).toBeFocused();
  await expect(box).toBeInViewport();
  return box;
}

for (const width of [375, 1280]) {
  const vp = width === 375 ? 'phone' : 'desktop';

  test(`${vp} / owner: Paige (dropped, credit) - chips on every tab, chip opens the Balance box`, async ({ browser }) => {
    const page = await openAs(browser, OWNER, width, '/students');
    await showStatus(page, 'Dropped');
    await openStudent(page, 'Paige Prepaid');
    await expect(page.getByTestId('lifecycle-status-chip')).toHaveText('Dropped');
    const chip = page.getByRole('button', { name: 'Balance: credit $200.00 to refund, open balance' });
    await expect(chip).toHaveText('Credit $200.00');
    await chipsClearOfHeaderButtons(page);
    await noHorizontalScroll(page);
    await shot(page, `header-paige-${vp}-owner`);

    for (const tab of ['Progress', 'History', 'Details']) {
      await tabs(page).getByRole('button', { name: tab }).click();
      await expect(page.getByTestId('lifecycle-status-chip')).toHaveText('Dropped');
      await expect(chip).toBeVisible();
    }

    const box = await chipOpensBalanceBox(page, /^Balance: credit \$200\.00/);
    await expect(box).toContainText('You owe them $200.00 credit');
    await expect(box.getByRole('button', { name: 'Refund credit' })).toBeVisible();
    await shot(page, `box-paige-${vp}-owner`);
    await page.context().close();
  });

  test(`${vp} / owner: Owen (dropped, owes) and Nora (active, paid ahead)`, async ({ browser }) => {
    const page = await openAs(browser, OWNER, width, '/students');
    await showStatus(page, 'Dropped');
    await openStudent(page, 'Owen Owes');
    await expect(page.getByRole('button', { name: /^Balance: owes \$/ })).toHaveText(/^Owes \$/);
    const owenBox = await chipOpensBalanceBox(page, /^Balance: owes \$/);
    await expect(owenBox).toContainText(/Owes you \$/);
    await expect(owenBox.getByRole('button', { name: 'Write off' })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.goto('/students');
    await showStatus(page, 'Active');
    await openStudent(page, 'Nora Quinn');
    await expect(page.getByTestId('lifecycle-status-chip')).toHaveText('Active');
    const chip = page.getByRole('button', { name: 'Balance: paid ahead $75.00, open balance' });
    await expect(chip).toHaveText('Paid ahead $75.00');
    // Nora is active, so the header also has Drop student: the tightest header.
    await expect(page.getByRole('button', { name: 'Drop student' })).toBeVisible();
    await chipsClearOfHeaderButtons(page);
    await shot(page, `header-nora-${vp}-owner`);
    const box = await chipOpensBalanceBox(page, /^Balance: paid ahead/);
    await expect(box).toContainText('Paid ahead $75.00');
    await expect(box).not.toContainText('You owe them');
    await expect(box.getByRole('button', { name: 'Refund credit' })).toBeVisible();
    await noHorizontalScroll(page);
    await shot(page, `box-nora-${vp}-owner`);
    await page.context().close();
  });

  test(`${vp} / owner: Credits to refund lists dropped/completed students, never active ones`, async ({ browser }) => {
    const page = await openAs(browser, OWNER, width, '/payments');
    const heading = page.getByRole('heading', { name: 'Credits to refund' });
    await expect(heading).toBeVisible();
    const list = heading.locator('xpath=..');
    await expect(list.getByText('Paige Prepaid', { exact: true })).toBeVisible();
    await expect(list.getByText(/^Active - /)).toHaveCount(0);
    await expect(list.getByText('Nora Quinn', { exact: true })).toHaveCount(0);
    await list.scrollIntoViewIfNeeded();
    await shot(page, `credits-list-${vp}-owner`);
    await page.context().close();
  });

  test(`${vp} / staff: chips show; the box has Record payment and History only`, async ({ browser }) => {
    const page = await openAs(browser, STAFF, width, '/students');
    await showStatus(page, 'Dropped');
    await openStudent(page, 'Paige Prepaid');
    await expect(page.getByTestId('lifecycle-status-chip')).toHaveText('Dropped');
    const box = await chipOpensBalanceBox(page, /^Balance: credit \$200\.00/);
    await expect(box.getByRole('button')).toHaveText(['Record payment', 'History']);
    await noHorizontalScroll(page);
    await shot(page, `box-paige-${vp}-staff`);
    await page.context().close();
  });
}
