import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DropStudentDialog } from './DropStudentDialog';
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
const dropMock = () => studentsApi.closeOut as ReturnType<typeof vi.fn>;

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
    lateFeePayee: 'instructor',
    totalOwed: 150,
    totalCredit: 0,
    balanceUnknown: false,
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
  const onDropped = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <DropStudentDialog student={{ id: 'student-1', fullName: 'Pat Example' }} onClose={onClose} onDropped={onDropped} />
    </QueryClientProvider>
  );
  return { onClose, onDropped };
}

const confirmButton = () => screen.getByRole('button', { name: /^drop student$/i });
const chooseReason = (value: string) =>
  fireEvent.change(screen.getByLabelText(/why is this student leaving/i), { target: { value } });

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe('DropStudentDialog', () => {
  it('shows only the leaving part: withdrawals, cancellations, kept past lessons, and one read-only money line', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview() });
    renderDialog();

    expect(await screen.findByRole('heading', { name: 'Drop Pat Example' })).toBeInTheDocument();
    expect(await screen.findByText(/withdraw behind-the-wheel and driver education enrollments/i)).toBeInTheDocument();
    expect(screen.getByText(/cancel 2 upcoming lessons/i)).toBeInTheDocument();
    expect(screen.getByText(/keep 3 past lessons on record, unchanged/i)).toBeInTheDocument();
    expect(screen.getByText('Owes you $150.00')).toBeInTheDocument();
    expect(screen.getByText('Settle it any time from the Balance box.')).toBeInTheDocument();
    // No keep-owed/write-off choice, no archive promise.
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.queryByText(/write off/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/archive/i)).not.toBeInTheDocument();
    // The lessons show the server's school-local date and time as-is.
    expect(screen.getByText(/Mon, Mar 1, 9:00 AM - Dana Coach/)).toBeInTheDocument();
    expect(screen.getByText(/Mon, Mar 15, 2:30 PM - Dana Coach/)).toBeInTheDocument();
    expect(dropMock()).not.toHaveBeenCalled();
  });

  it.each([
    [{ totalOwed: 0, totalCredit: 200 }, 'You owe them $200.00 credit'],
    [{ totalOwed: 0, totalCredit: 0 }, 'Balance settled'],
    [{ totalOwed: 0, totalCredit: 0, balanceUnknown: true }, 'Balance unknown: check the enrollment cost'],
  ])('money line for %o reads "%s"', async (money, line) => {
    previewMock().mockResolvedValue({ success: true, data: preview(money) });
    renderDialog();
    expect(await screen.findByText(line)).toBeInTheDocument();
    expect(screen.getByText('Settle it any time from the Balance box.')).toBeInTheDocument();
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

  it('sends exactly what the dialog showed: no balance choice, no fee flags, no email by default', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview({ totalCredit: 0 }) });
    dropMock().mockResolvedValue({ success: true, data: { closeOutId: 'co-1', amountOwed: 150, amountCredit: 0 } });
    const { onClose, onDropped } = renderDialog();
    await screen.findByText(/cancel 2 upcoming lessons/i);

    chooseReason('moved_away');
    fireEvent.click(confirmButton());

    // The exact body (the backend route test sends this same shape).
    await waitFor(() =>
      expect(dropMock()).toHaveBeenCalledWith('student-1', {
        reasonCode: 'moved_away',
        note: null,
        expectedOutstanding: 150,
        expectedCredit: 0,
        expectedFutureLessonIds: ['lesson-soon', 'lesson-later'],
        lateFeeLessonIds: [],
        notifyStudent: false,
      })
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onDropped).toHaveBeenCalledWith({ closeOutId: 'co-1', amountOwed: 150, amountCredit: 0 });
  });

  it('a prepaid student: sends the credit it showed, so a stale credit is refused', async () => {
    previewMock().mockResolvedValue({
      success: true,
      data: preview({ totalOwed: 0, totalCredit: 200, owedByEnrollment: [] }),
    });
    dropMock().mockResolvedValue({ success: true, data: { closeOutId: 'co-1' } });
    renderDialog();
    await screen.findByText('You owe them $200.00 credit');
    chooseReason('switched_school');
    fireEvent.click(confirmButton());
    await waitFor(() =>
      expect(dropMock()).toHaveBeenCalledWith(
        'student-1',
        expect.objectContaining({ expectedOutstanding: 0, expectedCredit: 200 })
      )
    );
  });

  it('only lessons inside the late window get an (unticked) fee checkbox; ticking one sends it', async () => {
    previewMock().mockResolvedValue({ success: true, data: preview() });
    dropMock().mockResolvedValue({ success: true, data: { closeOutId: 'co-1' } });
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
      expect(dropMock()).toHaveBeenCalledWith('student-1', expect.objectContaining({ lateFeeLessonIds: ['lesson-soon'] }))
    );
  });

  it.each([
    ['instructor', 'owed to Dana Coach'],
    ['school', 'owed to the school'],
  ] as const)('the fee says whose it will be: %s', async (lateFeePayee, words) => {
    previewMock().mockResolvedValue({ success: true, data: preview({ lateFeePayee }) });
    renderDialog();
    expect(await screen.findByRole('checkbox', { name: `Flag late-cancellation fee, ${words} ($40.00, within 24h)` })).toBeInTheDocument();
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
    dropMock().mockRejectedValue({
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
    expect(await screen.findByText('Owes you $90.00')).toBeInTheDocument();
    expect(previewMock()).toHaveBeenCalledTimes(2);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('shows why a drop is not available, with no confirm button', async () => {
    previewMock().mockResolvedValue({
      success: true,
      data: preview({ available: false, unavailableReason: 'This student is already dropped.' }),
    });
    renderDialog();
    expect(await screen.findByText('This student is already dropped.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^drop student$/i })).not.toBeInTheDocument();
  });
});
