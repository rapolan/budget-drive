import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { ArchivePage } from './Archive';
import { archiveReasonText } from '@/utils/archiveReasonText';
import { studentsApi } from '@/api';
import type { ArchiveReadyEntry, HeldStudentEntry, ArchivedStudentEntry } from '@/api/students';

const tenant = vi.hoisted(() => ({ tenantNow: { timezone: 'America/Los_Angeles' } as { timezone: string } | null }));
vi.mock('@/contexts/TenantContext', () => ({ useTenant: () => tenant }));

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    studentsApi: {
      ...actual.studentsApi,
      getArchiveWorklist: vi.fn(),
      getHeldStudents: vi.fn(),
      getArchived: vi.fn(),
      archive: vi.fn(),
      archiveHold: vi.fn(),
      clearArchiveHold: vi.fn(),
      restore: vi.fn(),
    },
  };
});

function worklistEntry(overrides: Partial<ArchiveReadyEntry> = {}): ArchiveReadyEntry {
  return {
    studentId: 'student-1',
    studentName: 'Ada Chen',
    reason: 'permit_expired',
    reasonDate: '2020-01-01',
    programTypes: ['driver_training'],
    ...overrides,
  };
}

function heldEntry(overrides: Partial<HeldStudentEntry> = {}): HeldStudentEntry {
  return {
    studentId: 'student-2',
    studentName: 'Leo Whitfield',
    archiveHoldReason: 'Returning in the fall',
    archiveHeldAt: '2026-06-01T00:00:00.000Z',
    archiveHeldByName: 'Devon Ashby',
    ...overrides,
  };
}

function archivedEntry(overrides: Partial<ArchivedStudentEntry> = {}): ArchivedStudentEntry {
  return {
    studentId: 'student-3',
    studentName: 'Ruby Sandoval',
    archivedAt: '2026-03-15T00:00:00.000Z',
    archiveHash: 'abc123',
    archiveLedgerTxid: null,
    programTypes: ['driver_training'],
    ...overrides,
  };
}

function renderArchivePage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ArchivePage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  (studentsApi.getHeldStudents as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
  (studentsApi.getArchived as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
});

afterEach(() => {
  cleanup();
});

describe('Archive - eligibility worklist', () => {
  it('defaults to the worklist tab and shows an eligible student with its reason', async () => {
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [worklistEntry()],
    });

    renderArchivePage();

    await waitFor(() => expect(screen.getByText('Ada Chen')).toBeInTheDocument());
    expect(screen.getByText(/permit expired/i)).toBeInTheDocument();
  });

  it('archiving a worklist row calls the archive endpoint and removes it from the list on refetch', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: [worklistEntry()] })
      .mockResolvedValueOnce({ data: [] });
    (studentsApi.archive as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    renderArchivePage();
    await waitFor(() => expect(screen.getByText('Ada Chen')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /^archive$/i }));

    await waitFor(() => expect(studentsApi.archive).toHaveBeenCalledWith('student-1'));
    await waitFor(() => expect(screen.queryByText('Ada Chen')).not.toBeInTheDocument());
  });

  it.each([
    ['one student', /^archive$/i],
    ['all of them', /^archive all 2 eligible$/i],
  ])('archiving %s that fails says who and why, and they stay in the list', async (_, button) => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [worklistEntry(), worklistEntry({ studentId: 'student-9', studentName: 'Bo Other' })] });
    (studentsApi.archive as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      Object.assign(new Error('Request failed'), { isAxiosError: true, response: { status: 500, data: { success: false, error: 'The record could not be sealed.' } } })
    ).mockResolvedValue({ data: {} });
    renderArchivePage();
    await waitFor(() => expect(screen.getByText('Ada Chen')).toBeInTheDocument());

    await userEvent.click(screen.getAllByRole('button', { name: button })[0]);
    expect(await screen.findByRole('alert')).toHaveTextContent('Ada Chen was not archived. The record could not be sealed.');
    expect(screen.getByText('Ada Chen')).toBeInTheDocument();
    expect(studentsApi.archive).toHaveBeenCalledTimes(1);

    // Gone as soon as it is tried again.
    await userEvent.click(screen.getAllByRole('button', { name: button })[0]);
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('holding a student requires a reason and calls archiveHold with it', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [worklistEntry()],
    });
    (studentsApi.archiveHold as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    renderArchivePage();
    await waitFor(() => expect(screen.getByText('Ada Chen')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /hold active/i }));
    const confirmButton = screen.getByRole('button', { name: /confirm hold/i });
    expect(confirmButton).toBeDisabled();

    await userEvent.type(screen.getByPlaceholderText(/family said/i), 'Returning in spring');
    expect(confirmButton).not.toBeDisabled();

    await userEvent.click(confirmButton);
    await waitFor(() =>
      expect(studentsApi.archiveHold).toHaveBeenCalledWith('student-1', 'Returning in spring')
    );
  });

  it('shows an "Archive all N eligible" bulk action when the worklist is non-empty', async () => {
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [worklistEntry(), worklistEntry({ studentId: 'student-4', studentName: 'Priya Nair' })],
    });

    renderArchivePage();

    await waitFor(() => expect(screen.getByText(/archive all 2 eligible/i)).toBeInTheDocument());
  });

  const three = ['Ada Chen', 'Priya Nair', 'Theo Vance'].map((studentName, i) => worklistEntry({ studentId: `student-${i + 1}`, studentName }));
  const refusal = (code: string, status = 409) => Object.assign(new Error(code), { response: { status, data: { success: false, error: code, code } } });

  it('"Archive all" goes on past one that somebody else just archived, and loads the list again', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: three }).mockResolvedValueOnce({ data: [] });
    (studentsApi.archive as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(refusal('STUDENT_ALREADY_ARCHIVED')).mockResolvedValueOnce({ data: {} });
    renderArchivePage();

    await userEvent.click(await screen.findByRole('button', { name: /archive all 3 eligible/i }));

    await waitFor(() => expect(screen.getByText('Nothing ready to archive')).toBeInTheDocument());
    expect((studentsApi.archive as ReturnType<typeof vi.fn>).mock.calls).toEqual([['student-1'], ['student-2'], ['student-3']]);
  });

  it('"Archive all" still stops at any other refusal, and the list shows who is left', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: three }).mockResolvedValueOnce({ data: three.slice(1) });
    (studentsApi.archive as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: {} }).mockRejectedValueOnce(refusal('STUDENT_STILL_OWES'));
    renderArchivePage();

    await userEvent.click(await screen.findByRole('button', { name: /archive all 3 eligible/i }));

    await waitFor(() => expect(screen.queryByText('Ada Chen')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: /archive all 2 eligible/i })).toBeEnabled();
    expect(studentsApi.archive).toHaveBeenCalledTimes(2);
  });

  it('one that somebody else just archived leaves the list', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: [worklistEntry()] }).mockResolvedValueOnce({ data: [] });
    (studentsApi.archive as ReturnType<typeof vi.fn>).mockRejectedValueOnce(refusal('STUDENT_ALREADY_ARCHIVED'));
    renderArchivePage();

    await userEvent.click(await screen.findByRole('button', { name: /^archive$/i }));

    await waitFor(() => expect(screen.queryByText('Ada Chen')).not.toBeInTheDocument());
  });
});

describe('Archive - held tab', () => {
  it('lists a held student with its reason and clears the hold on click', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getHeldStudents as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ data: [heldEntry()] })
      .mockResolvedValueOnce({ data: [] });
    (studentsApi.clearArchiveHold as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    renderArchivePage();
    await userEvent.click(screen.getByRole('tab', { name: /held/i }));

    await waitFor(() => expect(screen.getByText('Leo Whitfield')).toBeInTheDocument());
    expect(screen.getByText(/returning in the fall/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /clear hold/i }));
    await waitFor(() => expect(studentsApi.clearArchiveHold).toHaveBeenCalledWith('student-2'));
  });

  it('shows an empty state when nothing is held', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderArchivePage();
    await userEvent.click(screen.getByRole('tab', { name: /held/i }));

    expect(await screen.findByText(/nothing held/i)).toBeInTheDocument();
  });
});

describe('Archive - sealed archive tab', () => {
  it('groups sealed records by year, newest first, with the newest year expanded by default', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getArchived as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        archivedEntry({ studentId: 's1', studentName: 'Newest 2026', archivedAt: '2026-03-15T00:00:00.000Z' }),
        archivedEntry({ studentId: 's2', studentName: 'Older 2020', archivedAt: '2020-06-01T00:00:00.000Z' }),
      ],
    });

    renderArchivePage();
    await userEvent.click(screen.getByRole('tab', { name: /sealed archive/i }));

    expect(await screen.findByText('2026')).toBeInTheDocument();
    expect(screen.getByText('2020')).toBeInTheDocument();
    // Newest year (2026) defaults expanded - its student is visible.
    expect(screen.getByText('Newest 2026')).toBeInTheDocument();
    // Older year (2020) defaults collapsed - its student is not rendered.
    expect(screen.queryByText('Older 2020')).not.toBeInTheDocument();

    await userEvent.click(screen.getByText('2020'));
    expect(await screen.findByText('Older 2020')).toBeInTheDocument();
  });

  it.each([
    // 10 PM in Los Angeles on the last day of a month and of a year: the next day in UTC.
    ['a month', '2026-04-01T05:00:00.000Z', 'America/Los_Angeles', '2026', 'March', 'Tue, Mar 31'],
    ['a year', '2027-01-01T06:00:00.000Z', 'America/Los_Angeles', '2026', 'December', 'Thu, Dec 31'],
    ['a year, at a school further east', '2027-01-01T06:00:00.000Z', 'America/New_York', '2027', 'January', 'Fri, Jan 1'],
  ])("the school's own day at the end of %s", async (_end, archivedAt, timezone, year, monthName, sealed) => {
    const { default: userEvent } = await import('@testing-library/user-event');
    tenant.tenantNow = { timezone };
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getArchived as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [archivedEntry({ archivedAt })] });

    renderArchivePage();
    await userEvent.click(screen.getByRole('tab', { name: /sealed archive/i }));

    expect(await screen.findByText(year)).toBeInTheDocument();
    expect(screen.getByText(monthName)).toBeInTheDocument();
    expect(screen.getByText(new RegExp(`sealed ${sealed}`))).toBeInTheDocument();
  });

  it('shows "hash recorded - not yet anchored" for a sealed record with no ledger txid', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getArchived as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [archivedEntry()],
    });

    renderArchivePage();
    await userEvent.click(screen.getByRole('tab', { name: /sealed archive/i }));

    expect(await screen.findByText(/hash recorded - not yet anchored/i)).toBeInTheDocument();
  });

  it('restoring a sealed record is confirm-guarded and calls restore only after confirming', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    (studentsApi.getArchived as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [archivedEntry()],
    });
    (studentsApi.restore as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });

    renderArchivePage();
    await userEvent.click(screen.getByRole('tab', { name: /sealed archive/i }));
    await waitFor(() => expect(screen.getByText('Ruby Sandoval')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: /restore to active/i }));
    expect(studentsApi.restore).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: /confirm restore/i }));
    await waitFor(() => expect(studentsApi.restore).toHaveBeenCalledWith('student-3'));
  });
});

describe('Archive - withdrawn and dropped students (docs/ARCHITECTURE.md section 67)', () => {
  it('row text: withdrawn with its reason and grace, dropped with "balance settled"', () => {
    expect(
      archiveReasonText(
        worklistEntry({ reason: 'withdrawn', reasonDate: '2027-03-03', withdrawnReason: 'Moved away', graceDays: 90 })
      )
    ).toBe('Withdrawn Wed, Mar 3 - Moved away, 90+ days ago');
    expect(
      archiveReasonText(worklistEntry({ reason: 'withdrawn', reasonDate: '2027-03-03', withdrawnReason: null, graceDays: 120 }))
    ).toBe('Withdrawn Wed, Mar 3, 120+ days ago');
    expect(
      archiveReasonText(worklistEntry({ reason: 'closed_out', reasonDate: '2026-12-03', closeOutReasonCode: 'moved_away' }))
    ).toBe('Dropped Thu, Dec 3 - Moved away - balance settled');
  });

  it('shows the dropped row and "N students waiting on an unpaid balance" linking to Payments', async () => {
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [worklistEntry({ reason: 'closed_out', reasonDate: '2026-12-03', closeOutReasonCode: 'switched_school' })],
      waitingOnBalance: { count: 2 },
    });

    renderArchivePage();

    expect(await screen.findByText('Dropped Thu, Dec 3 - Switched to another school - balance settled - BTW')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: '2 students waiting on an unpaid balance' });
    expect(link).toHaveAttribute('href', '/payments');
  });

  it('shows "N waiting on a refund" linking to Payments, and the unknown-balance count', async () => {
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [],
      waitingOnBalance: { count: 0 },
      waitingOnRefund: { count: 3 },
      waitingOnUnknownBalance: { count: 1 },
    });

    renderArchivePage();

    const link = await screen.findByRole('link', { name: '3 students waiting on a refund' });
    expect(link).toHaveAttribute('href', '/payments');
    expect(screen.getByText(/1 student waiting on an unknown balance/)).toBeInTheDocument();
    expect(screen.queryByText(/waiting on an unpaid balance/i)).not.toBeInTheDocument();
  });

  it('says "1 student" in the singular, and shows nothing when nobody is waiting', async () => {
    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      data: [],
      waitingOnBalance: { count: 1 },
    });
    renderArchivePage();
    expect(await screen.findByRole('link', { name: '1 student waiting on an unpaid balance' })).toBeInTheDocument();
    cleanup();

    (studentsApi.getArchiveWorklist as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ data: [], waitingOnBalance: { count: 0 } });
    renderArchivePage();
    await waitFor(() => expect(studentsApi.getArchiveWorklist).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/waiting on an unpaid balance/i)).not.toBeInTheDocument();
  });
});
