import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, cleanup, waitFor, within, fireEvent } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { CertificatesPage } from './Certificates';
import { certificatesApi, approvalsApi } from '@/api';
import type { AwaitingCertificateEntry, CertificateLogEntry, DeReadyForIssuanceEntry } from '@/api/certificates';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    certificatesApi: {
      ...actual.certificatesApi,
      getWorklist: vi.fn(),
      getDeWorklist: vi.fn(),
      getCounts: vi.fn(),
      getLog: vi.fn(),
      getDetail: vi.fn(),
      record: vi.fn(),
      completeAndIssueDeCertificate: vi.fn(),
      recordVoid: vi.fn(),
      voidIssued: vi.fn(),
    },
    approvalsApi: {
      ...actual.approvalsApi,
      list: vi.fn(async () => []),
      create: vi.fn(),
    },
    // §74: the DE issue form suggests the next form in office stock.
    certificateStockApi: {
      ...actual.certificateStockApi,
      next: vi.fn(async () => []),
    },
  };
});

function worklistEntry(overrides: Partial<AwaitingCertificateEntry> = {}): AwaitingCertificateEntry {
  return {
    enrollmentId: 'enrollment-1',
    studentId: 'student-1',
    studentName: 'Test Student',
    completedAt: '2026-08-01',
    suggestedInstructorId: 'instructor-1',
    suggestedInstructorName: 'Devon Ashby',
    ...overrides,
  };
}

function deWorklistEntry(overrides: Partial<DeReadyForIssuanceEntry> = {}): DeReadyForIssuanceEntry {
  return {
    enrollmentId: 'de-enrollment-1',
    studentId: 'de-student-1',
    studentName: 'Test DE Student',
    deDeliveryMode: 'classroom',
    readyReason: 'attendance_complete',
    readyAt: '2026-08-01',
    suggestedInstructorId: 'instructor-1',
    suggestedInstructorName: 'Devon Ashby',
    cohortName: 'Summer Cohort A',
    ...overrides,
  };
}

function logEntry(overrides: Partial<CertificateLogEntry> = {}): CertificateLogEntry {
  return {
    id: 'cert-1',
    serialNumber: 'CS0000001',
    status: 'issued',
    formType: 'DL_400D',
    issueDate: '2026-08-01T00:00:00.000Z',
    voidReason: null,
    studentId: 'student-1',
    studentName: 'Test Student',
    instructorId: 'instructor-1',
    instructorName: 'Devon Ashby',
    enrollmentId: 'enrollment-1',
    voidedOn: null,
    reissueOfSerialNumber: null,
    reissuedAsSerialNumber: null,
    ...overrides,
  };
}

// The page's "Record void" form defaults its date to the school's today
// (fix/date-display), so it reads TenantContext. Created ONCE (vi.hoisted):
// a new object per render would re-fire effects keyed on tenantNow.
const tenantMock = vi.hoisted(() => ({
  tenantNow: {
    timezone: 'America/Los_Angeles',
    today: '2026-09-01',
    tomorrow: '2026-09-02',
    currentTime: '19:00',
    weekStart: '2026-08-30',
    weekEnd: '2026-09-05',
    monthBoundaries: { start: '2026-09-01', end: '2026-09-30' },
  },
}));

// The signed-in role - some actions are owner/admin only (§72). Owner
// unless a test says otherwise.
const authRole = vi.hoisted(() => ({ role: 'owner' }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'user-1', role: authRole.role } }),
}));

// §73: the owner-only school setting "Staff can issue certificates".
const settingsMock = vi.hoisted(() => ({ staffCanIssueCertificates: false }));
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ tenantNow: tenantMock.tenantNow, settings: settingsMock }),
}));

function renderCertificatesPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <CertificatesPage />
      </QueryClientProvider>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  (certificatesApi.getCounts as ReturnType<typeof vi.fn>).mockResolvedValue({ data: { issued: 0, void: 0 } });
  (certificatesApi.getDeWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
});

afterEach(() => {
  cleanup();
  authRole.role = 'owner';
  settingsMock.staffCanIssueCertificates = false;
});

// feat/roles-model (docs/ARCHITECTURE.md §72): staff prepare certificates
// (they see both worklists and the log); issuing and voiding are owner/admin.
describe('Certificates - staff prepare, owner/admin issue and void', () => {
  it('staff (setting off) PREPARE for review: no Record certificate, no Record void, and the form sends a request - nothing is recorded', async () => {
    authRole.role = 'staff';
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [worklistEntry({ studentName: 'Leo Whitfield' })] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [logEntry({ studentName: 'Issued Person' })] });
    (approvalsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({});

    renderCertificatesPage();

    expect(await screen.findByText('Leo Whitfield')).toBeInTheDocument();
    expect(await screen.findByText('Issued Person')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /record certificate/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /record void/i })).not.toBeInTheDocument();
    expect(screen.getByText('You prepare certificates; an owner or admin approves and issues them.')).toBeInTheDocument();

    fireEvent.click(screen.getAllByRole('button', { name: /prepare for review/i })[0]);
    fireEvent.change(screen.getByLabelText(/serial number/i), { target: { value: 'CS7218767' } });
    fireEvent.click(screen.getByRole('button', { name: /send for review/i }));

    await waitFor(() => expect(approvalsApi.create).toHaveBeenCalledTimes(1));
    expect(approvalsApi.create).toHaveBeenCalledWith({
      requestType: 'certificate_issue',
      subjectId: 'enrollment-1',
      amount: null,
      reasonCode: null,
      note: null,
      details: { serialNumber: 'CS7218767', issueDate: '2026-08-01', issuedByInstructorId: 'instructor-1', mode: 'record' },
    });
    expect(certificatesApi.record).not.toHaveBeenCalled();
  });

  it('staff with the setting ON record directly (still no Record void)', async () => {
    authRole.role = 'staff';
    settingsMock.staffCanIssueCertificates = true;
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [worklistEntry({ studentName: 'Leo Whitfield' })] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.record as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    renderCertificatesPage();

    expect(await screen.findByText('Leo Whitfield')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /record void/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /record certificate/i })[0]);
    fireEvent.change(screen.getByLabelText(/serial number/i), { target: { value: 'CS7218767' } });
    fireEvent.click(screen.getByRole('button', { name: /^record$/i }));

    await waitFor(() => expect(certificatesApi.record).toHaveBeenCalledTimes(1));
    expect(approvalsApi.create).not.toHaveBeenCalled();
  });

  it('a prepared certificate waiting for approval shows a chip and no second Prepare button for staff', async () => {
    authRole.role = 'staff';
    (approvalsApi.list as ReturnType<typeof vi.fn>).mockResolvedValue([
      { id: 'r1', requestType: 'certificate_issue', subjectId: 'enrollment-1', status: 'pending' },
    ]);
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [worklistEntry({ studentName: 'Leo Whitfield' })] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderCertificatesPage();

    expect(await screen.findByText('Waiting for approval')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /prepare for review/i })).not.toBeInTheDocument();
  });

  it('owner voids an issued certificate and reissues it in one step (void never edits)', async () => {
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [logEntry({ id: 'cert-9', serialNumber: 'CS0000009' })] });
    (certificatesApi.voidIssued as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    renderCertificatesPage();

    fireEvent.click(await screen.findByRole('button', { name: /^void$/i }));
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: 'Misprinted name' } });
    fireEvent.click(screen.getByLabelText(/issue a replacement/i));
    fireEvent.change(screen.getByLabelText(/new serial number/i), { target: { value: 'CS0000010' } });
    fireEvent.click(screen.getByRole('button', { name: /void & reissue/i }));

    await waitFor(() => expect(certificatesApi.voidIssued).toHaveBeenCalledTimes(1));
    expect(certificatesApi.voidIssued).toHaveBeenCalledWith('cert-9', {
      reason: 'Misprinted name',
      reissue: { serialNumber: 'CS0000010', issueDate: '2026-09-01', issuedByInstructorId: 'instructor-1' },
    });
  });

  it('staff ask for a certificate void instead (a request, nothing voided)', async () => {
    authRole.role = 'staff';
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [logEntry({ id: 'cert-9' })] });
    (approvalsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({});

    renderCertificatesPage();

    fireEvent.click(await screen.findByRole('button', { name: /request void/i }));
    fireEvent.change(screen.getByLabelText(/reason/i), { target: { value: 'Lost by the family' } });
    fireEvent.click(screen.getByRole('button', { name: /ask to void/i }));

    await waitFor(() => expect(approvalsApi.create).toHaveBeenCalledTimes(1));
    expect(approvalsApi.create).toHaveBeenCalledWith({
      requestType: 'certificate_void',
      subjectId: 'cert-9',
      amount: null,
      reasonCode: null,
      note: 'Lost by the family',
      details: { reissue: null },
    });
    expect(certificatesApi.voidIssued).not.toHaveBeenCalled();
  });

  it('shows the void/reissue pair by serial', async () => {
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        logEntry({ id: 'old', serialNumber: 'CS0000009', status: 'void', voidReason: 'Misprint', reissuedAsSerialNumber: 'CS0000010' }),
        logEntry({ id: 'new', serialNumber: 'CS0000010', reissueOfSerialNumber: 'CS0000009' }),
      ],
    });

    renderCertificatesPage();

    expect(await screen.findByText(/replaced by/i)).toBeInTheDocument();
    expect(screen.getByText(/replaces/i)).toBeInTheDocument();
  });
  it.each(['owner', 'admin'])('%s gets Record certificate and Record void', async (role) => {
    authRole.role = role;
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [worklistEntry({ studentName: 'Leo Whitfield' })] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderCertificatesPage();

    expect(await screen.findByText('Leo Whitfield')).toBeInTheDocument();
    // The row and its own action button both carry the label.
    expect(screen.getAllByRole('button', { name: /record certificate/i }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /record void/i })).toBeInTheDocument();
  });
});

// Item 1: worklist instructor filter - NOT a date filter. Default "All",
// dropdown lists only instructors with an actual awaiting student.
describe('Certificates - worklist instructor filter', () => {
  it('defaults to All and shows every awaiting student across instructors', async () => {
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        worklistEntry({ enrollmentId: 'e1', studentName: 'Leo Whitfield', suggestedInstructorId: 'i1', suggestedInstructorName: 'Devon Ashby' }),
        worklistEntry({ enrollmentId: 'e2', studentName: 'Mia Torres', suggestedInstructorId: 'i2', suggestedInstructorName: 'Marcus Webb' }),
      ],
    });

    renderCertificatesPage();

    await waitFor(() => expect(screen.getByText('Leo Whitfield')).toBeInTheDocument());
    expect(screen.getByText('Mia Torres')).toBeInTheDocument();
    expect(screen.queryByText(/showing:/i)).not.toBeInTheDocument();
  });

  it('narrows to one instructor\'s awaiting students when selected, and shows an active-filter indicator', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        worklistEntry({ enrollmentId: 'e1', studentName: 'Leo Whitfield', suggestedInstructorId: 'i1', suggestedInstructorName: 'Devon Ashby' }),
        worklistEntry({ enrollmentId: 'e2', studentName: 'Mia Torres', suggestedInstructorId: 'i2', suggestedInstructorName: 'Marcus Webb' }),
      ],
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Leo Whitfield')).toBeInTheDocument());

    await userEvent.selectOptions(screen.getByLabelText(/instructor/i, { selector: '#worklist-instructor-filter' }), 'i2');

    expect(screen.queryByText('Leo Whitfield')).not.toBeInTheDocument();
    expect(screen.getByText('Mia Torres')).toBeInTheDocument();
    expect(screen.getByText(/showing: marcus webb/i)).toBeInTheDocument();
  });

  it('does not list an instructor with nothing awaiting', async () => {
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [worklistEntry({ suggestedInstructorId: 'i1', suggestedInstructorName: 'Devon Ashby' })],
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Test Student')).toBeInTheDocument());

    const select = document.getElementById('worklist-instructor-filter') as HTMLSelectElement;
    const optionLabels = Array.from(select.options).map((o) => o.textContent);
    expect(optionLabels).toEqual(['All', 'Devon Ashby']);
  });
});

// Item 4 (verification, not a new feature): the record form's issue date
// must default to the enrollment's completion date, not the button-press
// date - see WorklistRow's issueDate initial state.
describe('Certificates - worklist record form issue date default', () => {
  it('defaults the issue date input to entry.completedAt, not today', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [worklistEntry({ studentName: 'Leo Whitfield', completedAt: '2026-07-15' })],
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Leo Whitfield')).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole('button', { name: /record certificate/i })[0]);

    const issueDateInput = screen.getByLabelText(/issue date/i) as HTMLInputElement;
    expect(issueDateInput.value).toBe('2026-07-15');
  });
});

// fix/certificate-completion-dates: the server sends the SCHOOL's day
// (YYYY-MM-DD) - for a 5:30 PM completion in Los Angeles that is the 21st,
// though the stored UTC timestamp is the 22nd. The page shows and pre-fills
// exactly that day, under any browser zone (suite runs under TZ=UTC and
// TZ=America/Los_Angeles).
describe('Certificates - completion date is the day the server sent', () => {
  it('BTW worklist: "Completed" text and the default issue date are the server date', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [worklistEntry({ studentName: 'Evening Student', completedAt: '2026-12-21' })],
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Evening Student')).toBeInTheDocument());
    expect(screen.getByText(/Completed Mon, Dec 21/)).toBeInTheDocument();
    expect(screen.queryByText(/Dec 22/)).not.toBeInTheDocument();

    await userEvent.click(screen.getAllByRole('button', { name: /record certificate/i })[0]);
    expect((screen.getByLabelText(/issue date/i) as HTMLInputElement).value).toBe('2026-12-21');
  });

  it('DE worklist, completed entry: "Completed" text and the default issue date are the server date', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getDeWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        deWorklistEntry({
          enrollmentId: 'de-evening',
          studentName: 'Evening Online',
          deDeliveryMode: 'online',
          readyReason: 'completed',
          readyAt: '2026-12-31',
        }),
      ],
    });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderCertificatesPage();
    await userEvent.click(screen.getByRole('button', { name: /driver education/i }));
    await waitFor(() => expect(screen.getByText('Evening Online')).toBeInTheDocument());
    expect(screen.getByText(/Completed Thu, Dec 31/)).toBeInTheDocument();

    const recordButtons = screen.getAllByRole('button', { name: /^record certificate$/i });
    await userEvent.click(recordButtons[recordButtons.length - 1]);
    expect((screen.getByLabelText(/issue date/i) as HTMLInputElement).value).toBe('2026-12-31');
  });

  it('DE worklist, attendance-complete entry: "4/4 days attended" text and the default issue date are the server date', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getDeWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [deWorklistEntry({ enrollmentId: 'de-class', studentName: 'Class Student', readyAt: '2026-12-20' })],
    });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderCertificatesPage();
    await userEvent.click(screen.getByRole('button', { name: /driver education/i }));
    await waitFor(() => expect(screen.getByText('Class Student')).toBeInTheDocument());
    expect(screen.getByText(/4\/4 days attended Sun, Dec 20/)).toBeInTheDocument();

    const actionButtons = screen.getAllByRole('button', { name: /complete & issue certificate/i });
    await userEvent.click(actionButtons[actionButtons.length - 1]);
    expect((screen.getByLabelText(/issue date/i) as HTMLInputElement).value).toBe('2026-12-20');
  });

  it('a record with no completion date shows no date and leaves the issue date empty, rather than crashing', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [worklistEntry({ studentName: 'Legacy Student', completedAt: null })],
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Legacy Student')).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole('button', { name: /record certificate/i })[0]);
    expect((screen.getByLabelText(/issue date/i) as HTMLInputElement).value).toBe('');
  });
});

// Item 2: issued log instructor filter, and void behavior under it - a void
// has no instructor by construction, so it must appear under All and
// disappear once a specific instructor is selected.
describe('Certificates - issued log instructor filter', () => {
  it('shows a void record under All but hides it once an instructor is selected', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        logEntry({ id: 'c1', studentName: 'Leo Whitfield', instructorId: 'i1', instructorName: 'Devon Ashby' }),
        logEntry({ id: 'c2', status: 'void', studentId: null, studentName: null, instructorId: null, instructorName: null, voidReason: 'Damaged' }),
      ],
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Leo Whitfield')).toBeInTheDocument());
    const table = screen.getByRole('table');
    expect(within(table).getByText('Void', { selector: 'span' })).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText(/instructor/i, { selector: '#log-instructor-filter' }), 'i1');

    expect(screen.getByText('Leo Whitfield')).toBeInTheDocument();
    expect(within(table).queryByText('Void', { selector: 'span' })).not.toBeInTheDocument();
  });

  it('does not list an instructor with nothing issued in the log dropdown', async () => {
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [logEntry({ instructorId: 'i1', instructorName: 'Devon Ashby' })],
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('CS0000001')).toBeInTheDocument());

    const select = document.getElementById('log-instructor-filter') as HTMLSelectElement;
    const optionLabels = Array.from(select.options).map((o) => o.textContent);
    expect(optionLabels).toEqual(['All', 'Devon Ashby']);
  });
});

// Item 3: table/card toggle on the issued log only - the worklist keeps its
// existing expandable-row format regardless of this toggle.
describe('Certificates - issued log view toggle', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('defaults to table view and switches to cards on toggle, leaving the worklist format untouched', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [worklistEntry({ studentName: 'Leo Whitfield' })],
    });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [logEntry({ studentName: 'Ruby Sandoval' })],
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Ruby Sandoval')).toBeInTheDocument());

    expect(screen.getByRole('table')).toBeInTheDocument();
    // Worklist row for Leo Whitfield is still the expandable button format,
    // not a table row - proves the toggle is log-only.
    expect(screen.getAllByRole('button', { name: /record certificate/i }).length).toBeGreaterThan(0);

    await userEvent.click(screen.getByRole('button', { name: /card view/i }));

    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByText('Ruby Sandoval')).toBeInTheDocument();
    // Worklist is unaffected by the log's view toggle.
    expect(screen.getAllByRole('button', { name: /record certificate/i }).length).toBeGreaterThan(0);
  });

  it('persists the selected view across a remount (useSessionState)', async () => {
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [logEntry({ studentName: 'Ruby Sandoval' })],
    });

    const { default: userEvent } = await import('@testing-library/user-event');
    const { unmount } = renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Ruby Sandoval')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /card view/i }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    unmount();

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Ruby Sandoval')).toBeInTheDocument());
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

// Phase 2 of the compliance-records arc: a "View" action opens the digital
// certificate view for an issued record. A void was never handed to a
// student (getCertificateDetail rejects one server-side), so it gets no
// action at all - nothing to view.
describe('Certificates - digital certificate view', () => {
  it('shows a View action for an issued record but not for a void one', async () => {
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        logEntry({ id: 'c1', studentName: 'Ruby Sandoval' }),
        logEntry({ id: 'c2', status: 'void', studentId: null, studentName: null, instructorId: null, instructorName: null, voidReason: 'Lost' }),
      ],
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Ruby Sandoval')).toBeInTheDocument());

    expect(screen.getAllByRole('button', { name: /^view$/i })).toHaveLength(1);
  });

  it('opens the certificate view with the assembled document when View is clicked', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [logEntry({ id: 'c1', studentName: 'Ruby Sandoval' })],
    });
    (certificatesApi.getDetail as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: 'c1',
        serialNumber: 'CS0000001',
        formType: 'DL_400D',
        status: 'issued',
        issueDateLocal: 'August 1, 2026',
        school: {
          businessName: 'Budget Driving School',
          licenseNumber: 'E1234',
          addressLine1: '123 Main St',
          addressLine2: null,
          city: 'Sacramento',
          state: 'CA',
          zipCode: '95814',
          phone: '916-555-0100',
        },
        student: { fullName: 'Ruby Sandoval', dateOfBirthLocal: 'May 10, 2009' },
        completionDateLocal: 'July 30, 2026',
        instructor: { fullName: 'Devon Ashby', licenseNumber: 'INS-1' },
      },
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Ruby Sandoval')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /^view$/i }));

    expect(await screen.findByText('Certificate of Completion of Behind-The-Wheel Training')).toBeInTheDocument();
    expect(screen.getByText('Budget Driving School')).toBeInTheDocument();
    expect(screen.getByText(/DMV License No\. E1234/)).toBeInTheDocument();
    expect(screen.getAllByText('Devon Ashby').length).toBeGreaterThan(0);
    expect(screen.getByText(/Serial No\. CS0000001/)).toBeInTheDocument();
  });

  it('renders the DL 400B/DL 400C titles for a DE certificate', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [logEntry({ id: 'c-de-1', studentName: 'Ruby Sandoval', formType: 'DL_400B' })],
    });
    (certificatesApi.getDetail as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: {
        id: 'c-de-1',
        serialNumber: 'CS0000002',
        formType: 'DL_400B',
        status: 'issued',
        issueDateLocal: 'August 1, 2026',
        school: {
          businessName: 'Budget Driving School',
          licenseNumber: 'E1234',
          addressLine1: '123 Main St',
          addressLine2: null,
          city: 'Sacramento',
          state: 'CA',
          zipCode: '95814',
          phone: '916-555-0100',
        },
        student: { fullName: 'Ruby Sandoval', dateOfBirthLocal: 'May 10, 2009' },
        completionDateLocal: 'July 30, 2026',
        instructor: { fullName: 'Devon Ashby', licenseNumber: 'INS-1' },
      },
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Ruby Sandoval')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /^view$/i }));

    expect(await screen.findByText('Certificate of Completion of Driver Education (Classroom)')).toBeInTheDocument();
  });
});

// Item 1: DE tab reuses the Students-page Tabs pattern to switch which
// program's worklist is active. Item 2: the DE worklist surfaces
// cohort-completed/attendance-complete DE students, with the readyReason
// discriminating a combined "Complete & issue" action from a plain
// "Record certificate" one.
describe('Certificates - Driver Education tab and worklist', () => {
  it('defaults to the BTW tab, and switching to Driver Education loads the DE worklist instead', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [worklistEntry({ studentName: 'Leo Whitfield' })],
    });
    (certificatesApi.getDeWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [deWorklistEntry({ studentName: 'Ada Chen' })],
    });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Leo Whitfield')).toBeInTheDocument());
    expect(screen.queryByText('Ada Chen')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /driver education/i }));

    await waitFor(() => expect(screen.getByText('Ada Chen')).toBeInTheDocument());
    expect(screen.queryByText('Leo Whitfield')).not.toBeInTheDocument();
    expect(screen.getByText('Ready for issuance')).toBeInTheDocument();
  });

  it('offers "Complete & issue certificate" for an attendance_complete entry, and calls the combined action on submit', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getDeWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        deWorklistEntry({
          enrollmentId: 'de-1',
          studentName: 'Ada Chen',
          readyReason: 'attendance_complete',
          readyAt: '2026-08-10',
        }),
      ],
    });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.completeAndIssueDeCertificate as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: { enrollment: {}, certificate: {} },
    });

    renderCertificatesPage();
    await userEvent.click(screen.getByRole('button', { name: /driver education/i }));
    await waitFor(() => expect(screen.getByText('Ada Chen')).toBeInTheDocument());

    const actionButtons = screen.getAllByRole('button', { name: /complete & issue certificate/i });
    await userEvent.click(actionButtons[actionButtons.length - 1]);

    const issueDateInput = screen.getByLabelText(/issue date/i) as HTMLInputElement;
    expect(issueDateInput.value).toBe('2026-08-10');

    await userEvent.type(screen.getByLabelText(/serial number/i), 'CS-DE-1');
    await userEvent.click(screen.getByRole('button', { name: /^complete & issue$/i }));

    await waitFor(() =>
      expect(certificatesApi.completeAndIssueDeCertificate).toHaveBeenCalledWith(
        'de-1',
        expect.objectContaining({ serialNumber: 'CS-DE-1', issueDate: '2026-08-10' })
      )
    );
  });

  it('offers the plain "Record certificate" form for a completed entry, and calls the ordinary record action on submit', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getDeWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        deWorklistEntry({
          enrollmentId: 'de-2',
          studentName: 'Priya Nair',
          deDeliveryMode: 'online',
          readyReason: 'completed',
          readyAt: '2026-08-05',
        }),
      ],
    });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.record as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    renderCertificatesPage();
    await userEvent.click(screen.getByRole('button', { name: /driver education/i }));
    await waitFor(() => expect(screen.getByText('Priya Nair')).toBeInTheDocument());

    const recordButtons = screen.getAllByRole('button', { name: /^record certificate$/i });
    await userEvent.click(recordButtons[recordButtons.length - 1]);
    await userEvent.type(screen.getByLabelText(/serial number/i), 'CS-DE-2');
    await userEvent.click(screen.getByRole('button', { name: /^record$/i }));

    await waitFor(() =>
      expect(certificatesApi.record).toHaveBeenCalledWith(
        'de-2',
        expect.objectContaining({ serialNumber: 'CS-DE-2', issueDate: '2026-08-05' })
      )
    );
  });
});

// fix/no-certificate-when-withdrawn (docs/ARCHITECTURE.md §13): the program was
// withdrawn in another window while this list was open.
describe('Certificates - a refusal: why is readable, and the list is loaded again', () => {
  const WITHDRAWN = 'This program was withdrawn, so no certificate can be issued. Reopen the program first.';
  const refusal = { response: { status: 409, data: { success: false, error: WITHDRAWN } } };
  const mocked = (fn: unknown) => fn as ReturnType<typeof vi.fn>;
  const issueForm = async (name: string, submit: RegExp) => {
    fireEvent.click((await screen.findByText(name)).closest('button')!);
    fireEvent.change(await screen.findByLabelText(/serial number/i), { target: { value: 'CS-1' } });
    fireEvent.click(screen.getByRole('button', { name: submit }));
  };

  beforeEach(() => {
    mocked(certificatesApi.getWorklist).mockResolvedValue({ data: [] });
    mocked(certificatesApi.getLog).mockResolvedValue({ data: [] });
  });

  it('complete and issue: the message stays on the open row, on no other one, and the row goes when it is closed', async () => {
    const ada = deWorklistEntry({ enrollmentId: 'de-1', studentName: 'Ada Fake' });
    const ben = deWorklistEntry({ enrollmentId: 'de-2', studentName: 'Ben Fake' });
    mocked(certificatesApi.getDeWorklist).mockResolvedValueOnce({ data: [ada, ben] }).mockResolvedValue({ data: [ben] });
    mocked(certificatesApi.completeAndIssueDeCertificate).mockRejectedValue(refusal);
    renderCertificatesPage();
    fireEvent.click(screen.getByRole('button', { name: /driver education/i }));
    await issueForm('Ada Fake', /^complete & issue$/i);

    expect(await screen.findByText(WITHDRAWN)).toBeInTheDocument();
    await waitFor(() => expect(certificatesApi.getDeWorklist).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByText(WITHDRAWN)).toBeInTheDocument();
    expect(screen.getByText('Ada Fake').compareDocumentPosition(screen.getByText('Ben Fake')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.click(screen.getByText('Ben Fake').closest('button')!);
    expect(screen.queryByText('Ada Fake')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/serial number/i)).toHaveValue('');
    expect(screen.queryByText(WITHDRAWN)).not.toBeInTheDocument();
  });

  it('the last row of the list: the message stays, and "Nothing ready" comes only after closing it', async () => {
    mocked(certificatesApi.getDeWorklist)
      .mockResolvedValueOnce({ data: [deWorklistEntry({ studentName: 'Ada Fake' })] })
      .mockResolvedValue({ data: [] });
    mocked(certificatesApi.completeAndIssueDeCertificate).mockRejectedValue(refusal);
    renderCertificatesPage();
    fireEvent.click(screen.getByRole('button', { name: /driver education/i }));
    await issueForm('Ada Fake', /^complete & issue$/i);
    await waitFor(() => expect(certificatesApi.getDeWorklist).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByText(WITHDRAWN)).toBeInTheDocument();
    fireEvent.click(screen.getByText('Ada Fake').closest('button')!);
    expect(screen.getByText('Nothing ready for issuance')).toBeInTheDocument();
  });

  it('behind the wheel: the same', async () => {
    mocked(certificatesApi.getWorklist)
      .mockResolvedValueOnce({ data: [worklistEntry({ studentName: 'Cid Fake' })] })
      .mockResolvedValue({ data: [] });
    mocked(certificatesApi.record).mockRejectedValue(refusal);
    renderCertificatesPage();
    await issueForm('Cid Fake', /^record$/i);
    await waitFor(() => expect(certificatesApi.getWorklist).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByText(WITHDRAWN)).toBeInTheDocument();
  });

  it('staff who prepare one read it too', async () => {
    authRole.role = 'staff';
    mocked(certificatesApi.getDeWorklist)
      .mockResolvedValueOnce({ data: [deWorklistEntry({ studentName: 'Ada Fake' })] })
      .mockResolvedValue({ data: [] });
    mocked(approvalsApi.create).mockRejectedValue(refusal);
    renderCertificatesPage();
    fireEvent.click(screen.getByRole('button', { name: /driver education/i }));
    await issueForm('Ada Fake', /^send for review$/i);
    await waitFor(() => expect(certificatesApi.getDeWorklist).toHaveBeenCalledTimes(2));
    expect(screen.getByText(WITHDRAWN)).toBeInTheDocument();
  });

  it('issued: the row is closed and goes, as before', async () => {
    mocked(certificatesApi.getDeWorklist)
      .mockResolvedValueOnce({ data: [deWorklistEntry({ studentName: 'Ada Fake' })] })
      .mockResolvedValue({ data: [] });
    mocked(certificatesApi.completeAndIssueDeCertificate).mockResolvedValue({ data: {} });
    renderCertificatesPage();
    fireEvent.click(screen.getByRole('button', { name: /driver education/i }));
    await issueForm('Ada Fake', /^complete & issue$/i);
    await waitFor(() => expect(screen.queryByText('Ada Fake')).not.toBeInTheDocument());
  });
});

// Item 3: ONE unified log, filterable by program - not a data split.
describe('Certificates - unified log program filter', () => {
  it('shows both BTW and DE certificates under All, and narrows to only DE form types when filtered', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        logEntry({ id: 'c-btw', studentName: 'Leo Whitfield', formType: 'DL_400D' }),
        logEntry({ id: 'c-de-classroom', studentName: 'Ada Chen', formType: 'DL_400B' }),
        logEntry({ id: 'c-de-online', studentName: 'Priya Nair', formType: 'DL_400C' }),
      ],
    });

    renderCertificatesPage();
    await waitFor(() => expect(screen.getByText('Leo Whitfield')).toBeInTheDocument());
    expect(screen.getByText('Ada Chen')).toBeInTheDocument();
    expect(screen.getByText('Priya Nair')).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText(/program/i, { selector: '#log-program-filter' }), 'de');

    expect(screen.queryByText('Leo Whitfield')).not.toBeInTheDocument();
    expect(screen.getByText('Ada Chen')).toBeInTheDocument();
    expect(screen.getByText('Priya Nair')).toBeInTheDocument();
  });
});

// fix/date-display (docs/ARCHITECTURE.md section 62): "Record void"
// defaults its date to the SCHOOL's today (tenantNow.today = 2026-09-01),
// never the browser's UTC date. The browser clock is pinned to a moment when
// the UTC date differs from the school's: 7pm in Los Angeles (already Sep 2
// in UTC - the old default suggested tomorrow) and 9am in Auckland (still
// Aug 31 in UTC - the old default suggested yesterday).
for (const zone of [
  { tz: 'America/Los_Angeles', utcMidnightLocalDay: 31, pinnedLocalHour: 19 },
  { tz: 'Pacific/Auckland', utcMidnightLocalDay: 1, pinnedLocalHour: 9 },
]) {
  describe(`Certificates "Record void" default date - browser in ${zone.tz} (fix/date-display)`, () => {
    const ORIGINAL_TZ = process.env.TZ;
    beforeEach(() => {
      process.env.TZ = zone.tz;
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 8, 1, zone.pinnedLocalHour, 0, 0)); // Sep 1, local
      (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
      (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    });
    afterEach(() => {
      vi.useRealTimers();
      process.env.TZ = ORIGINAL_TZ;
    });

    it('the time-zone switch is really in effect', () => {
      expect(new Date('2026-09-01T00:00:00.000Z').getDate()).toBe(zone.utcMidnightLocalDay);
    });

    it('the browser clock really disagrees with the school day here (otherwise this proves nothing)', () => {
      expect(new Date().toISOString().slice(0, 10)).not.toBe('2026-09-01');
    });

    it('the void form\'s date defaults to the school\'s today, 2026-09-01', async () => {
      renderCertificatesPage();

      fireEvent.click(await screen.findByRole('button', { name: /record void/i }));

      expect(screen.getByLabelText('Date')).toHaveValue('2026-09-01');
    });
  });
}

// A button can't hold another one: the student and the button beside them are
// two, and both open and close the form, by mouse and by keyboard.
describe('Certificates - the two buttons of a worklist row', () => {
  it.each([
    ['behind the wheel', 'Leo Whitfield', /record certificate/i],
    ['drivers ed', 'Mia Torres', /complete & issue certificate/i],
  ])('%s: apart from each other, both reached with Tab, both open and close the form', async (kind, student, action) => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (certificatesApi.getWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [worklistEntry({ studentName: 'Leo Whitfield' })] });
    (certificatesApi.getDeWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [deWorklistEntry({ studentName: 'Mia Torres' })] });
    (certificatesApi.getLog as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    const user = userEvent.setup();
    renderCertificatesPage();
    if (kind === 'drivers ed') await user.click(screen.getByRole('button', { name: /driver education/i }));

    const row = await screen.findByRole('button', { name: new RegExp(`^${student}`) });
    const beside = screen.getAllByRole('button', { name: action }).find((b) => b !== row)!;
    expect(document.querySelector('button button')).toBeNull();
    expect(row.parentElement).toBe(beside.parentElement);
    // Only the student is read out for the row, not the button beside them.
    expect(row).not.toHaveAccessibleName(action);

    row.focus();
    await user.tab();
    expect(beside).toHaveFocus();
    await user.tab({ shift: true });
    expect(row).toHaveFocus();

    for (const button of [row, beside]) {
      button.focus();
      await user.keyboard('{Enter}');
      expect(screen.getByLabelText(/serial number/i)).toBeInTheDocument();
      expect(button).toHaveAttribute('aria-expanded', 'true');
      await user.keyboard(' ');
      expect(screen.queryByLabelText(/serial number/i)).not.toBeInTheDocument();
    }
  });
});

// What is saved is what was saved before the windows became glass (docs/ARCHITECTURE.md §133).
describe('Certificates - the windows of the log', () => {
  const open = async (role: string, name: RegExp, entry: Partial<CertificateLogEntry> = {}) => {
    authRole.role = role;
    for (const list of [certificatesApi.getWorklist, certificatesApi.getDeWorklist]) vi.mocked(list).mockResolvedValue({ data: [] } as never);
    vi.mocked(certificatesApi.getLog).mockResolvedValue({ data: [logEntry(entry)] } as never);
    renderCertificatesPage();
    fireEvent.click((await screen.findAllByRole('button', { name }))[0]);
    const it = screen.getByRole('dialog');
    expect(it).toHaveClass('window-glass');
    return it;
  };
  const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
  afterEach(() => {
    authRole.role = 'owner';
  });

  it('Void: the serial in letters that are easy to tell apart, a reason first, and once on a double press', async () => {
    vi.mocked(certificatesApi.voidIssued).mockResolvedValue({ success: true } as never);
    const it = await open('owner', /^Void$/);
    expect(within(it).getByText('CS0000001')).toHaveClass('font-mono');
    const save = within(it).getByRole('button', { name: 'Void' });
    expect(save).toBeDisabled();
    type('Reason (required)', ' Misprinted name ');
    fireEvent.click(save);
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(vi.mocked(certificatesApi.voidIssued).mock.calls).toEqual([['cert-1', { reason: 'Misprinted name', reissue: null }]]);
  });

  it('Void & reissue: the new serial, its date and the instructor', async () => {
    vi.mocked(certificatesApi.voidIssued).mockResolvedValue({ success: true } as never);
    const it = await open('owner', /^Void$/);
    type('Reason (required)', 'Wrong date');
    fireEvent.click(within(it).getByRole('checkbox', { name: /Issue a replacement certificate/ }));
    const save = within(it).getByRole('button', { name: 'Void & reissue' });
    expect(save).toBeDisabled();
    type('New serial number', ' CS0000002 ');
    expect(screen.getByLabelText('New serial number')).toHaveClass('font-mono');
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(vi.mocked(certificatesApi.voidIssued).mock.calls).toEqual([
      ['cert-1', { reason: 'Wrong date', reissue: { serialNumber: 'CS0000002', issueDate: '2026-09-01', issuedByInstructorId: 'instructor-1' } }],
    ]);
  });

  it('staff ask for it: nothing is voided', async () => {
    vi.mocked(approvalsApi.create).mockResolvedValue({ success: true } as never);
    const it = await open('staff', /^Request void$/);
    expect(it).toHaveTextContent('An owner or admin approves this before anything changes');
    type('Reason (required)', 'Misprint');
    fireEvent.click(within(it).getByRole('button', { name: 'Ask to void' }));
    await waitFor(() => expect(approvalsApi.create).toHaveBeenCalledTimes(1));
    expect(vi.mocked(approvalsApi.create).mock.calls[0][0]).toMatchObject({ details: { reissue: null }, note: 'Misprint' });
    expect(certificatesApi.voidIssued).not.toHaveBeenCalled();
  });

  it('a typed reason is asked about before it is lost', async () => {
    const it = await open('owner', /^Void$/);
    type('Reason (required)', 'Misprint');
    fireEvent.keyDown(it, { key: 'Escape' });
    fireEvent.click(await screen.findByRole('button', { name: 'Keep editing' }));
    expect(screen.getByLabelText('Reason (required)')).toHaveValue('Misprint');
  });

  it('the certificate itself: a window, and Print opens the page for the printer', async () => {
    const print = vi.spyOn(window, 'open').mockReturnValue(null);
    vi.mocked(certificatesApi.getDetail).mockResolvedValue({
      data: { id: 'cert-1', serialNumber: 'CS0000001', formType: 'DL_400D', issueDateLocal: 'August 1, 2026', completionDateLocal: 'August 1, 2026', school: { businessName: 'Test School' }, student: { fullName: 'Test Student' }, instructor: { fullName: 'Devon Ashby' } },
    } as never);
    const it = await open('owner', /^View/);
    expect(await within(it).findByText('Test School')).toBeInTheDocument();
    fireEvent.click(within(it).getByRole('button', { name: 'Print' }));
    expect(print).toHaveBeenCalledWith('/certificates/cert-1/print', '_blank', 'noopener');
    fireEvent.click(screen.getByTestId('menu-veil'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
