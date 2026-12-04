import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { WhoOwesYouList } from './WhoOwesYouList';
import { paymentsApi, studentsApi } from '@/api';
import type { WhoOwesYouRow } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    paymentsApi: { ...actual.paymentsApi, getWhoOwesYou: vi.fn() },
    studentsApi: { ...actual.studentsApi, getCloseOutPreview: vi.fn(), writeOff: vi.fn() },
  };
});

afterEach(cleanup);

function row(overrides: Partial<WhoOwesYouRow> = {}): WhoOwesYouRow {
  return {
    studentId: 'student-1',
    studentName: 'Owing Student',
    enrollmentId: 'enrollment-1',
    amountOwed: 250,
    oldestUnpaidLessonDate: '2026-06-01',
    ageBucket: '61+',
    lastPaymentDate: null,
    lastPaymentAmount: null,
    paymentArrangement: null,
    ...overrides,
  };
}

function renderList(onSelectStudent = vi.fn(), onRecordPayment = vi.fn(), canManageStudents = false) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <WhoOwesYouList
        onSelectStudent={onSelectStudent}
        onRecordPayment={onRecordPayment}
        canManageStudents={canManageStudents}
      />
    </QueryClientProvider>
  );
  return { onSelectStudent, onRecordPayment };
}

describe('WhoOwesYouList - row-level "Record payment" button (payments-actions, item 3)', () => {
  it('renders a visible "Record payment" button on each row', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [row({ studentId: 's1', studentName: 'Student One' }), row({ studentId: 's2', studentName: 'Student Two' })],
    });

    renderList();

    expect(await screen.findAllByRole('button', { name: /record payment/i })).toHaveLength(2);
  });

  it('clicking "Record payment" calls onRecordPayment with that row, not onSelectStudent', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [row()] });
    const { onSelectStudent, onRecordPayment } = renderList();

    const button = await screen.findByRole('button', { name: /record payment/i });
    fireEvent.click(button);

    expect(onRecordPayment).toHaveBeenCalledWith(expect.objectContaining({ studentId: 'student-1' }));
    expect(onSelectStudent).not.toHaveBeenCalled();
  });

  it('clicking "Record payment" does not also trigger the row click (stopPropagation)', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [row()] });
    const { onSelectStudent, onRecordPayment } = renderList();

    const button = await screen.findByRole('button', { name: /record payment/i });
    fireEvent.click(button);

    expect(onRecordPayment).toHaveBeenCalledTimes(1);
    expect(onSelectStudent).not.toHaveBeenCalled();
  });

  it('clicking elsewhere in the row (not the button) still calls onSelectStudent', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [row()] });
    const { onSelectStudent, onRecordPayment } = renderList();

    const studentName = await screen.findByText('Owing Student');
    fireEvent.click(studentName);

    expect(onSelectStudent).toHaveBeenCalledWith(expect.objectContaining({ studentId: 'student-1' }));
    expect(onRecordPayment).not.toHaveBeenCalled();
  });

  it('the row is keyboard-accessible (Enter triggers onSelectStudent)', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [row()] });
    const { onSelectStudent } = renderList();

    const rowEl = await screen.findByRole('button', { name: /owing student/i });
    fireEvent.keyDown(rowEl, { key: 'Enter' });

    expect(onSelectStudent).toHaveBeenCalledWith(expect.objectContaining({ studentId: 'student-1' }));
  });
});

describe('WhoOwesYouList - unchanged existing behavior', () => {
  it('shows the empty state when nobody owes anything', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderList();

    expect(await screen.findByText('No outstanding balances right now.')).toBeInTheDocument();
  });

  it('still shows the age bucket and amount owed on each row', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [row()] });

    renderList();

    const rowEl = await screen.findByRole('button', { name: /owing student/i });
    expect(within(rowEl).getByText('61+ days')).toBeInTheDocument();
    expect(within(rowEl).getByText('$250.00')).toBeInTheDocument();
  });
});

describe('WhoOwesYouList - payment arrangement badge (payments-adjustments)', () => {
  it('shows the amber "Payment arrangement" badge instead of the red age-bucket badge when set', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        row({
          paymentArrangement: {
            setAt: '2026-08-01T00:00:00.000Z',
            setByName: 'Jane Admin',
            note: 'Paying $50/month',
          },
        }),
      ],
    });

    renderList();

    const rowEl = await screen.findByRole('button', { name: /owing student/i });
    expect(within(rowEl).getByText('Payment arrangement')).toBeInTheDocument();
    expect(within(rowEl).queryByText('61+ days')).not.toBeInTheDocument();
    // The amount owed still shows - an arrangement changes which badge
    // renders, never whether the amount itself is shown.
    expect(within(rowEl).getByText('$250.00')).toBeInTheDocument();
  });

  it('shows the normal red age-bucket badge when no arrangement is set', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [row({ paymentArrangement: null })],
    });

    renderList();

    const rowEl = await screen.findByRole('button', { name: /owing student/i });
    expect(within(rowEl).getByText('61+ days')).toBeInTheDocument();
    expect(within(rowEl).queryByText('Payment arrangement')).not.toBeInTheDocument();
  });
});

// feat/student-close-out: owner/admin get a "More" (⋯) menu per row -
// Record payment, Close out (still enrolled) or Write off (already closed
// out), each only when the server says it applies. Never Delete here.
describe('WhoOwesYouList - the owner/admin "More" menu', () => {
  const stillEnrolled = row({
    studentId: 's-active',
    studentName: 'Still Enrolled',
    enrollmentId: 'e-active',
    studentAmountOwed: 250,
    closeOutAvailable: true,
    writeOffAvailable: false,
  });
  const closedOut = row({
    studentId: 's-closed',
    studentName: 'Closed Out',
    enrollmentId: 'e-closed',
    amountOwed: 50,
    studentAmountOwed: 80,
    closeOutReasonCode: 'moved_away',
    closeOutAvailable: false,
    writeOffAvailable: true,
  });

  async function openMenu(name: string) {
    const { default: userEvent } = await import('@testing-library/user-event');
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: `More actions for ${name}` }));
    const menu = await screen.findByRole('menu');
    return { user, menu, items: within(menu).getAllByRole('menuitem').map((i) => i.textContent) };
  }

  it('is not shown to staff and other roles (they keep the Record payment button only)', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [stillEnrolled, closedOut] });
    renderList(vi.fn(), vi.fn(), false);
    expect(await screen.findAllByRole('button', { name: /record payment/i })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^More actions for/ })).not.toBeInTheDocument();
  });

  it('still enrolled: Record payment and Close out - no Write off, no Delete', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [stillEnrolled] });
    renderList(vi.fn(), vi.fn(), true);
    const { items } = await openMenu('Still Enrolled');
    expect(items).toEqual(['Record payment', 'Close out']);
  });

  it('already closed out: Record payment and Write off - no Close out, no Delete', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [closedOut] });
    renderList(vi.fn(), vi.fn(), true);
    const { items } = await openMenu('Closed Out');
    expect(items).toEqual(['Record payment', 'Write off']);
  });

  it('Record payment from the menu calls onRecordPayment, never opens the history', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [stillEnrolled] });
    const { onSelectStudent, onRecordPayment } = renderList(vi.fn(), vi.fn(), true);
    const { user, menu } = await openMenu('Still Enrolled');
    await user.click(within(menu).getByRole('menuitem', { name: 'Record payment' }));
    expect(onRecordPayment).toHaveBeenCalledWith(stillEnrolled);
    expect(onSelectStudent).not.toHaveBeenCalled();
  });

  it('Close out opens the close-out dialog for that student', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [stillEnrolled] });
    (studentsApi.getCloseOutPreview as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));
    const { onSelectStudent } = renderList(vi.fn(), vi.fn(), true);
    const { user, menu } = await openMenu('Still Enrolled');
    await user.click(within(menu).getByRole('menuitem', { name: 'Close out' }));
    expect(await screen.findByRole('heading', { name: 'Close out Still Enrolled' })).toBeInTheDocument();
    expect(studentsApi.getCloseOutPreview).toHaveBeenCalledWith('s-active');
    expect(onSelectStudent).not.toHaveBeenCalled();
  });

  it('Write off opens the write-off form for the student\'s whole balance and sends the real payload', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [closedOut] });
    (studentsApi.writeOff as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, data: { amountWrittenOff: 80, writeOffIds: ['w1'] } });
    renderList(vi.fn(), vi.fn(), true);
    const { user, menu } = await openMenu('Closed Out');
    await user.click(within(menu).getByRole('menuitem', { name: 'Write off' }));

    expect(await screen.findByText(/writes off the full \$80\.00 still owed/i)).toBeInTheDocument();
    const confirm = screen.getByRole('button', { name: 'Write off $80.00' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/write-off reason/i), { target: { value: 'uncollectable' } });
    await user.click(confirm);
    expect(studentsApi.writeOff).toHaveBeenCalledWith('s-closed', { reasonCode: 'uncollectable', note: null, expectedOutstanding: 80 });
    await waitFor(() => expect(screen.queryByText(/writes off the full/i)).not.toBeInTheDocument());
  });

  it('phone width: the row menu trigger is a 40px touch target', async () => {
    (paymentsApi.getWhoOwesYou as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [stillEnrolled] });
    renderList(vi.fn(), vi.fn(), true);
    const trigger = await screen.findByRole('button', { name: 'More actions for Still Enrolled' });
    expect(trigger.className).toMatch(/\bh-10\b/);
    expect(trigger.className).toMatch(/\bw-10\b/);
  });
});

