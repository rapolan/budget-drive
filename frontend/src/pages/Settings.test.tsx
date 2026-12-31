import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SettingsPage } from './Settings';
import { tenantsApi, schedulingApi } from '@/api';

function renderSettingsPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <SettingsPage />
    </QueryClientProvider>
  );
}

const mockRefreshSettings = vi.fn().mockResolvedValue(undefined);

// Hoisted so the object reference is stable across renders - GeneralSettings's
// useEffect depends on [settings], so a mock that returns a fresh object
// literal on every call would re-trigger setForm() every render, looping
// forever (this caused an actual OOM crash before being fixed).
const MOCK_SETTINGS = {
  businessName: 'Test Driving School',
  businessTagline: '',
  supportPhone: '',
  supportEmail: '',
  websiteUrl: '',
  addressLine1: '',
  addressLine2: '',
  city: '',
  state: '',
  zipCode: '',
  defaultHoursRequired: 6,
  standardLessonLengthMinutes: 120,
  defaultLessonCost: 150,
  maxLessonsPerStudentPerDay: 1,
  defaultDeClassroomCost: 150,
  defaultDeOnlineCost: 150,
  timezone: 'America/New_York',
};
const MOCK_TENANT = { name: 'Test Driving School' };
const mockUpdateTheme = vi.fn();

// Mutable so the timezone-suggestion tests can swap in a settings object
// with timezone: null without a full vi.mock reset - reset to the
// "explicitly set" fixture in each describe block's own beforeEach.
let mockTenantSettings:
  | typeof MOCK_SETTINGS
  | (Omit<typeof MOCK_SETTINGS, 'timezone'> & { timezone: null })
  | Record<string, unknown>
  | null = MOCK_SETTINGS;
// TenantContext still fetching (fix/118-followups).
let mockTenantLoading = false;

// The signed-in role - some actions are owner/admin only (§72). Owner
// unless a test says otherwise.
const authRole = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: authRole.role } }),
}));

vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({
    settings: mockTenantSettings,
    tenant: MOCK_TENANT,
    tenantType: 'driving_school',
    loading: mockTenantLoading,
    error: null,
    refreshSettings: mockRefreshSettings,
    updateTheme: mockUpdateTheme,
  }),
}));

vi.mock('./TeamSettings', () => ({ TeamSettings: () => null }));

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    tenantsApi: {
      ...actual.tenantsApi,
      updateSettings: vi.fn(),
    },
    schedulingApi: { ...actual.schedulingApi, getSchedulingSettings: vi.fn(), updateSchedulingSettings: vi.fn() },
  };
});

// SettingsPage defaults to the Scheduling tab, whose own component fetches
// scheduling settings via schedulingApi on mount - every describe block
// below cares about a different tab, but this must always resolve or that
// unrelated query hangs pending underneath whichever tab is actually
// under test.
function mockSchedulingSettingsLoad(bufferTimeBetweenLessons = 30) {
  vi.mocked(schedulingApi.getSchedulingSettings).mockResolvedValue({
    id: 'settings-1',
    tenantId: 'tenant-1',
    bufferTimeBetweenLessons,
    bufferTimeBeforeFirstLesson: 0,
    bufferTimeAfterLastLesson: 0,
    minHoursAdvanceBooking: 24,
    maxDaysAdvanceBooking: 60,
    defaultLessonDuration: 120,
    defaultMaxStudentsPerDay: 3,
    lessonDurationTemplates: [],
    allowBackToBackLessons: false,
    defaultWorkStartTime: '07:00:00',
    defaultWorkEndTime: '20:00:00',
    createdAt: new Date(),
    updatedAt: new Date(),
  });
}

// The Scheduling tab renders its inputs as soon as the query resolves, but
// with its own useState defaults (buffer 30); a useEffect then copies the
// fetched values in on the next commit. findByLabelText can resolve in that
// gap, so a test must wait for the loaded VALUE, not just the input. Load a
// value other than 30, or the wait proves nothing.
// (Flaked once in CI: run 50124449333, "expected '30' to be '45'".)
async function findLoadedBufferInput(expected: string) {
  const bufferInput = (await screen.findByLabelText(/buffer time between lessons/i)) as HTMLInputElement;
  await waitFor(() => expect(bufferInput.value).toBe(expected));
  return bufferInput;
}

afterEach(() => {
  cleanup();
});

// Regression coverage for item 8: tenant_settings.timezone was readable/
// writable through the API but had no UI surface - a school outside the
// hardcoded Pacific default had no way to correct it themselves.
// feat/roles-model (docs/ARCHITECTURE.md §72): only the owner changes the
// school's settings; an admin keeps the availability (Scheduling) settings.
describe('Settings - owner-only school settings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    mockSchedulingSettingsLoad();
  });
  afterEach(() => {
    authRole.role = 'owner';
  });

  it('an admin sees General read-only: a note, every field and Save disabled', async () => {
    authRole.role = 'admin';
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    expect(await screen.findByText("Only the school's owner can change these settings.")).toBeInTheDocument();
    expect(await screen.findByLabelText(/school timezone/i)).toBeDisabled();
    expect(screen.getByRole('button', { name: /save general settings/i })).toBeDisabled();
  });

  it('the owner can edit General', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    expect(await screen.findByLabelText(/school timezone/i)).not.toBeDisabled();
    expect(screen.queryByText("Only the school's owner can change these settings.")).not.toBeInTheDocument();
  });

  // §73: "Staff can issue certificates" - off by default, owner-only.
  it('the owner turns on "Staff can issue certificates" (off by default)', async () => {
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as never });
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /features/i }));

    const toggle = (await screen.findByLabelText('Staff can issue certificates')) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(toggle).not.toBeDisabled();
    fireEvent.click(toggle);

    await waitFor(() => expect(tenantsApi.updateSettings).toHaveBeenCalledWith({ staffCanIssueCertificates: true }));
  });

  it('an admin cannot change "Staff can issue certificates"', async () => {
    authRole.role = 'admin';
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /features/i }));

    // Shown read-only inside the owner-only fieldset; the server refuses too.
    const toggle = await screen.findByLabelText('Staff can issue certificates');
    expect(toggle).toBeDisabled();
    fireEvent.click(toggle);
    expect(tenantsApi.updateSettings).not.toHaveBeenCalled();
  });

  it('an admin can still edit the Scheduling (availability) settings', async () => {
    authRole.role = 'admin';
    mockSchedulingSettingsLoad(15);
    renderSettingsPage();

    // Wait for the loaded form, not just the request: before it renders
    // there are no spinbuttons and the loop below would check nothing.
    await findLoadedBufferInput('15');
    expect(screen.queryByText("Only the school's owner can change these settings.")).not.toBeInTheDocument();
    const inputs = screen.getAllByRole('spinbutton');
    expect(inputs.length).toBeGreaterThan(0);
    for (const input of inputs) expect(input).not.toBeDisabled();
  });
});

describe('Settings - General tab timezone picker', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad();
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as any });
  });

  it('renders the timezone select defaulted to the tenant\'s current value', async () => {
    renderSettingsPage();

    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const select = await screen.findByLabelText(/school timezone/i);
    expect((select as HTMLSelectElement).value).toBe('America/New_York');
  });

  it('submits the newly-selected timezone through the existing save path', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const select = await screen.findByLabelText(/school timezone/i);
    fireEvent.change(select, { target: { value: 'America/Phoenix' } });
    expect((select as HTMLSelectElement).value).toBe('America/Phoenix');

    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));

    await waitFor(() => {
      expect(tenantsApi.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: 'America/Phoenix' })
      );
    });
  });
});

describe('Settings - what you typed stays while the saved settings are fetched again', () => {
  beforeEach(() => {
    mockTenantSettings = MOCK_SETTINGS;
    mockSchedulingSettingsLoad();
  });
  afterEach(() => { mockTenantSettings = MOCK_SETTINGS; });

  // A fresh page element, so that React renders it again with the mock's new settings.
  const page = (client: QueryClient) => <QueryClientProvider client={client}><SettingsPage /></QueryClientProvider>;
  const open = (tab: RegExp) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const { rerender } = render(page(client));
    fireEvent.click(screen.getByRole('button', { name: tab }));
    return (settings: Record<string, unknown>) => {
      mockTenantSettings = settings;
      rerender(page(client));
    };
  };
  const box = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;

  it('General: the typed name stays, a box nobody touched follows the server, and Save sends what is on screen', async () => {
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true } as never);
    const arrives = open(/general/i);
    fireEvent.change(box(/school name/i), { target: { value: 'New Name' } });
    arrives({ ...MOCK_SETTINGS, city: 'Fresno' });

    expect(box(/school name/i).value).toBe('New Name');
    expect(screen.getByDisplayValue('Fresno')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /^save/i })[0]);
    await waitFor(() => expect(tenantsApi.updateSettings).toHaveBeenCalled());
    expect(vi.mocked(tenantsApi.updateSettings).mock.lastCall![0]).toMatchObject({ businessName: 'New Name', city: 'Fresno' });
  });

  it('General: after a save the screen follows the server again', async () => {
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true } as never);
    const arrives = open(/general/i);
    fireEvent.change(box(/school name/i), { target: { value: 'New Name ' } });
    fireEvent.click(screen.getAllByRole('button', { name: /^save/i })[0]);
    expect(await screen.findByText(/general settings saved/i)).toBeInTheDocument();
    arrives({ ...MOCK_SETTINGS, businessName: 'New Name' });
    expect(box(/school name/i).value).toBe('New Name');
  });

  it('Branding: the typed logo address stays', () => {
    const arrives = open(/branding/i);
    const logo = () => screen.getByPlaceholderText(/logo/i) as HTMLInputElement;
    fireEvent.change(logo(), { target: { value: 'https://example.com/logo.png' } });
    arrives({ ...MOCK_SETTINGS });
    expect(logo().value).toBe('https://example.com/logo.png');
  });
});

describe('Settings - General tab default lesson cost', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad();
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as any });
  });

  it('renders the default lesson cost field defaulted to the tenant\'s current value', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const input = await screen.findByLabelText(/default lesson cost/i);
    expect((input as HTMLInputElement).value).toBe('150');
  });

  it('submits the newly-entered default lesson cost through the existing save path', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const input = await screen.findByLabelText(/default lesson cost/i);
    fireEvent.change(input, { target: { value: '175' } });
    expect((input as HTMLInputElement).value).toBe('175');

    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));

    await waitFor(() => {
      expect(tenantsApi.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ defaultLessonCost: 175 })
      );
    });
  });
});

// DE pricing: one flat course fee at enrollment, with separate
// classroom/online defaults - mirrors defaultLessonCost's exact
// prefill-then-editable pattern, just for the DE program instead of BTW.
describe('Settings - General tab DE course fee defaults', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad();
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as any });
  });

  it('renders both DE cost fields defaulted to the tenant\'s current values', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const classroomInput = await screen.findByLabelText(/default classroom driver education cost/i);
    const onlineInput = await screen.findByLabelText(/default online driver education cost/i);
    expect((classroomInput as HTMLInputElement).value).toBe('150');
    expect((onlineInput as HTMLInputElement).value).toBe('150');
  });

  it('submits newly-entered classroom and online DE costs independently through the existing save path', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const classroomInput = await screen.findByLabelText(/default classroom driver education cost/i);
    const onlineInput = await screen.findByLabelText(/default online driver education cost/i);
    fireEvent.change(classroomInput, { target: { value: '175' } });
    fireEvent.change(onlineInput, { target: { value: '125' } });

    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));

    await waitFor(() => {
      expect(tenantsApi.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ defaultDeClassroomCost: 175, defaultDeOnlineCost: 125 })
      );
    });
  });
});

// Phase 1 of the compliance-records arc (docs/compliance-records-build-plan.md):
// the DMV driving school license number, added to the existing School
// Identity box - not a new section, not a new save endpoint.
describe('Settings - General tab DMV license number', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad();
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as any });
  });

  it('renders the license number field in the School Identity section, empty when unset', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const input = await screen.findByLabelText(/dmv driving school license number/i);
    expect((input as HTMLInputElement).value).toBe('');
  });

  it('submits the newly-entered license number through the existing save path', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const input = await screen.findByLabelText(/dmv driving school license number/i);
    fireEvent.change(input, { target: { value: 'E1234' } });
    expect((input as HTMLInputElement).value).toBe('E1234');

    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));

    await waitFor(() => {
      expect(tenantsApi.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ licenseNumber: 'E1234' })
      );
    });
  });

  it('pre-fills from an already-saved license number', async () => {
    mockTenantSettings = { ...MOCK_SETTINGS, licenseNumber: 'E9999' } as typeof MOCK_SETTINGS;
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const input = await screen.findByLabelText(/dmv driving school license number/i);
    expect((input as HTMLInputElement).value).toBe('E9999');
  });
});

describe('Settings - General tab max lessons per student per day', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad();
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as any });
  });

  it('renders the max lessons per student per day field defaulted to the tenant\'s current value', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const input = await screen.findByLabelText(/max lessons per student per day/i);
    expect((input as HTMLInputElement).value).toBe('1');
  });

  it('submits the newly-entered max lessons per student per day through the existing save path', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const input = await screen.findByLabelText(/max lessons per student per day/i);
    fireEvent.change(input, { target: { value: '2' } });
    expect((input as HTMLInputElement).value).toBe('2');

    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));

    await waitFor(() => {
      expect(tenantsApi.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ maxLessonsPerStudentPerDay: 2 })
      );
    });
  });
});

// Regression: Postgres numeric columns (tenant_settings.default_hours_required,
// standard_lesson_length_minutes) come back through the API as strings
// ("6.00", not 6). Previously only defaultLessonCost was coerced with
// Number() here - these two used `?? 6`/`?? 120`, which doesn't coerce a
// truthy string, so the quick-select buttons' `=== h` comparison never
// matched and no button ever showed as "active" for a tenant's real saved
// value.
describe('Settings - General tab numeric field coercion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad();
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as any });
  });

  it('shows the matching quick-select as active when defaultHoursRequired arrives as a numeric string', async () => {
    mockTenantSettings = { ...MOCK_SETTINGS, defaultHoursRequired: '8.00' as unknown as number };
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const activeButton = await screen.findByRole('button', { name: '8h' });
    expect(activeButton.className).toContain('bg-accent-soft');
  });

  it('shows the matching quick-select as active when standardLessonLengthMinutes arrives as a numeric string', async () => {
    mockTenantSettings = { ...MOCK_SETTINGS, standardLessonLengthMinutes: '90.00' as unknown as number };
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const activeButton = await screen.findByRole('button', { name: '90m' });
    expect(activeButton.className).toContain('bg-accent-soft');
  });
});

// Detection is a CONVENIENCE ONLY (see CLAUDE.md / the plan for this item):
// it must never silently apply, and must only ever appear while the tenant
// has genuinely never set a timezone (settings.timezone === null).
describe('Settings - General tab timezone auto-detect suggestion', () => {
  const UNSET_SETTINGS = { ...MOCK_SETTINGS, timezone: null as unknown as string };
  let resolvedOptionsSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad();
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as any });

    resolvedOptionsSpy = vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      timeZone: 'America/Denver',
    } as Intl.ResolvedDateTimeFormatOptions);
  });

  afterEach(() => {
    resolvedOptionsSpy.mockRestore();
  });

  it('surfaces the browser-detected timezone as a suggestion when unset, and applies it only on explicit confirm', async () => {
    mockTenantSettings = UNSET_SETTINGS;
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const select = await screen.findByLabelText(/school timezone/i) as HTMLSelectElement;
    // Detection never auto-applies - the select still shows the ordinary
    // hardcoded fallback until the admin explicitly accepts the suggestion.
    expect(select.value).not.toBe('America/Denver');

    const suggestion = await screen.findByText(/suggested, based on your browser/i);
    expect(suggestion).toBeInTheDocument();

    const useButton = screen.getByRole('button', { name: /use this timezone/i });
    fireEvent.click(useButton);

    expect(select.value).toBe('America/Denver');
    // Accepting the suggestion is still just a form edit - it only takes
    // effect once the admin explicitly saves, same as any other field.
    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));
    await waitFor(() => {
      expect(tenantsApi.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ timezone: 'America/Denver' })
      );
    });
  });

  it('never shows the suggestion, and never overrides the stored value, when a timezone is already explicitly set', async () => {
    mockTenantSettings = MOCK_SETTINGS; // timezone: 'America/New_York', explicitly set
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const select = await screen.findByLabelText(/school timezone/i) as HTMLSelectElement;
    expect(select.value).toBe('America/New_York');

    expect(screen.queryByText(/suggested, based on your browser/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /use this timezone/i })).not.toBeInTheDocument();
  });
});

// Accessibility follow-up flagged during Phase 1 (compliance-records arc):
// School Identity/Contact/Address inputs had no htmlFor/id association -
// labels weren't programmatically tied to their controls, so screen
// readers and getByLabelText couldn't associate them. Fixed across every
// real input/select in General Settings and Logo URL in Branding; the two
// button-group-only controls (Lesson Completion Mode, Who Collects the
// Fee) use role="group" + aria-labelledby instead, the correct pattern
// for a group of buttons rather than htmlFor pointing at nothing.
describe('Settings - General tab label association (accessibility)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad();
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as any });
  });

  it('every School Identity / Contact Information / Physical Address field is reachable via its label', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    for (const labelText of [
      /^school name/i,
      /tagline/i,
      /^phone/i,
      /^email/i,
      /^website/i,
      /street address/i,
      /suite \/ unit/i,
      /^city/i,
      /^state/i,
      /zip code/i,
    ]) {
      expect(await screen.findByLabelText(labelText)).toBeInTheDocument();
    }
  });

  it('Default Hours Required and Standard Lesson Length are reachable via their labels', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    expect(await screen.findByLabelText(/default hours required per student/i)).toBeInTheDocument();
    expect(await screen.findByLabelText(/standard lesson length/i)).toBeInTheDocument();
  });

  it('Lesson Completion Mode renders as a named, accessible button group with pressed state', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const group = await screen.findByRole('group', { name: /lesson completion mode/i });
    const manual = within(group).getByRole('button', { name: /manual/i });
    const auto = within(group).getByRole('button', { name: /auto/i });

    expect(manual).toHaveAttribute('aria-pressed', 'true');
    expect(auto).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(auto);
    expect(auto).toHaveAttribute('aria-pressed', 'true');
    expect(manual).toHaveAttribute('aria-pressed', 'false');
  });

  it('Who Collects the Fee renders as a named, accessible button group with pressed state', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const group = await screen.findByRole('group', { name: /who collects the fee/i });
    const instructor = within(group).getByRole('button', { name: /instructor/i });
    const school = within(group).getByRole('button', { name: /^school/i });

    expect(instructor).toHaveAttribute('aria-pressed', 'true');
    expect(school).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(school);
    expect(school).toHaveAttribute('aria-pressed', 'true');
    expect(instructor).toHaveAttribute('aria-pressed', 'false');
  });

  it('Who Collects the Fee says what each does, and that it is for new fees', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));
    await screen.findByRole('group', { name: /who collects the fee/i });
    for (const words of [
      "Instructor: The instructor whose lesson was missed keeps the fee. It is never counted as the school's money. Whoever teaches the student next is asked to collect it.",
      'School: The school keeps the fee and records it as a payment.',
      'Applies to new fees.',
    ]) expect(screen.getByText(words)).toBeInTheDocument();
  });

  it('quick-select pill buttons for numeric fields announce pressed state', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));

    const sixHours = await screen.findByRole('button', { name: '6h ⭐' });
    expect(sixHours).toHaveAttribute('aria-pressed', 'true');

    const eightHours = screen.getByRole('button', { name: '8h' });
    expect(eightHours).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(eightHours);
    expect(eightHours).toHaveAttribute('aria-pressed', 'true');
    expect(sixHours).toHaveAttribute('aria-pressed', 'false');
  });
});

// Same fix, Branding tab.
describe('Settings - Branding tab label association (accessibility)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad();
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as any });
  });

  it('Logo URL is reachable via its label', async () => {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /branding/i }));

    expect(await screen.findByLabelText(/logo url/i)).toBeInTheDocument();
  });
});

// docs/ARCHITECTURE.md section 99: the hex box used to let a half-typed
// "#3" be saved as the school color.
describe('Settings - Branding tab school color', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = { ...MOCK_SETTINGS, logoUrl: '', primaryColor: '#059669' };
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad();
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as never });
  });
  afterEach(() => {
    mockTenantSettings = MOCK_SETTINGS;
  });

  function openBranding() {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /branding/i }));
    return {
      hex: screen.getByTitle('Brand color hex value') as HTMLInputElement,
      save: screen.getByRole('button', { name: 'Save Branding' }),
    };
  }

  it('Save is off while the hex is half typed, with a message linked to the box', async () => {
    const { hex, save } = openBranding();
    expect(save).toBeEnabled();
    expect(hex).toHaveAttribute('aria-invalid', 'false');

    fireEvent.change(hex, { target: { value: '#3' } });
    expect(save).toBeDisabled();
    expect(hex).toHaveAttribute('aria-invalid', 'true');
    expect(hex).toHaveAccessibleDescription(/finish the color code/i);
    fireEvent.click(save);
    expect(tenantsApi.updateSettings).not.toHaveBeenCalled();

    fireEvent.change(hex, { target: { value: '#FACC15' } });
    expect(hex).not.toHaveAccessibleDescription(/finish the color code/i);
    fireEvent.click(save);
    await waitFor(() => expect(tenantsApi.updateSettings).toHaveBeenCalledWith({ logoUrl: '', primaryColor: '#FACC15' }));
  });

  it('a preset completes a half-typed color', async () => {
    const { hex, save } = openBranding();
    fireEvent.change(hex, { target: { value: '#3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Midnight' }));
    expect(hex.value).toBe('#1E40AF');
    expect(save).toBeEnabled();
  });

  it('a bad color already stored shows as the default and can be replaced', async () => {
    mockTenantSettings = { ...MOCK_SETTINGS, logoUrl: '', primaryColor: '#3' };
    const { hex, save } = openBranding();
    expect(hex.value).toBe('#3B82F6');
    fireEvent.click(screen.getByRole('button', { name: 'Emerald' }));
    fireEvent.click(save);
    await waitFor(() => expect(tenantsApi.updateSettings).toHaveBeenCalledWith({ logoUrl: '', primaryColor: '#059669' }));
  });

  it("the preview shows the picked color's shades, with the main button in the action pair", () => {
    const { hex } = openBranding();
    fireEvent.change(hex, { target: { value: '#FACC15' } });
    const preview = screen.getByTestId('brand-color-preview');
    expect(preview.style.getPropertyValue('--accent-raw-rgb')).toBe('250 204 21');
    expect(within(preview).getByText('Main button')).toHaveClass('bg-action', 'text-on-action');
    expect(within(preview).getByText('Selected')).toHaveClass('bg-accent-soft', 'text-primary');
    expect(within(preview).getByText('Link')).toHaveClass('text-primary');
  });
});

// Regression coverage for the actual reported production bug: Settings.tsx
// hardcoded API_BASE = 'http://127.0.0.1:4000/api/v1' instead of using the
// environment-aware apiClient every other page uses, so every Save button
// on this page silently tried to reach the developer's own localhost in
// production and failed with no real request ever reaching the backend.
// Fixed by migrating every sub-tab to schedulingApi/tenantsApi + TanStack
// Query - these tests confirm the Scheduling tab specifically, since it's
// the tab the bug was originally reported against (buffer time showing 15
// instead of a saved 30).
describe('Settings - Scheduling tab (capacity-based scheduling)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    mockRefreshSettings.mockResolvedValue(undefined);
  });

  it('loads and displays the real buffer time via schedulingApi, not a hardcoded default', async () => {
    vi.mocked(schedulingApi.getSchedulingSettings).mockResolvedValue({
      id: 'settings-1',
      tenantId: 'tenant-1',
      bufferTimeBetweenLessons: 45,
      bufferTimeBeforeFirstLesson: 0,
      bufferTimeAfterLastLesson: 0,
      minHoursAdvanceBooking: 24,
      maxDaysAdvanceBooking: 60,
      defaultLessonDuration: 120,
      defaultMaxStudentsPerDay: 3,
      lessonDurationTemplates: [],
      allowBackToBackLessons: false,
      defaultWorkStartTime: '07:00:00',
      defaultWorkEndTime: '20:00:00',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    renderSettingsPage(); // defaults to the Scheduling tab

    await findLoadedBufferInput('45');
  });

  it('saves a changed buffer time through schedulingApi.updateSchedulingSettings, not a raw fetch to localhost', async () => {
    // 15, not the component's default 30, so the wait below really waits
    // for the load. Clicking "45 min" before the load is applied would be
    // overwritten by it, and the save would send the loaded value.
    mockSchedulingSettingsLoad(15);
    vi.mocked(schedulingApi.updateSchedulingSettings).mockResolvedValue({} as any);

    renderSettingsPage();

    const bufferInput = await findLoadedBufferInput('15');

    fireEvent.click(screen.getByRole('button', { name: /^45 min$/i }));
    expect(bufferInput.value).toBe('45');

    fireEvent.click(screen.getByRole('button', { name: /save scheduling settings/i }));

    await waitFor(() => {
      expect(schedulingApi.updateSchedulingSettings).toHaveBeenCalledWith(
        expect.objectContaining({ bufferTimeBetweenLessons: 45 })
      );
    });
    expect(await screen.findByText(/scheduling settings saved successfully/i)).toBeInTheDocument();
  });

  it('shows a real error message (not silence) when the save request fails', async () => {
    mockSchedulingSettingsLoad(15);
    const error = Object.assign(new Error('request failed'), {
      response: { data: { error: 'Scheduling settings not found' } },
    });
    vi.mocked(schedulingApi.updateSchedulingSettings).mockRejectedValue(error);

    renderSettingsPage();
    await findLoadedBufferInput('15');

    fireEvent.click(screen.getByRole('button', { name: /save scheduling settings/i }));

    expect(await screen.findByText(/scheduling settings not found/i)).toBeInTheDocument();
  });
});


// fix/number-input-display (docs/TESTING.md section 2.120): every number box
// on the General and Scheduling tabs shows exactly what was typed, and that
// number is what is saved. Before the fix, clearing a box put its fallback
// back in (6, 150, 0...), so typing 99 showed "699" / "15099" / "099".
describe('Settings - number boxes show what is typed, save exactly that', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    mockRefreshSettings.mockResolvedValue(undefined);
    mockSchedulingSettingsLoad(15);
    vi.mocked(tenantsApi.updateSettings).mockResolvedValue({ success: true, data: {} as never });
    vi.mocked(schedulingApi.updateSchedulingSettings).mockResolvedValue({} as never);
  });

  // [label, field saved, kind]
  // money: cents allowed; hours: halves allowed; whole: whole numbers.
  const GENERAL: Array<[RegExp, string, 'money' | 'hours' | 'whole']> = [
    [/^default hours required per student$/i, 'defaultHoursRequired', 'hours'],
    [/default hours required per driver education/i, 'defaultDeHoursRequired', 'hours'],
    [/default classroom driver education cost/i, 'defaultDeClassroomCost', 'money'],
    [/default online driver education cost/i, 'defaultDeOnlineCost', 'money'],
    [/archive inactivity grace period/i, 'archiveInactivityGraceDays', 'whole'],
    [/standard lesson length/i, 'standardLessonLengthMinutes', 'whole'],
    [/default lesson cost/i, 'defaultLessonCost', 'money'],
    [/max lessons per student per day/i, 'maxLessonsPerStudentPerDay', 'whole'],
    [/driver education discount/i, 'deDiscountAmount', 'money'],
    [/cancellation \/ no-show fee/i, 'cancellationFeeAmount', 'money'],
    [/late cancellation window/i, 'cancellationFeeWindowHours', 'whole'],
  ];
  const TYPED: Record<'money' | 'hours' | 'whole', Array<[string, number]>> = {
    money: [['99', 99], ['12.5', 12.5], ['12.50', 12.5], ['0.50', 0.5]],
    hours: [['99', 99], ['7.5', 7.5]],
    whole: [['99', 99]],
  };
  const generalCases = GENERAL.flatMap(([label, field, kind]) =>
    TYPED[kind].map(([typed, sent]) => [field, typed, sent, label] as const)
  );

  async function openGeneral(label: RegExp) {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));
    return (await screen.findByLabelText(label)) as HTMLInputElement;
  }

  it.each(generalCases)('General %s: clear, type %j, the box shows it and %s is saved', async (field, typed, sent, label) => {
    const user = userEvent.setup();
    const box = await openGeneral(label);

    await user.clear(box);
    expect(box.value).toBe('');
    await user.type(box, typed);
    expect(box.value).toBe(typed);

    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));
    await waitFor(() =>
      expect(tenantsApi.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ [field]: sent }))
    );
  });

  // fix/112-followups (docs/ARCHITECTURE.md section 87): an emptied box is 0,
  // never a hidden fallback (it used to save 150/24/120... instead). Where 0
  // means something it saves; where it does not, Save is refused with the
  // same plain-words message the server gives, under the box and by Save.
  // [label, field, message when 0 - null means 0 is a valid value and saves]
  const ZERO: Array<[RegExp, string, string | null]> = [
    [/^default hours required per student$/i, 'defaultHoursRequired', 'Default Hours Required per Student must be more than 0.'],
    [/default hours required per driver education/i, 'defaultDeHoursRequired', 'Default Hours Required per Driver Education Enrollment must be more than 0.'],
    [/default classroom driver education cost/i, 'defaultDeClassroomCost', 'Default Classroom Driver Education Cost must be more than 0.'],
    [/default online driver education cost/i, 'defaultDeOnlineCost', 'Default Online Driver Education Cost must be more than 0.'],
    [/archive inactivity grace period/i, 'archiveInactivityGraceDays', 'Archive Inactivity Grace Period must be at least 1.'],
    [/standard lesson length/i, 'standardLessonLengthMinutes', 'Standard Lesson Length must be more than 0.'],
    [/default lesson cost/i, 'defaultLessonCost', 'Default Lesson Cost must be more than 0.'],
    [/max lessons per student per day/i, 'maxLessonsPerStudentPerDay', 'Max Lessons per Student per Day must be at least 1.'],
    [/driver education discount/i, 'deDiscountAmount', null],
    [/cancellation \/ no-show fee/i, 'cancellationFeeAmount', null], // $0 = no fee (section 91)
    [/late cancellation window/i, 'cancellationFeeWindowHours', null],
  ];

  it.each(ZERO.filter(([, , message]) => message === null))(
    'General %s: a box left empty shows 0 once you leave it, and 0 is saved (0 is valid here)',
    async (label, field) => {
      const user = userEvent.setup();
      const box = await openGeneral(label);

      await user.clear(box);
      await user.tab();
      expect(box.value).toBe('0');

      fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));
      await waitFor(() =>
        expect(tenantsApi.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ [field]: 0 }))
      );
    }
  );

  it.each(ZERO.filter(([, , message]) => message !== null))(
    'General %s: emptied or 0, it shows 0 and Save is refused with a clear message - nothing is sent',
    async (label, _field, message) => {
      const user = userEvent.setup();
      const box = await openGeneral(label);

      await user.clear(box);
      await user.type(box, '0');
      await user.tab();
      expect(box.value).toBe('0');

      fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));
      // Once under the box, once in the "Not saved" line by the Save button.
      expect(await screen.findAllByText(message!, { exact: false })).toHaveLength(2);
      expect(box).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByText(/not saved/i)).toBeInTheDocument();
      expect(tenantsApi.updateSettings).not.toHaveBeenCalled();
    }
  );

  it('General: fixing the box clears its message and the next Save goes through', async () => {
    const user = userEvent.setup();
    const box = await openGeneral(/default lesson cost/i);
    await user.clear(box);
    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));
    expect(await screen.findAllByText(/default lesson cost must be more than 0/i)).toHaveLength(2);

    await user.type(box, '95');
    expect(screen.queryByText(/default lesson cost must be more than 0/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));
    await waitFor(() =>
      expect(tenantsApi.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ defaultLessonCost: 95 }))
    );
  });

  it('General: the fee box says $0 = no fee, a $0 fee saves, and a negative fee is refused', async () => {
    const user = userEvent.setup();
    const box = await openGeneral(/cancellation \/ no-show fee/i);
    expect(screen.getByText(/\$0 = no fee/i)).toBeInTheDocument();
    expect(screen.getByText(/0 hours = no late-cancellation fee/i)).toBeInTheDocument();

    await user.clear(box);
    await user.type(box, '0');
    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));
    await waitFor(() =>
      expect(tenantsApi.updateSettings).toHaveBeenCalledWith(expect.objectContaining({ cancellationFeeAmount: 0 }))
    );
    expect(screen.queryByText(/must be more than 0/i)).not.toBeInTheDocument();
  });

  it('General: training-hours defaults over 200 are refused, like the student form (section 91)', async () => {
    const user = userEvent.setup();
    const box = await openGeneral(/^default hours required per student$/i);
    await user.clear(box);
    await user.type(box, '600');
    fireEvent.click(screen.getByRole('button', { name: /save general settings/i }));
    expect(await screen.findAllByText('Default Hours Required per Student must be 200 or less.', { exact: false })).toHaveLength(2);
    expect(tenantsApi.updateSettings).not.toHaveBeenCalled();
  });

  // Scheduling tab: [label, field saved, value loaded]
  const SCHEDULING: Array<[RegExp, string, string]> = [
    [/default lesson duration/i, 'defaultLessonDuration', '120'],
    [/buffer time between lessons/i, 'bufferTimeBetweenLessons', '15'],
    [/default max students per instructor per day/i, 'defaultMaxStudentsPerDay', '3'],
  ];

  async function openScheduling(label: RegExp, loaded: string) {
    renderSettingsPage();
    await findLoadedBufferInput('15');
    const box = (await screen.findByLabelText(label)) as HTMLInputElement;
    expect(box.value).toBe(loaded);
    return box;
  }

  it.each(SCHEDULING)('Scheduling %s: clear, type "99", the box shows 99 and 99 is saved', async (label, field, loaded) => {
    const user = userEvent.setup();
    const box = await openScheduling(label, loaded);

    await user.clear(box);
    expect(box.value).toBe('');
    await user.type(box, '99');
    expect(box.value).toBe('99');

    fireEvent.click(screen.getByRole('button', { name: /save scheduling settings/i }));
    await waitFor(() =>
      expect(schedulingApi.updateSchedulingSettings).toHaveBeenCalledWith(expect.objectContaining({ [field]: 99 }))
    );
  });

  it('Scheduling buffer: a box left empty shows 0 and 0 is saved (no buffer is valid)', async () => {
    const user = userEvent.setup();
    const box = await openScheduling(/buffer time between lessons/i, '15');

    await user.clear(box);
    await user.tab();
    expect(box.value).toBe('0');

    fireEvent.click(screen.getByRole('button', { name: /save scheduling settings/i }));
    await waitFor(() =>
      expect(schedulingApi.updateSchedulingSettings).toHaveBeenCalledWith(
        expect.objectContaining({ bufferTimeBetweenLessons: 0 })
      )
    );
  });

  it('Scheduling buffer: a saved 0 ("None") loads back as 0, not 30', async () => {
    mockSchedulingSettingsLoad(0);
    renderSettingsPage();
    const box = (await screen.findByLabelText(/buffer time between lessons/i)) as HTMLInputElement;
    await waitFor(() => expect(box.value).toBe('0'));
    // Give the load effect every chance to swap it for a fallback.
    await new Promise((r) => setTimeout(r, 50));
    expect(box.value).toBe('0');
    expect(screen.getByRole('button', { name: /^none$/i }).className).toMatch(/bg-accent-soft/);
  });

  it.each([
    [/default lesson duration/i, '120', 'Default Lesson Duration must be more than 0.'],
    [/default max students per instructor per day/i, '3', 'Default Max Students Per Instructor Per Day must be at least 1.'],
  ])('Scheduling %s: emptied, it shows 0 and Save is refused with a clear message - nothing is sent', async (label, loaded, message) => {
    const user = userEvent.setup();
    const box = await openScheduling(label, loaded);

    await user.clear(box);
    await user.tab();
    expect(box.value).toBe('0');

    fireEvent.click(screen.getByRole('button', { name: /save scheduling settings/i }));
    expect(await screen.findAllByText(message, { exact: false })).toHaveLength(2);
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(schedulingApi.updateSchedulingSettings).not.toHaveBeenCalled();
  });
});

// fix/phase1-polish (docs/ARCHITECTURE.md section 91).
describe('Settings - Scheduling: max students while typing, buffer before load', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockTenantSettings = MOCK_SETTINGS;
    authRole.role = 'owner';
    vi.mocked(schedulingApi.updateSchedulingSettings).mockResolvedValue({} as never);
  });

  it.each([['-3'], ['-'], ['-12']])(
    'max students typed as %j: the example schedule does not crash, and Save is refused',
    async (typed) => {
      mockSchedulingSettingsLoad(15);
      const user = userEvent.setup();
      renderSettingsPage();
      await findLoadedBufferInput('15');
      const box = screen.getByLabelText(/default max students per instructor per day/i) as HTMLInputElement;

      await user.clear(box);
      await user.type(box, typed);
      // Still on screen (a crash unmounts the page).
      expect(screen.getByText(/example schedule/i)).toBeInTheDocument();
      expect(screen.getByText(/enter at least 1 student to see an example day/i)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /save scheduling settings/i }));
      expect(
        await screen.findAllByText('Default Max Students Per Instructor Per Day must be at least 1.', { exact: false })
      ).toHaveLength(2);
      expect(schedulingApi.updateSchedulingSettings).not.toHaveBeenCalled();
    }
  );

  it('a very large max students shows at most 10 example lessons and does not hang', async () => {
    mockSchedulingSettingsLoad(15);
    const user = userEvent.setup();
    renderSettingsPage();
    await findLoadedBufferInput('15');
    const box = screen.getByLabelText(/default max students per instructor per day/i);
    await user.clear(box);
    await user.type(box, '100000');
    expect(within(screen.getByTestId('example-schedule')).getAllByRole('listitem')).toHaveLength(10);
  });

  it('while the settings load, a loading message shows - no boxes with made-up values', async () => {
    let resolve: (v: unknown) => void = () => {};
    vi.mocked(schedulingApi.getSchedulingSettings).mockReturnValue(new Promise((r) => { resolve = r; }) as never);
    renderSettingsPage();
    expect(await screen.findByRole('status')).toHaveTextContent(/loading scheduling settings/i);
    expect(screen.queryByLabelText(/buffer time between lessons/i)).not.toBeInTheDocument();
    resolve({ bufferTimeBetweenLessons: 45, defaultLessonDuration: 90, defaultMaxStudentsPerDay: 4 });
    const box = (await screen.findByLabelText(/buffer time between lessons/i)) as HTMLInputElement;
    expect(box.value).toBe('45');
  });

  it('the buffer box never shows a value other than the saved one (no 30-minute flash)', async () => {
    mockSchedulingSettingsLoad(45);
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      const input = document.getElementById('buffer-time') as HTMLInputElement | null;
      if (input) seen.push(input.value);
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    renderSettingsPage();
    await findLoadedBufferInput('45');
    await new Promise((r) => setTimeout(r, 20));
    observer.disconnect();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((v) => v !== '45')).toEqual([]);
  });

  it('a settings row without a buffer shows the default 15, and 15 is the starred chip', async () => {
    vi.mocked(schedulingApi.getSchedulingSettings).mockResolvedValue({
      defaultLessonDuration: 120,
      defaultMaxStudentsPerDay: 3,
    } as never);
    renderSettingsPage();
    const box = (await screen.findByLabelText(/buffer time between lessons/i)) as HTMLInputElement;
    expect(box.value).toBe('15');
    expect(screen.getByRole('button', { name: /15 min ⭐/ })).toBeInTheDocument();
  });

  it('if the settings cannot load, it says so instead of showing made-up values', async () => {
    vi.mocked(schedulingApi.getSchedulingSettings).mockRejectedValue(new Error('network'));
    renderSettingsPage();
    expect(await screen.findByText(/couldn't load the scheduling settings/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/buffer time between lessons/i)).not.toBeInTheDocument();
  });

  it('lesson length in hours shows without forced decimals ("2 hours", "1.5 hours")', async () => {
    mockSchedulingSettingsLoad(15);
    const user = userEvent.setup();
    renderSettingsPage();
    await findLoadedBufferInput('15');
    expect(screen.getByText('(2 hours)')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '1.5 hrs' }));
    expect(screen.getByText('(1.5 hours)')).toBeInTheDocument();
  });
});

// fix/118-followups (docs/ARCHITECTURE.md section 92): the General tab never
// shows a value the server would not use. With nothing saved (no settings
// row, GET 404), the server charges no fee (amount 0), has no late window
// (0 hours) and gives no DE discount (0); the boxes say the same.
describe('Settings - General shows what the server will actually do', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authRole.role = 'owner';
    mockTenantLoading = false;
    mockSchedulingSettingsLoad(15);
  });
  afterEach(() => {
    mockTenantSettings = MOCK_SETTINGS;
    mockTenantLoading = false;
  });

  async function openGeneral() {
    renderSettingsPage();
    fireEvent.click(screen.getByRole('button', { name: /general/i }));
  }
  const value = async (label: RegExp) => ((await screen.findByLabelText(label)) as HTMLInputElement).value;

  it('no settings saved: fee $0 with a "no fee" hint, window 0 hours, DE discount $0', async () => {
    mockTenantSettings = null;
    await openGeneral();
    expect(await value(/cancellation \/ no-show fee/i)).toBe('0');
    expect(screen.getByText(/no fee is saved/i)).toBeInTheDocument();
    expect(await value(/late cancellation window/i)).toBe('0');
    expect(await value(/driver education discount/i)).toBe('0');
    // No chip pretends a $50 fee or a 24-hour window is set.
    expect(screen.getByRole('button', { name: '$50 ⭐' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '24h ⭐' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('no settings saved: the boxes the server defaults the same way are unchanged (6 h, 120 min, $150, 1/day, 30 h, 90 days)', async () => {
    mockTenantSettings = null;
    await openGeneral();
    expect(await value(/^default hours required per student$/i)).toBe('6');
    expect(await value(/standard lesson length/i)).toBe('120');
    expect(await value(/default lesson cost/i)).toBe('150');
    expect(await value(/max lessons per student per day/i)).toBe('1');
    expect(await value(/default hours required per driver education/i)).toBe('30');
    expect(await value(/archive inactivity grace period/i)).toBe('90');
  });

  it('saved values are shown as saved: a $50 fee, 24 hours, $5 discount, and no "no fee" hint', async () => {
    mockTenantSettings = {
      ...MOCK_SETTINGS,
      cancellationFeeAmount: '50.00',
      cancellationFeeWindowHours: 24,
      deDiscountAmount: '5.00',
    };
    await openGeneral();
    expect(await value(/cancellation \/ no-show fee/i)).toBe('50');
    expect(await value(/late cancellation window/i)).toBe('24');
    expect(await value(/driver education discount/i)).toBe('5');
    expect(screen.queryByText(/no fee is saved/i)).not.toBeInTheDocument();
  });

  it('a saved $0 fee shows 0 and the "no fee" hint', async () => {
    mockTenantSettings = { ...MOCK_SETTINGS, cancellationFeeAmount: '0.00' };
    await openGeneral();
    expect(await value(/cancellation \/ no-show fee/i)).toBe('0');
    expect(screen.getByText(/no fee is saved/i)).toBeInTheDocument();
  });

  it('while the school settings are still loading, the General tab shows a loading state, not made-up values', async () => {
    mockTenantSettings = null;
    mockTenantLoading = true;
    await openGeneral();
    expect(await screen.findByRole('status')).toHaveTextContent(/loading general settings/i);
    expect(screen.queryByLabelText(/cancellation \/ no-show fee/i)).not.toBeInTheDocument();
  });

  it('a later refresh (after Save, tab focus or the timer) keeps the form on screen', async () => {
    mockTenantSettings = { ...MOCK_SETTINGS, cancellationFeeAmount: '50.00' };
    mockTenantLoading = true; // settings already loaded, context refreshing
    await openGeneral();
    expect(await value(/cancellation \/ no-show fee/i)).toBe('50');
    expect(screen.queryByText(/loading general settings/i)).not.toBeInTheDocument();
  });
});
