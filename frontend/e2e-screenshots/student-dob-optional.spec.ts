import { test, expect, type Page, type APIRequestContext } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Screenshots student-dob-optional: creating a student via the admin form
 * with no date of birth at all (the form must accept this and never show
 * a "required" error), the resulting "Birth date missing" badge on the
 * Students list row, and the blocked-completion message shown when trying
 * to mark that same student's enrollment complete while their DOB is
 * still unknown.
 *
 * Creates its own self-contained fixture in beforeAll (direct API call,
 * same pattern as payment-reminder-only.spec.ts): one student with no
 * dateOfBirth at all. Leaves it behind in the dev DB by design, matching
 * this repo's other one-shot fixture-creating specs.
 *
 * Not a general E2E suite: no visual-regression assertions, just a
 * visible sanity check per screenshot. Requires both dev servers already
 * running (backend :4000, frontend :5173 - see docs/TESTING.md §1).
 */

async function setTheme(page: Page, theme: 'light' | 'dark') {
  await page.evaluate((t) => localStorage.setItem('theme', t), theme);
  await page.reload();
}

function tokenFromStorageState(): string {
  const state = JSON.parse(readFileSync('e2e-screenshots/.auth/admin.json', 'utf-8'));
  const origin = state.origins?.find((o: { origin: string }) => o.origin.includes('localhost'));
  const tokenEntry = origin?.localStorage?.find((e: { name: string }) => e.name === 'auth_token');
  if (!tokenEntry) throw new Error('Could not find auth_token in e2e-screenshots/.auth/admin.json - run the "setup" project first.');
  return tokenEntry.value;
}

async function api<T = unknown>(
  request: APIRequestContext,
  token: string,
  path: string,
  opts: { method?: 'GET' | 'POST' | 'PUT'; data?: unknown } = {}
): Promise<{ status: number; json: T }> {
  const resp = await request.fetch(`http://localhost:4000/api/v1${path}`, {
    method: opts.method ?? 'GET',
    headers: { Authorization: `Bearer ${token}` },
    data: opts.data,
  });
  return { status: resp.status(), json: await resp.json() };
}

let noDobStudentName: string;

test.beforeAll(async ({ request }) => {
  const token = tokenFromStorageState();
  const uniqueSuffix = Date.now();

  noDobStudentName = `DobOptionalDemo NoDob${uniqueSuffix}`;
  const resp = await api(request, token, '/students', {
    method: 'POST',
    data: {
      fullName: noDobStudentName,
      phone: '(555) 000-0500',
      address: '1 Demo St',
      city: 'Demo City',
      state: 'CA',
      zipCode: '90001',
      // dateOfBirth deliberately omitted - the whole point of this fixture.
    },
  });
  if (resp.status !== 201) {
    throw new Error(`Failed to create no-DOB demo student: ${resp.status} ${JSON.stringify(resp.json)}`);
  }
});

test('creating a student with no date of birth succeeds - no "required" error anywhere on the form', async ({ page }) => {
  await page.goto('/students');
  await page.waitForTimeout(500);

  await page.getByRole('button', { name: /add student/i }).click();
  await page.getByText('New Student', { exact: true }).waitFor({ state: 'visible' });

  const uniqueSuffix = Date.now();
  await page.locator('input[name="student_firstname_input"]').fill('DobOptionalLive');
  await page.locator('input[name="student_lastname_input"]').fill(`${uniqueSuffix}`);
  await page.locator('input[name="student_phone_input"]').fill('(555) 000-0600');

  // Date of Birth left completely blank - submit anyway.
  await page.getByRole('button', { name: /^create student$/i }).click();

  await expect(page.getByText(/date of birth is required/i)).toHaveCount(0);
  await page.getByText(/student added/i).waitFor({ state: 'visible', timeout: 10000 });
});

for (const theme of ['light', 'dark'] as const) {
  test(`Students list shows a "Birth date missing" badge on a student with no DOB on file (${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto('/students');
    await setTheme(page, theme);
    await page.waitForTimeout(500);

    // The search box (2+ characters) overlays a separate, unified
    // cross-type results view (students AND guardians) that intentionally
    // renders only what GET /search/people returns - a lighter shape with
    // no attention-flag data at all (see UnifiedSearchResults.tsx's own
    // doc comment). The "Needs Attention" filter instead narrows the REAL
    // list (table/cards, where renderAttentionFlags actually renders),
    // which is where this badge is meant to be found.
    await page.getByRole('button', { name: /^needs attention/i }).click();
    await page.waitForTimeout(800);

    const studentRow = page.getByText(noDobStudentName).first();
    await studentRow.waitFor({ state: 'visible', timeout: 15000 });
    await studentRow.locator('xpath=ancestor::*[self::tr or @role="button"][1]').getByText('Birth date missing').waitFor({ state: 'visible' });

    await studentRow.scrollIntoViewIfNeeded();
    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/student-dob-optional-badge-${theme}.png`,
      fullPage: false,
    });

    await context.close();
  });

  test(`Marking a DOB-less student's enrollment complete shows the "add date of birth" message, not a generic error (${theme})`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto('/students');
    await setTheme(page, theme);
    await page.waitForTimeout(500);

    await page.getByPlaceholder(/search students and guardians/i).fill(noDobStudentName);
    await page.waitForTimeout(800);
    await page.getByText(noDobStudentName).first().click();
    await page.waitForTimeout(500);

    await page.getByRole('button', { name: /^enrollments$/i }).click();
    await page.getByText(/^driver training$/i).first().waitFor({ state: 'visible' });

    await page.getByRole('button', { name: /mark complete/i }).click();
    await page.getByRole('button', { name: /confirm complete/i }).click();

    await page.getByText(/add this student's date of birth to continue/i).waitFor({ state: 'visible', timeout: 10000 });

    await page.screenshot({
      path: `e2e-screenshots/__screenshots__/student-dob-optional-blocked-completion-${theme}.png`,
      fullPage: false,
    });

    await context.close();
  });
}
