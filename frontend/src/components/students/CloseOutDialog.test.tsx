import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CloseOutDialog } from './CloseOutDialog';
import { studentsApi } from '@/api';
import type { CloseOutPreview } from '@/api/students';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    studentsApi: { ...actual.studentsApi, getCloseOutPreview: vi.fn(), closeOut: vi.fn() },
  };
});

const previewMock = () => studentsApi.getCloseOutPreview as ReturnType<typeof vi.fn>;
const closeOutMock = () => studentsApi.closeOut as ReturnType<typeof vi.fn>;

function preview(overrides: Partial<CloseOutPreview> = {}): CloseOutPreview {
  return {
    studentId: 'student-1',
    studentName: 'Pat Example',
    available: true,
    unavailableReason: null,
    enrollmentsToWithdraw: [
      { id: 'enr-btw', programType: 'driver_training' },
      { id: 'enr-de', programType: 'driver_education' },
    ],
    pastLessonsKept: 3,
    futureLessons: [
      {
        id: 'lesson-soon',
        enrollmentId: 'enr-btw',
        instructorId: 'inst-1',
        instructorName: 'Dana Coach',
        // School-local strings straight from the server: rendered, never converted.
        date: '2027-03-01',
        startTime: '09:00:00',
        endTime: '11:00:00',
        withinLateWindow: true,
      },
      {
        id: 'lesson-later',
        enrollmentId: 'enr-btw',
        instructorId: 'inst-1',
        instructorName: 'Dana Coach',
        date: '2027-03-15',
        startTime: '14:30:00',
        endTime: '16:30:00',
        withinLateWindow: false,
      },
    ],
    lateWindowHours: 24,
    lateFeeAmount: 40,
    totalOwed: 150,
    owedByEnrollment: [{ enrollmentId: 'enr-btw', programType: 'driver_training', outstanding: 150 }],
    canNotifyStudent: true,
    ...overrides,
  };
}

function renderDialog() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onClose = vi.fn();
  const onClosedOut = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <CloseOutDialog student={{ id: 'student-1', fullName: 'Pat Example' }} onClose={onClose} onClosedOut={onClosedOut} />
    </QueryClientProvider>
  );
  return { onClose, onClosedOut };
}

const confirmButton = () => screen.getByRole('button', { name: /^close out student$/i });
const chooseReason = (value: string) =>
  fireEvent.change(screen.getByLabelText(/why is this student leaving/i), { target: { value } });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('CloseOutDialog', () => {
  it('summarises everything before confirming: withdrawals, cancellations, kept past lessons, owed, not archived', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview() });
    renderDialog();

    expect(await screen.findByText(/withdraw behind-the-wheel and driver education enrollments/i)).toBeInTheDocument();
    expect(screen.getByText(/cancel 2 upcoming lessons/i)).toBeInTheDocument();
    expect(screen.getByText(/keep 3 past lessons on record, unchanged/i)).toBeInTheDocument();
    expect(screen.getByText('Keep $150.00 owed')).toBeInTheDocument();
    expect(screen.getByText('Not archive the student yet')).toBeInTheDocument();
    expect(
      screen.getByText("Because $150.00 is still owed, this student stays in your lists until it's paid or written off.")
    ).toBeInTheDocument();
    // The lessons show the server's school-local date and time as-is.
    expect(screen.getByText(/Mon, Mar 1, 9:00 AM - Dana Coach/)).toBeInTheDocument();
    expect(screen.getByText(/Mon, Mar 15, 2:30 PM - Dana Coach/)).toBeInTheDocument();
    expect(closeOutMock()).not.toHaveBeenCalled();
  });

  it('requires a reason, and a note for Other', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview() });
    renderDialog();
    await screen.findByText(/cancel 2 upcoming lessons/i);

    expect(confirmButton()).toBeDisabled();
    chooseReason('other');
    expect(screen.getByText('Note (required for Other)')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/note \(required for other\)/i), { target: { value: 'Family moving' } });
    expect(confirmButton()).toBeEnabled();
  });

  it('keep owed (the default): sends keep_owed, no fee flags, no email, what the dialog showed', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview() });
    closeOutMock().mockResolvedValue({ success: true, data: { closeOutId: 'co-1', archived: false } });
    const { onClose, onClosedOut } = renderDialog();
    await screen.findByText(/cancel 2 upcoming lessons/i);

    chooseReason('moved_away');
    fireEvent.click(confirmButton());

    await waitFor(() =>
      expect(closeOutMock()).toHaveBeenCalledWith('student-1', {
        reasonCode: 'moved_away',
        note: null,
        balanceAction: 'keep_owed',
        writeOffReasonCode: null,
        writeOffNote: null,
        expectedOutstanding: 150,
        expectedFutureLessonIds: ['lesson-soon', 'lesson-later'],
        lateFeeLessonIds: [],
        notifyStudent: false,
      })
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onClosedOut).toHaveBeenCalledWith({ closeOutId: 'co-1', archived: false });
  });

  it('only lessons inside the late window get an (unticked) fee checkbox; ticking one sends it', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview() });
    closeOutMock().mockResolvedValue({ success: true, data: { closeOutId: 'co-1' } });
    renderDialog();
    await screen.findByText(/cancel 2 upcoming lessons/i);

    const feeBoxes = screen.getAllByRole('checkbox', { name: /flag late-cancellation fee/i });
    expect(feeBoxes).toHaveLength(1);
    expect(feeBoxes[0]).not.toBeChecked();
    expect(screen.getByText(/no fee is flagged unless you tick it/i)).toBeInTheDocument();

    fireEvent.click(feeBoxes[0]);
    chooseReason('dropped_out');
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(closeOutMock()).toHaveBeenCalledWith('student-1', expect.objectContaining({ lateFeeLessonIds: ['lesson-soon'] }))
    );
  });

  it('write off: needs its own reason, then sends the full balance and says it will archive', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview() });
    closeOutMock().mockResolvedValue({ success: true, data: { closeOutId: 'co-1', archived: true } });
    renderDialog();
    await screen.findByText(/cancel 2 upcoming lessons/i);

    chooseReason('switched_school');
    fireEvent.click(screen.getByLabelText(/write off the full \$150\.00/i));
    expect(screen.getByText('Write off $150.00')).toBeInTheDocument();
    expect(screen.getByText('Archive the student')).toBeInTheDocument();
    expect(confirmButton()).toBeDisabled();

    fireEvent.change(screen.getByLabelText(/write-off reason/i), { target: { value: 'goodwill' } });
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(closeOutMock()).toHaveBeenCalledWith(
        'student-1',
        expect.objectContaining({
          balanceAction: 'write_off',
          writeOffReasonCode: 'goodwill',
          expectedOutstanding: 150,
        })
      )
    );
  });

  it('nothing owed: no balance choice, and the summary says it will archive', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview({ totalOwed: 0, owedByEnrollment: [] }) });
    renderDialog();
    expect(await screen.findByText('Nothing is owed')).toBeInTheDocument();
    expect(screen.getByText('Archive the student')).toBeInTheDocument();
    expect(screen.queryByText(/keep owed/i)).not.toBeInTheDocument();
  });

  it('"Notify the student" is off by default and hidden for a duplicate record', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview() });
    renderDialog();
    await screen.findByText(/cancel 2 upcoming lessons/i);

    const notify = screen.getByRole('checkbox', { name: /notify the student/i });
    expect(notify).not.toBeChecked();
    fireEvent.click(notify);
    chooseReason('duplicate_record');
    expect(screen.queryByRole('checkbox', { name: /notify the student/i })).not.toBeInTheDocument();
  });

  it('"Notify the student" is never offered without an email on file', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview({ canNotifyStudent: false }) });
    renderDialog();
    await screen.findByText(/cancel 2 upcoming lessons/i);
    expect(screen.queryByRole('checkbox', { name: /notify the student/i })).not.toBeInTheDocument();
  });

  it('BALANCE_CHANGED: shows the message and reloads the summary for review', async () => {
    previewMock()
      .mockResolvedValueOnce({ success: true, data: preview() })
      .mockResolvedValueOnce({ success: true, data: preview({ totalOwed: 90 }) });
    closeOutMock().mockRejectedValue({
      response: {
        status: 409,
        data: { success: false, error: 'The balance changed - please review again', code: 'BALANCE_CHANGED' },
      },
    });
    const { onClose } = renderDialog();
    await screen.findByText(/cancel 2 upcoming lessons/i);

    chooseReason('moved_away');
    fireEvent.click(confirmButton());

    expect(await screen.findByRole('alert')).toHaveTextContent('The balance changed - please review again');
    expect(await screen.findByText('Keep $90.00 owed')).toBeInTheDocument();
    expect(previewMock()).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows why close-out is not available, with no confirm button', async () => {
    previewMock().mockResolvedValue({
      success: true,
      data: preview({ available: false, unavailableReason: 'This student is archived.' }),
    });
    renderDialog();
    expect(await screen.findByText('This student is archived.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^close out student$/i })).not.toBeInTheDocument();
  });
});
