import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { InstructorMyProfilePage } from './MyProfile';
import { calendarFeedApi, googleCalendarApi, instructorsApi } from '@/api';
import { authApi } from '@/api/auth';
import type { GoogleCalendarStatus } from '@/api/googleCalendar';
import type { Instructor } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    instructorsApi: { getMe: vi.fn() },
    calendarFeedApi: { getStatus: vi.fn(), setup: vi.fn(), regenerate: vi.fn() },
    googleCalendarApi: { getStatus: vi.fn(), getConsentUrl: vi.fn(), disconnect: vi.fn(), resync: vi.fn() },
  };
});
vi.mock('@/api/auth', () => ({ authApi: { updateProfile: vi.fn(), changePassword: vi.fn() } }));

const ID = 'instructor-self-1';
const auth = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  logout: vi.fn(async () => {}),
  refreshUser: vi.fn(async () => {}),
}));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => auth }));
const tenant = vi.hoisted(() => ({
  tenantNow: { today: '2026-12-30', currentTime: '10:00', timezone: 'America/Los_Angeles' } as { today: string; currentTime: string; timezone: string } | null,
  settings: { businessName: 'Sunrise Driving School' }, tenant: null,
}));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => tenant }));

const record = (more: Partial<Instructor> = {}): Instructor =>
  ({
    id: ID, tenantId: 't', fullName: 'Marcus Webb', email: 'marcus.webb@example.com', phone: '5552345678', employmentType: 'w2_employee', hireDate: new Date('2026-01-01'),
    status: 'active', instructorLicenseNumber: 'INST-001', instructorLicenseExpiration: '2028-02-03T00:00:00.000Z', isDeTeacher: false, ...more,
  }) as unknown as Instructor;
const google = (more: Partial<GoogleCalendarStatus> = {}): GoogleCalendarStatus => ({ connected: false, lastSyncAt: null, lastSyncError: null, reconnectRequired: false, ...more });

const LINK = 'https://api.example.com/api/v1/calendar-feed/private-token-123.ics';
const getMe = vi.mocked(instructorsApi.getMe);
const feed = vi.mocked(calendarFeedApi);
const goog = vi.mocked(googleCalendarApi);

const Where = () => {
  const { pathname, search, hash } = useLocation();
  const navigate = useNavigate();
  return <><output data-testid="where">{pathname + search + hash}</output><button onClick={() => navigate(-1)}>browser back</button></>;
};
function open(at = '/my/profile') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/my/today', at]} initialIndex={1}><main><InstructorMyProfilePage /></main><Where /></MemoryRouter>
    </QueryClientProvider>
  );
}
const where = () => screen.getByTestId('where').textContent;
const row = (name: RegExp) => screen.findByRole('button', { name });
const dialog = (name: string) => screen.findByRole('dialog', { name });

let user = userEvent.setup();
const logged = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  user = userEvent.setup();
  auth.user = { id: 'u-1', email: 'marcus.webb@example.com', fullName: 'Marcus W', phone: '555-000-1111', role: 'instructor', instructorId: ID };
  tenant.tenantNow = { today: '2026-12-30', currentTime: '10:00', timezone: 'America/Los_Angeles' };
  getMe.mockResolvedValue({ success: true, data: record() });
  goog.getStatus.mockResolvedValue(google());
  feed.getStatus.mockResolvedValue({ hasCalendarFeed: false, feedUrl: null });
  vi.mocked(authApi.updateProfile).mockResolvedValue({ success: true } as never);
  vi.mocked(authApi.changePassword).mockResolvedValue({ success: true } as never);
  for (const how of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, how).mockImplementation(logged);
});
afterEach(() => {
  cleanup();
  // Whatever is written there never has the link or a password in it.
  expect(JSON.stringify(logged.mock.calls)).not.toMatch(/private-token|old-secret|new-secret/);
  vi.restoreAllMocks();
});

describe('Profile: the school\'s record', () => {
  it('initials, name, phone, email, address, and who changes it; read from /instructors/me alone', async () => {
    getMe.mockResolvedValue({ success: true, data: record({ addressLine1: '1 Test Way', city: 'Los Angeles', state: 'CA', zipCode: '90001' }) });
    open();
    const card = await screen.findByRole('region', { name: 'Your record at the school' });
    expect(card).toHaveTextContent('MWMarcus Webb(555) 234-5678marcus.webb@example.com1 Test Way, Los Angeles, CA, 90001Something wrong? Ask the office to change it.');
    expect(getMe).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toBeInTheDocument();
    expect(within(card).queryAllByRole('textbox')).toEqual([]);
  });

  it('no address: nothing about one', async () => {
    getMe.mockResolvedValue({ success: true, data: record({ state: 'CA' }) });
    open();
    expect((await screen.findByRole('region', { name: 'Your record at the school' })).textContent).not.toMatch(/CA|address/i);
  });

  it('loading, and a failure: Try again, and the settings are there', async () => {
    getMe.mockRejectedValueOnce(new Error('500'));
    open();
    expect(screen.getByRole('status', { name: 'Loading your profile' })).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent("Your record didn't load.");
    expect(screen.getByRole('button', { name: 'Name and password' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Marcus Webb')).toBeInTheDocument();
  });

  it('a sign-in without a record can still change its password, look, and sign out', async () => {
    auth.user = { ...auth.user, instructorId: null };
    open();
    expect(screen.getByText('Your sign-in has no instructor record. Ask the office.')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(getMe).not.toHaveBeenCalled();
    expect(goog.getStatus).not.toHaveBeenCalled();
  });
});

describe('License and credential', () => {
  const card = (name: string) => screen.findByRole('region', { name });
  it.each([
    ['valid', 'INST-001', '2028-02-03', 'INST-001Expires Feb 3, 2028', null],
    ['the last day that is not "soon"', 'INST-001', '2027-01-30', 'INST-001Expires Jan 30, 2027', null],
    ['soon', 'INST-001', '2027-01-19', 'INST-001Expires Jan 19, 2027, in 20 days', 'warning'],
    ['tomorrow', 'INST-001', '2026-12-31', 'INST-001Expires Dec 31, 2026, tomorrow', 'warning'],
    ['today', 'INST-001', '2026-12-30', 'INST-001Expires Dec 30, 2026, today', 'warning'],
    ['expired', 'INST-001', '2026-12-29', 'INST-001Expired Dec 29, 2026', 'danger'],
    ['without a date', 'INST-001', null, 'INST-001Expiry date not on file', 'danger'],
    ['without a number', null, '2028-02-03', 'Number not on file' + 'Expires Feb 3, 2028', 'danger'],
    ['missing', null, null, 'Not on file', 'danger'],
  ])('%s', async (_name, number, date, said, color) => {
    getMe.mockResolvedValue({
      success: true,
      data: record({ instructorLicenseNumber: number, instructorLicenseExpiration: date, isDeTeacher: true, deCredentialNumber: number, deCredentialExpiration: date } as never),
    });
    open();
    for (const title of ['Instructor license', 'Driver education credential']) {
      const it = await card(title);
      expect(it).toHaveTextContent(title + said);
      for (const tone of ['warning', 'danger']) expect(it.innerHTML.includes(`text-status-${tone}`) || it.className.includes(tone)).toBe(tone === color);
    }
  });

  it('the credential only for those who teach driver education', async () => {
    getMe.mockResolvedValue({ success: true, data: record({ deCredentialNumber: 'X' } as never) });
    open();
    await card('Instructor license');
    expect(screen.queryByText(/credential/i)).toBeNull();
  });

  it("without the school's day the date is there, and nothing about being valid", async () => {
    tenant.tenantNow = null;
    open();
    expect(await card('Instructor license')).toHaveTextContent('INST-001Expiry date Feb 3, 2028');
  });
});

describe('Google Calendar', () => {
  it('not connected: says what it does, and Connect goes to Google', async () => {
    goog.getConsentUrl.mockResolvedValue('https://accounts.google.com/consent');
    open();
    await user.click(await row(/^Google Calendar, Lessons appear in your calendar, Connect$/));
    const at = await dialog('Google Calendar');
    expect(at).toHaveTextContent(/create a "Driving Lessons" calendar/);
    expect(at).toHaveTextContent(/always the source of truth.*will be overwritten/);
    expect(within(at).queryByRole('button', { name: 'Disconnect' })).toBeNull();
    const real = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { href: '' } });
    await user.click(within(at).getByRole('button', { name: 'Connect Google Calendar' }));
    await waitFor(() => expect(window.location.href).toBe('https://accounts.google.com/consent'));
    Object.defineProperty(window, 'location', { configurable: true, value: real });
    expect(goog.getConsentUrl).toHaveBeenCalledWith(ID);
  });

  it('a connection that cannot be started says so', async () => {
    goog.getConsentUrl.mockRejectedValue({ response: { status: 503, data: { error: 'Google Calendar is not set up here' } } });
    open();
    await user.click(await row(/^Google Calendar.*Connect$/));
    await user.click(await screen.findByRole('button', { name: 'Connect Google Calendar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Google Calendar is not set up here');
  });

  it('connected: the last sync, Resync now and Disconnect, which asks first', async () => {
    goog.getStatus.mockResolvedValue(google({ connected: true, lastSyncAt: new Date(Date.now() - 5 * 60000 - 2000).toISOString() }));
    goog.resync.mockResolvedValue(undefined);
    goog.disconnect.mockResolvedValue(undefined);
    open();
    await user.click(await row(/^Google Calendar, Connected. Last sync 5 minutes ago$/));
    const at = await dialog('Google Calendar');
    expect(at).toHaveTextContent('Connected to your "Driving Lessons" calendar in GoogleLast sync 5 minutes ago');
    await user.click(within(at).getByRole('button', { name: 'Resync now' }));
    expect(await screen.findByText('Resync complete.')).toBeInTheDocument();
    expect(goog.resync).toHaveBeenCalledWith(ID);

    await user.click(within(at).getByRole('button', { name: 'Disconnect' }));
    const ask = await dialog('Disconnect Google Calendar?');
    await user.click(within(ask).getByRole('button', { name: 'Keep it' }));
    expect(goog.disconnect).not.toHaveBeenCalled();
    await user.click(within(at).getByRole('button', { name: 'Disconnect' }));
    goog.getStatus.mockResolvedValue(google());
    await user.click(within(await dialog('Disconnect Google Calendar?')).getByRole('button', { name: 'Disconnect' }));
    await waitFor(() => expect(goog.disconnect).toHaveBeenCalledWith(ID));
    await row(/Connect$/);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('never synced yet: no time is made up', async () => {
    goog.getStatus.mockResolvedValue(google({ connected: true }));
    open();
    await row(/^Google Calendar, Connected$/);
  });

  it('a failed sync, and what to do', async () => {
    goog.getStatus.mockResolvedValue(google({ connected: true, lastSyncError: 'internal words' }));
    open();
    await user.click(await row(/The last sync failed for one or more lessons$/));
    const at = await dialog('Google Calendar');
    expect(at).toHaveTextContent(/retried automatically only if it changes again. Use "Resync now"/);
    expect(document.body.textContent).not.toContain('internal words');
    // A resync that failed again is answered like one that worked: not "complete".
    goog.getStatus.mockResolvedValue(google({ connected: true, lastSyncAt: new Date().toISOString(), lastSyncError: 'internal words' }));
    goog.resync.mockResolvedValue(undefined);
    await user.click(within(at).getByRole('button', { name: 'Resync now' }));
    expect(await within(at).findByText('Last try just now')).toBeInTheDocument();
    expect(screen.queryByText('Resync complete.')).toBeNull();
  });

  it('access gone: Reconnect, and Disconnect as before', async () => {
    goog.getStatus.mockResolvedValue(google({ connected: true, reconnectRequired: true, lastSyncError: 'reconnect_required' }));
    open();
    await user.click(await row(/Access was revoked or expired, Reconnect$/));
    const at = await dialog('Google Calendar');
    expect(within(at).getByRole('button', { name: 'Reconnect' })).toBeInTheDocument();
    expect(within(at).getByRole('button', { name: 'Disconnect' })).toBeInTheDocument();
    expect(within(at).queryByRole('button', { name: 'Resync now' })).toBeNull();
  });

  it('not known: neither "connected" nor "Connect"', async () => {
    goog.getStatus.mockRejectedValue(new Error('500'));
    open();
    await user.click(await row(/^Google Calendar, Couldn't check this now$/));
    const at = await dialog('Google Calendar');
    goog.getStatus.mockResolvedValue(google({ connected: true }));
    await user.click(within(at).getByRole('button', { name: 'Try again' }));
    await within(at).findByRole('button', { name: 'Resync now' });
  });

  it.each([
    ['connected', google({ connected: true }), 'Google Calendar is connected.'],
    ['denied', google(), 'Google sign-in was cancelled. Your lessons are not being synced to Google Calendar.'],
    ['error', google(), 'Something went wrong connecting your Google Calendar. Please try again.'],
  ])('back from Google (%s): says how it went, and the address is clean', async (result, status, said) => {
    goog.getStatus.mockResolvedValue(status);
    open(`/my/profile?googleCalendar=${result}`);
    expect(await screen.findByText(said)).toBeInTheDocument();
    await waitFor(() => expect(where()).toBe('/my/profile'));
    expect(screen.getByText(said)).toBeInTheDocument();
  });

  it('an old address with "connected" proves nothing', async () => {
    open('/my/profile?googleCalendar=connected');
    await row(/Connect$/);
    expect(screen.queryByText('Google Calendar is connected.')).toBeNull();
  });
});

describe('Other calendar apps', () => {
  const page = () => document.documentElement.outerHTML + [...document.querySelectorAll('input')].map((i) => i.value).join();

  it('no link yet: makes one', async () => {
    feed.setup.mockResolvedValue({ feedUrl: LINK });
    open();
    await user.click(await row(/^Other calendar apps, Apple Calendar, Outlook$/));
    const at = await dialog('Other calendar apps');
    expect(at).toHaveTextContent("You don't have a link yet.");
    feed.getStatus.mockResolvedValue({ hasCalendarFeed: true, feedUrl: LINK });
    await user.click(within(at).getByRole('button', { name: 'Make my link' }));
    expect(await within(at).findByLabelText('Your private link')).toHaveValue(LINK);
    expect(feed.setup).toHaveBeenCalledWith(ID);
  });

  it('the link is in the window only: not on the page, in an address or in a link', async () => {
    feed.getStatus.mockResolvedValue({ hasCalendarFeed: true, feedUrl: LINK });
    open();
    const opener = await row(/^Other calendar apps, On. Apple Calendar, Outlook$/);
    expect(page()).not.toContain('private-token');
    await user.click(opener);
    expect(await screen.findByLabelText('Your private link')).toHaveValue(LINK);
    expect([...document.querySelectorAll('[href], [src]')].filter((e) => e.outerHTML.includes('private-token'))).toEqual([]);
    expect(where()).toBe('/my/profile');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(page()).not.toContain('private-token'));
    expect(opener).toHaveFocus();
  });

  it('copies it; and when the browser refuses, selects it', async () => {
    feed.getStatus.mockResolvedValue({ hasCalendarFeed: true, feedUrl: LINK });
    open();
    await user.click(await row(/^Other calendar apps/));
    const at = await dialog('Other calendar apps');
    await user.click(within(at).getByRole('button', { name: 'Copy link' }));
    expect(await within(at).findByRole('button', { name: 'Copied' })).toBeInTheDocument();
    expect(await navigator.clipboard.readText()).toBe(LINK);
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error(LINK));
    await user.click(within(at).getByRole('button', { name: 'Copied' }));
    expect(await within(at).findByText(/copy it by hand/)).toBeInTheDocument();
    const input = within(at).getByLabelText('Your private link') as HTMLInputElement;
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, LINK.length]);
  });

  it('a new link asks first, and then says to subscribe again', async () => {
    feed.getStatus.mockResolvedValue({ hasCalendarFeed: true, feedUrl: LINK });
    feed.regenerate.mockResolvedValue({ feedUrl: `${LINK}-2` });
    open();
    await user.click(await row(/^Other calendar apps/));
    await user.click(await screen.findByRole('button', { name: 'Make a new link' }));
    const ask = await dialog('Make a new link?');
    expect(ask).toHaveTextContent('The link you have now stops working.');
    expect(feed.regenerate).not.toHaveBeenCalled();
    feed.getStatus.mockResolvedValue({ hasCalendarFeed: true, feedUrl: `${LINK}-2` });
    await user.click(within(ask).getByRole('button', { name: 'Make a new link' }));
    await screen.findByText(/Subscribe again with it/);
    expect(screen.getByLabelText('Your private link')).toHaveValue(`${LINK}-2`);
    expect(feed.regenerate).toHaveBeenCalledWith(ID);
  });

  it('has the instructions for the three apps, and how often they refresh', async () => {
    feed.getStatus.mockResolvedValue({ hasCalendarFeed: true, feedUrl: LINK });
    open();
    await user.click(await row(/^Other calendar apps/));
    await user.click(await screen.findByRole('button', { name: 'Show setup instructions' }));
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['Google Calendar', 'Apple Calendar', 'Microsoft Outlook']);
    expect(screen.getByText(/every 15-60 minutes/)).toBeInTheDocument();
  });

  it('not known, and a refusal', async () => {
    feed.getStatus.mockRejectedValueOnce(new Error('500'));
    feed.setup.mockRejectedValue(new Error('500'));
    open();
    await user.click(await row(/^Other calendar apps, Couldn't check this now$/));
    await user.click(await screen.findByRole('button', { name: 'Try again' }));
    await user.click(await screen.findByRole('button', { name: 'Make my link' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't make your link.");
  });
});

describe('Look, and Name and password', () => {
  it('Look has the choices of My look, saved at once', async () => {
    open();
    await user.click(await row(/^Look, Light or dark, color$/));
    const at = await dialog('Look');
    expect(within(at).getAllByRole('radio').map((r) => (r as HTMLInputElement).closest('label')!.textContent)).toEqual(expect.arrayContaining(['Light', 'Dark', 'Match my device', 'School color', 'Another color']));
    expect(within(at).getByLabelText('Pick another color')).toBeInTheDocument();
    await user.click(within(at).getByRole('radio', { name: 'Dark' }));
    expect(within(at).getByText('Saved: Dark.')).toBeInTheDocument();
  });

  it.each([['#my-look', 'Look', /^Look,/], ['#name-and-password', 'Name and password', /^Name and password$/]])('%s opens its window, once, and the focus goes to its row after', async (hash, title, name) => {
    open(`/my/profile${hash}`);
    const at = await dialog(title);
    await waitFor(() => expect(where()).toBe('/my/profile'));
    await user.click(within(at).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await row(name)).toHaveFocus();
  });

  it('says that the sign-in and the record are separate, and saves the name as /profile does', async () => {
    open();
    await user.click(await row(/^Name and password$/));
    const at = await dialog('Name and password');
    expect(at).toHaveTextContent("This is the name of your sign-in. The school's record on your profile is separate: changing one doesn't change the other.");
    expect(within(at).getByLabelText('Full name')).toHaveValue('Marcus W');
    expect(at).toHaveTextContent('RoleInstructorSchoolSunrise Driving School');
    await user.clear(within(at).getByLabelText('Phone'));
    await user.click(within(at).getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(authApi.updateProfile).toHaveBeenCalledWith({ fullName: 'Marcus W', phone: null }));
    expect(await within(at).findByText('Profile saved.')).toBeInTheDocument();
    expect(auth.refreshUser).toHaveBeenCalledTimes(1);
  });

  const typePassword = async (current: string, next: string, again = next) => {
    await user.type(screen.getByLabelText('Current password'), current);
    await user.type(screen.getByLabelText('New password'), next);
    await user.type(screen.getByLabelText('Confirm new password'), again);
    await user.click(screen.getByRole('button', { name: 'Change password' }));
  };
  it('the password: the same rules, request and words; then nothing is left to lose', async () => {
    open('/my/profile#name-and-password');
    await dialog('Name and password');
    await typePassword('old-secret', 'short');
    expect(await screen.findByRole('alert')).toHaveTextContent('Your new password must be at least 8 characters.');
    expect(authApi.changePassword).not.toHaveBeenCalled();
    for (const label of ['Current password', 'New password', 'Confirm new password']) await user.clear(screen.getByLabelText(label));
    await typePassword('old-secret', 'new-secret-1');
    expect(await screen.findByText('Password changed.')).toBeInTheDocument();
    expect(authApi.changePassword).toHaveBeenCalledWith('old-secret', 'new-secret-1');
    expect(document.body.innerHTML + where()).not.toMatch(/old-secret|new-secret/);
    for (const label of ['Current password', 'New password', 'Confirm new password']) expect(screen.getByLabelText(label)).toHaveAttribute('type', 'password');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each([
    ['X', () => user.click(screen.getByRole('button', { name: 'Close' }))],
    ['Escape', () => user.keyboard('{Escape}')],
    ['Back', () => user.click(screen.getByText('browser back'))],
  ])('%s asks before something typed is lost', async (_name, leave) => {
    for (const label of ['Full name', 'Current password']) {
      open();
      await user.click(await row(/^Name and password$/));
      await dialog('Name and password');
      await user.type(screen.getByLabelText(label), 'x');
      await leave();
      expect(await screen.findByRole('button', { name: /keep/i })).toBeInTheDocument();
      expect(screen.getByLabelText(label)).not.toHaveValue('');
      expect(where()).toBe('/my/profile');
      cleanup();
    }
  });

  it('with nothing typed it just closes', async () => {
    open();
    await user.click(await row(/^Name and password$/));
    await dialog('Name and password');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

it('Sign out does what the menu does', async () => {
  open();
  await user.click(await screen.findByRole('button', { name: 'Sign out' }));
  expect(auth.logout).toHaveBeenCalledTimes(1);
});

it('asks the server for what the two pages asked for, and nothing more', async () => {
  open();
  await row(/Connect$/);
  expect([getMe.mock.calls, goog.getStatus.mock.calls, feed.getStatus.mock.calls]).toEqual([[[]], [[ID]], [[ID]]]);
  for (const write of [goog.getConsentUrl, goog.resync, goog.disconnect, feed.setup, feed.regenerate]) expect(write).not.toHaveBeenCalled();
});
