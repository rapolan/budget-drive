import { test, expect, request as playwrightRequest, type BrowserContext, type Page } from '@playwright/test';
import { accountItem, accountPanel, avatar } from './frame';

/**
 * Live walkthrough + screenshots for user-profile-names: the real
 * identity and avatar menu, the My profile page, the "add your name" banner,
 * the accept-invite name field, and the Team page labels - in light and dark
 * mode, at desktop and phone width.
 *
 * FAKE USERS ONLY, created through the API against a LOCAL scratch database:
 * a seeded admin invites a named staff member (accepts with a name) and a
 * nameless instructor (accepts the "old link" way, password only), plus one
 * invite left pending. Run against a local stack only - see
 * npx playwright test user-profile-names and docs/TESTING.md section 2.81.
 */

const API = process.env.E2E_API_URL || 'http://127.0.0.1:4100/api/v1';
const ADMIN_EMAIL = 'admin@example.com';
const ADMIN_PASSWORD = 'AdminPassword123!';
const PASSWORD = 'Fake-Password-123!';
const STAMP = Date.now();

const NAMED_STAFF = { email: `staff-${STAMP}@example.com`, name: "Siobhán O'Neil" };
const NAMELESS_INSTRUCTOR = { email: `instructor-${STAMP}@example.com` };
const PENDING = { email: `pending-${STAMP}@example.com` };

interface Session {
  token: string;
  tenantId: string;
}

let admin: Session;
let staff: Session;
let instructor: Session;
let pendingInviteToken: string;

async function login(api: Awaited<ReturnType<typeof playwrightRequest.newContext>>, email: string, password: string): Promise<Session> {
  const res = await api.post(`${API}/auth/login`, { data: { email, password } });
  expect(res.ok(), `login ${email}`).toBe(true);
  const body = await res.json();
  return { token: body.data.token, tenantId: body.data.tenantId };
}

async function invite(
  api: Awaited<ReturnType<typeof playwrightRequest.newContext>>,
  adminToken: string,
  email: string,
  role: string
): Promise<string> {
  const res = await api.post(`${API}/users/invite`, {
    data: { email, role },
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  expect(res.ok(), `invite ${email}`).toBe(true);
  const link: string = (await res.json()).data.inviteLink;
  return new URL(link).searchParams.get('token') as string;
}

test.beforeAll(async () => {
  const api = await playwrightRequest.newContext();
  admin = await login(api, ADMIN_EMAIL, ADMIN_PASSWORD);

  const staffToken = await invite(api, admin.token, NAMED_STAFF.email, 'staff');
  const accepted = await api.post(`${API}/auth/accept-invite`, {
    data: { token: staffToken, password: PASSWORD, fullName: NAMED_STAFF.name },
  });
  expect(accepted.ok()).toBe(true);

  const instructorToken = await invite(api, admin.token, NAMELESS_INSTRUCTOR.email, 'instructor');
  // The old link: no name sent, exactly what an older cached accept-invite page does.
  const acceptedOld = await api.post(`${API}/auth/accept-invite`, { data: { token: instructorToken, password: PASSWORD } });
  expect(acceptedOld.ok()).toBe(true);

  pendingInviteToken = await invite(api, admin.token, PENDING.email, 'staff');

  staff = await login(api, NAMED_STAFF.email, PASSWORD);
  instructor = await login(api, NAMELESS_INSTRUCTOR.email, PASSWORD);
  await api.dispose();
});

const VIEWPORTS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'phone', width: 390, height: 844 },
] as const;
const THEMES = ['light', 'dark'] as const;

async function openAs(context: BrowserContext, session: Session | null, theme: string): Promise<Page> {
  await context.addInitScript(
    ({ token, tenantId }) => {
      if (token) {
        window.localStorage.setItem('auth_token', token);
        window.localStorage.setItem('tenant_id', tenantId);
      }
    },
    { token: session?.token ?? '', tenantId: session?.tenantId ?? '' }
  );
  const page = await context.newPage();
  await page.emulateMedia({ colorScheme: theme as 'light' | 'dark' });
  return page;
}

const shot = (page: Page, name: string, viewport: string, theme: string) =>
  page.screenshot({ path: `e2e-screenshots/__screenshots__/user-profile-names-${name}-${viewport}-${theme}.png` });

for (const viewport of VIEWPORTS) {
  for (const theme of THEMES) {
    test.describe(`${viewport.name} / ${theme}`, () => {
      test.use({ viewport: { width: viewport.width, height: viewport.height } });

      test('the avatar shows initials; its menu the real name, My profile and Log out', async ({ context }) => {
        const page = await openAs(context, staff, theme);
        await page.goto('/profile');

        await expect(avatar(page)).toHaveText('SO');
        await expect(page.getByText('Admin User')).toHaveCount(0);

        await avatar(page).click();
        const menu = accountPanel(page);
        await expect(menu.getByText(NAMED_STAFF.email)).toBeVisible();
        await expect(accountItem(page, 'My profile')).toBeVisible();
        await expect(accountItem(page, 'Log out')).toBeVisible();
        await expect(menu.getByText(NAMED_STAFF.name)).toBeVisible();
        await shot(page, 'menu', viewport.name, theme);
      });

      test('My profile: edit name and phone, save, and the avatar updates at once', async ({ context }) => {
        const page = await openAs(context, staff, theme);
        await page.goto('/profile');

        await expect(page.getByLabel('Full name')).toHaveValue(NAMED_STAFF.name);
        await expect(page.getByText('Staff', { exact: true })).toBeVisible();
        await page.getByLabel('Phone').fill('(619) 555-0142');
        await page.getByRole('button', { name: 'Save changes' }).click();
        await expect(page.getByText('Profile saved.')).toBeVisible();
        await shot(page, 'profile', viewport.name, theme);

        // The avatar follows the saved name without a reload.
        await page.getByLabel('Full name').fill('Ana María Núñez');
        await page.getByRole('button', { name: 'Save changes' }).click();
        await expect(avatar(page)).toHaveText('AN');

        // restore so every run starts from the same state
        await page.getByLabel('Full name').fill(NAMED_STAFF.name);
        await page.getByRole('button', { name: 'Save changes' }).click();
        await expect(avatar(page)).toHaveText('SO');
      });

      test('a signed-in user with no name sees the banner and an email-letter avatar (instructor layout)', async ({ context }) => {
        const page = await openAs(context, instructor, theme);
        await page.goto('/my/today');

        await expect(page.getByText('Add your name so your team can recognize you.')).toBeVisible();
        await expect(avatar(page)).toHaveText('I');
        await expect(page.getByText('Admin User')).toHaveCount(0);
        await shot(page, 'banner-instructor', viewport.name, theme);

        await page.getByRole('link', { name: /go to my profile/i }).click();
        // Their own profile page, with the window for the name open (§112).
        await expect(page).toHaveURL(/\/my\/profile/);
        await expect(page.getByRole('dialog')).toBeVisible();
      });

      test('accept-invite asks for a full name', async ({ context }) => {
        const page = await openAs(context, null, theme);
        await page.goto(`/accept-invite?token=${pendingInviteToken}`);

        await expect(page.getByLabel('Your full name')).toBeVisible();
        await expect(page.getByText(PENDING.email)).toBeVisible();
        await shot(page, 'accept-invite', viewport.name, theme);
      });

      test('Team page labels: invited, name not set, and a named member', async ({ context }) => {
        const page = await openAs(context, admin, theme);
        await page.goto('/settings');
        await page.getByRole('button', { name: /^team$/i }).click();

        await expect(page.getByText('Invited, not signed up yet').first()).toBeVisible();
        await expect(page.getByText('Name not set').first()).toBeVisible();
        await expect(page.getByText(NAMED_STAFF.name).first()).toBeVisible();
        await expect(page.getByText('Pending User')).toHaveCount(0);
        await shot(page, 'team', viewport.name, theme);
      });
    });
  }
}
