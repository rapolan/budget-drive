import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PaymentHistoryModal } from './PaymentHistoryModal';
import { paymentsApi, studentsApi } from '@/api';
import type { Student, Payment } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    paymentsApi: {
      ...actual.paymentsApi,
      getByStudent: vi.fn(),
      createAdjustment: vi.fn(),
    },
    studentsApi: {
      ...actual.studentsApi,
      getWriteOffs: vi.fn(),
    },
  };
});

// Mutable per-test role - PaymentHistoryModal only ever reads this to
// decide whether to SHOW the Refund/Void menu options at all (the real
// security boundary is the backend's own requireRole check, re-verified
// independently of this mock).
let mockRole = 'admin';
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { role: mockRole } }),
}));

// "Copy reminder" (item 11) reads tenant.businessName - a fixed name is
// enough for every test here, none of which assert the exact school name.
vi.mock('@/contexts/TenantContext', () => ({
  useTenant: () => ({ tenant: { businessName: 'Test Driving School' } }),
}));

beforeEach(() => {
  mockRole = 'admin';
  (studentsApi.getWriteOffs as ReturnType<typeof vi.fn>).mockResolvedValue({ success: true, data: [] });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const STUDENT: Student = {
  id: 'student-1',
  tenantId: 'tenant-1',
  fullName: 'Test Student',
  email: 'test.student@example.com',
  phone: '555-0100',
  createdAt: new Date('2026-01-01'),
  updatedAt: new Date('2026-01-01'),
  paymentSummary: {
    totalPaid: 100,
    outstandingBalance: 200,
    paymentStatus: 'partial',
    creditBalance: 0,
  },
} as Student;

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    id: 'payment-1',
    tenantId: 'tenant-1',
    studentId: 'student-1',
    enrollmentId: 'enrollment-1',
    amount: 100,
    paymentMethod: 'cash',
    paymentType: 'lesson_payment',
    date: '2026-08-10' as unknown as Date,
    status: 'confirmed',
    createdAt: new Date('2026-08-10'),
    updatedAt: new Date('2026-08-10'),
    adjustments: [],
    netPaid: 100,
    displayStatus: 'paid',
    ...overrides,
  } as Payment;
}

function renderModal(options: {
  isOpen?: boolean;
  student?: Student | null;
  onRecordPayment?: () => void;
  onViewStudentRecord?: (studentId: string) => void;
} = {}) {
  const { isOpen = true, student = STUDENT, onRecordPayment, onViewStudentRecord } = options;
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <PaymentHistoryModal
        isOpen={isOpen}
        onClose={onClose}
        student={student}
        onRecordPayment={onRecordPayment}
        onViewStudentRecord={onViewStudentRecord}
      />
    </QueryClientProvider>
  );
  return { onClose };
}

/** The one card with a line for each payment, the same on a phone and a laptop. */
const payments = async () => (await screen.findAllByRole('button', { name: 'Payment actions' }))[0].closest('ul')!;

describe('PaymentHistoryModal - "Applied To" merged into Type (payments-phase1 item 7, payment-history-layout)', () => {
  it('shows the enrollment\'s program type after the payment type, never a specific lesson', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ programType: 'driver_training' })],
    });

    renderModal();

    expect(await screen.findByText('Cash, Lesson Payment, driver training')).toBeInTheDocument();
    // Never a lesson-specific claim anywhere in the modal.
    expect(screen.queryByText(/lesson #/i)).not.toBeInTheDocument();
    // Applied To is no longer its own column (payment-history-layout).
    expect(screen.queryByText('Applied To')).not.toBeInTheDocument();
  });

  it.each([['no_show', 'No-show fee'], ['late_cancellation', 'Late-cancellation fee']] as const)('a fee paid to the school (%s) is named as the fee, with no program (§67)', async (feeKind, words) => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ paymentType: 'cancellation_fee', feeKind, programType: 'driver_training' })],
    });

    renderModal();

    expect(await screen.findByText(`Cash, ${words}`)).toBeInTheDocument();
    expect(screen.queryByText(/driver training/)).not.toBeInTheDocument();
  });

  it('names no program when programType is absent', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ programType: undefined })],
    });

    renderModal();

    expect(await screen.findByText('Cash, Lesson Payment')).toBeInTheDocument();
    expect(screen.queryByText(/driver training/)).not.toBeInTheDocument();
  });
});

describe('PaymentHistoryModal - receipt via row menu (payments-adjustments)', () => {
  it('opens the print route in a new tab via the row menu\'s "Print receipt" item', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ id: 'payment-abc' })],
    });

    const windowOpenSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    renderModal();
    const list = await payments();
    const menuTrigger = within(list).getByRole('button', { name: /payment actions/i });
    fireEvent.click(menuTrigger);
    const receiptButton = await screen.findByRole('button', { name: /print receipt/i });
    fireEvent.click(receiptButton);

    expect(windowOpenSpy).toHaveBeenCalledWith('/payments/payment-abc/receipt', '_blank', 'noopener');
    windowOpenSpy.mockRestore();
  });

  it('renders one row menu per payment', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ id: 'p1' }), payment({ id: 'p2' })],
    });

    renderModal();
    const list = await payments();
    await waitFor(() => expect(within(list).getAllByRole('button', { name: /payment actions/i })).toHaveLength(2));
  });
});

describe('PaymentHistoryModal - row menu Refund/Void role gating (payments-adjustments)', () => {
  it('shows Refund and Void to an admin, for a confirmed payment with something left to adjust', async () => {
    mockRole = 'admin';
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ id: 'p1', status: 'confirmed', amount: 100, netPaid: 100, displayStatus: 'paid', adjustments: [] })],
    });

    renderModal();
    const list = await payments();
    fireEvent.click(within(list).getByRole('button', { name: /payment actions/i }));

    expect(await screen.findByRole('button', { name: /^refund$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^void$/i })).toBeInTheDocument();
  });

  it('hides Refund and Void from a staff user', async () => {
    mockRole = 'staff';
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ id: 'p1', status: 'confirmed', amount: 100, netPaid: 100, displayStatus: 'paid', adjustments: [] })],
    });

    renderModal();
    const list = await payments();
    fireEvent.click(within(list).getByRole('button', { name: /payment actions/i }));

    await screen.findByRole('button', { name: /print receipt/i });
    expect(screen.queryByRole('button', { name: /^refund$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^void$/i })).not.toBeInTheDocument();
  });

  it('hides Refund and Void for a fully-adjusted payment (nothing left to adjust)', async () => {
    mockRole = 'admin';
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ id: 'p1', status: 'confirmed', amount: 100, netPaid: 0, displayStatus: 'refunded', adjustments: [] })],
    });

    renderModal();
    const list = await payments();
    fireEvent.click(within(list).getByRole('button', { name: /payment actions/i }));

    await screen.findByRole('button', { name: /print receipt/i });
    expect(screen.queryByRole('button', { name: /^refund$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^void$/i })).not.toBeInTheDocument();
  });

  it('clicking Refund in the row menu opens the refund dialog', async () => {
    mockRole = 'admin';
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ id: 'p1', status: 'confirmed', amount: 100, netPaid: 100, displayStatus: 'paid', adjustments: [] })],
    });

    renderModal();
    const list = await payments();
    fireEvent.click(within(list).getByRole('button', { name: /payment actions/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^refund$/i }));

    expect(await screen.findByRole('heading', { name: 'Refund' })).toBeInTheDocument();
  });

  it('clicking Void in the row menu opens the void dialog', async () => {
    mockRole = 'admin';
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ id: 'p1', status: 'confirmed', amount: 100, netPaid: 100, displayStatus: 'paid', adjustments: [] })],
    });

    renderModal();
    const list = await payments();
    fireEvent.click(within(list).getByRole('button', { name: /payment actions/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^void$/i }));

    expect(await screen.findByRole('heading', { name: 'Void' })).toBeInTheDocument();
  });
});

describe('PaymentHistoryModal - status chips and adjustment lines (payments-adjustments)', () => {
  it('shows "Paid" for an unadjusted confirmed payment', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ status: 'confirmed', displayStatus: 'paid', adjustments: [] })],
    });

    renderModal();
    expect((await screen.findAllByText('Paid')).length).toBeGreaterThan(0);
  });

  it('shows "Partly refunded" and an indented red refund line with reason and who', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        payment({
          id: 'p1',
          amount: 100,
          status: 'confirmed',
          displayStatus: 'partly_refunded',
          netPaid: 60,
          adjustments: [
            {
              id: 'adj-1',
              tenantId: 'tenant-1',
              paymentId: 'p1',
              adjustmentType: 'refund',
              amount: 40,
              reasonCode: 'overpaid',
              note: null,
              createdBy: 'user-1',
              createdByName: 'Jane Admin',
              createdAt: new Date('2026-08-12'),
              createdAtDateLocal: '2026-08-12',
            },
          ],
        }),
      ],
    });

    renderModal();

    expect((await screen.findAllByText('Partly refunded')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Refunded - Overpaid/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Jane Admin/).length).toBeGreaterThan(0);
    expect(screen.getAllByText('-$40.00').length).toBeGreaterThan(0);
  });

  it('shows "Voided" with the amount struck through', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        payment({
          id: 'p1',
          amount: 100,
          status: 'confirmed',
          displayStatus: 'voided',
          netPaid: 0,
          adjustments: [
            {
              id: 'adj-2',
              tenantId: 'tenant-1',
              paymentId: 'p1',
              adjustmentType: 'void',
              amount: 100,
              reasonCode: 'entered_in_error',
              note: null,
              createdBy: 'user-1',
              createdByName: 'Jane Admin',
              createdAt: new Date('2026-08-12'),
              createdAtDateLocal: '2026-08-12',
            },
          ],
        }),
      ],
    });

    renderModal();

    expect((await screen.findAllByText('Voided')).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Voided - Entered by mistake/).length).toBeGreaterThan(0);
    const amountEls = screen.getAllByText('$100.00');
    const struckThrough = amountEls.find((el) => el.className.includes('line-through'));
    expect(struckThrough).toBeDefined();
  });
});

describe('PaymentHistoryModal - "Take a payment" (payments-actions, item 1)', () => {
  it('shows a "Take a payment" button when onRecordPayment is provided, and calls it on click', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    const onRecordPayment = vi.fn();

    renderModal({ onRecordPayment });
    const button = await screen.findByRole('button', { name: 'Take a payment' });
    fireEvent.click(button);

    expect(onRecordPayment).toHaveBeenCalledTimes(1);
  });

  it('does not render a "Take a payment" button when onRecordPayment is omitted', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderModal();

    expect(screen.queryByRole('button', { name: 'Take a payment' })).not.toBeInTheDocument();
  });
});

describe('PaymentHistoryModal - the balance (payments-actions, item 2)', () => {
  const shows = async (paymentSummary: object) => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    renderModal({ student: { ...STUDENT, paymentSummary } as Student });
    return (await screen.findByText('Balance')).nextElementSibling!;
  };

  it('is the big number, with total due and total paid under it, from the paymentSummary the page already shows', async () => {
    const big = await shows(STUDENT.paymentSummary!);
    expect(big).toHaveTextContent(/^\$200\.00$/);
    expect(big).toHaveClass('text-2xl');
    expect(big.nextElementSibling).toHaveTextContent(/^Total due \$300\.00, total paid \$100\.00$/); // 100 paid + 200 outstanding
    expect(screen.getByText('0 payments on file')).toBeInTheDocument();
  });

  it('a credit is said in words, not by a sign or a color', async () => {
    expect(await shows({ totalPaid: 300, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 50 })).toHaveTextContent(/^\$50\.00 credit$/);
  });

  it('owed on one program and a credit on the other: both are there', async () => {
    const big = await shows({ totalPaid: 300, outstandingBalance: 80, paymentStatus: 'partial', creditBalance: 50 });
    expect(big).toHaveTextContent(/^\$80\.00$/);
    expect(big.nextElementSibling).toHaveTextContent('Total due $380.00, total paid $300.00, credit on account $50.00');
  });

  it('says nothing about credit when there is none', async () => {
    await shows(STUDENT.paymentSummary!);
    expect(screen.queryByText(/credit/i)).not.toBeInTheDocument();
  });
});

describe('PaymentHistoryModal - contact info and student record link (payments-actions, item 4)', () => {
  it('shows tap-to-call and mailto links for the student\'s phone and email', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderModal();

    const emailLink = await screen.findByRole('link', { name: /test\.student@example\.com/i });
    expect(emailLink).toHaveAttribute('href', 'mailto:test.student@example.com');
    const phoneLink = screen.getByRole('link', { name: /555-0100/ });
    expect(phoneLink).toHaveAttribute('href', 'tel:555-0100');
  });

  it('shows "No contact on file" when the student has neither email nor phone', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const noContactStudent: Student = { ...STUDENT, email: undefined, phone: undefined };
    renderModal({ student: noContactStudent });

    expect(await screen.findByText('No contact on file')).toBeInTheDocument();
  });

  it('calls onViewStudentRecord with the student id when "View student record" is clicked', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    const onViewStudentRecord = vi.fn();

    renderModal({ onViewStudentRecord });
    const link = await screen.findByRole('button', { name: /view student record/i });
    fireEvent.click(link);

    expect(onViewStudentRecord).toHaveBeenCalledWith('student-1');
  });

  it('does not render "View student record" when onViewStudentRecord is omitted', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderModal();

    await screen.findByText('Balance');
    expect(screen.queryByRole('button', { name: /view student record/i })).not.toBeInTheDocument();
  });
});

describe('PaymentHistoryModal - the reference and the note of a payment', () => {
  it('are there in full: nothing is cut off, on any screen', async () => {
    const longNote =
      'Customer called to say they will be a few minutes late to drop off cash for the remaining balance on their package, please leave a note for the front desk';
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ id: 'p1', referenceNumber: 'REF-1001', notes: longNote })],
    });
    renderModal();
    expect((await screen.findByText(`REF-1001 - ${longNote}`)).className).not.toContain('truncate');
  });

  it('are left out when both are empty', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [payment({ referenceNumber: undefined, notes: undefined })] });
    renderModal();
    expect(await payments()).toHaveTextContent(/^Aug 10, 2026Cash, Lesson Payment\$100\.00Paid$/);
  });
});

describe('PaymentHistoryModal - its actions stay in sight at every width (payment-history-layout review fix, §133)', () => {
  it('has Take a payment in the part that never scrolls and wraps, last, and Set arrangement on the first card', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    const onRecordPayment = vi.fn();
    const studentWithEnrollment: Student = {
      ...STUDENT,
      activeEnrollment: { id: 'enr-1', paymentArrangementSetAt: null } as Student['activeEnrollment'],
    };

    renderModal({ student: studentWithEnrollment, onRecordPayment });

    const setArrangementButton = await screen.findByRole('button', { name: /set arrangement/i });
    const takeButton = await screen.findByRole('button', { name: 'Take a payment' });
    const buttons = takeButton.closest('[data-buttons]')!;
    // .window-buttons wraps (index.css), so nothing is clipped at the right edge.
    expect(buttons).toHaveClass('window-buttons');
    expect(setArrangementButton.closest('.window-card')).toContainElement(screen.getByText('Balance'));
    expect(buttons.closest('[data-scrolls]')).toBeNull();
    expect(buttons.lastElementChild).toBe(takeButton);
    fireEvent.click(takeButton);
    expect(onRecordPayment).toHaveBeenCalledTimes(1);
  });

  it('has exactly one X, at every width, and it and Close are wired to onClose', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const { onClose } = renderModal();

    const closeButtons = screen.getAllByRole('button').filter((btn) => btn.querySelector('svg.lucide-x'));
    expect(closeButtons.length).toBe(1);
    fireEvent.click(closeButtons[0]);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe('PaymentHistoryModal - running balance and Recorded by (payments-list-and-history-ux, item 9/10)', () => {
  it('shows the Recorded by name and running balance for a payment row', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ createdByName: 'Jane Admin', balanceAfter: 150 })],
    });

    renderModal();

    const list = await payments();
    expect(within(list).getByText('Recorded by Jane Admin')).toBeInTheDocument();
    expect(within(list).getByText('Balance $150.00')).toBeInTheDocument();
  });

  it('leaves the line out when nobody knows who recorded it: no dash', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [payment({ createdByName: null, balanceAfter: 150 })],
    });

    renderModal();

    const list = await payments();
    expect(list).not.toHaveTextContent(/Recorded by|—/);
  });

  it('shows the running balance on an adjustment line, separate from the payment\'s own balance', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        payment({
          amount: 100,
          createdByName: 'Jane Admin',
          balanceAfter: 100,
          adjustments: [
            {
              id: 'adj-1',
              tenantId: 'tenant-1',
              paymentId: 'payment-1',
              adjustmentType: 'refund',
              amount: 40,
              reasonCode: 'overpaid',
              note: null,
              createdBy: 'user-1',
              createdByName: 'Jane Admin',
              createdAt: new Date('2026-08-11'),
              createdAtDateLocal: '2026-08-11',
              balanceAfter: 140,
            },
          ],
        }),
      ],
    });

    renderModal();

    await screen.findAllByText(/Refunded - Overpaid/);
    expect(screen.getByText('Balance $100.00')).toBeInTheDocument(); // payment's own balance
    expect(screen.getByText('Balance $140.00')).toBeInTheDocument(); // adjustment's own balance
  });
});

describe('PaymentHistoryModal - Copy reminder (payments-list-and-history-ux, item 11)', () => {
  it('shows "Copy reminder" only when the student has a positive outstanding balance', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const studentWithBalance: Student = {
      ...STUDENT,
      paymentSummary: { totalPaid: 50, outstandingBalance: 100, paymentStatus: 'partial', creditBalance: 0 },
    };
    renderModal({ student: studentWithBalance });

    expect(await screen.findByRole('button', { name: /copy reminder/i })).toBeInTheDocument();
  });

  it('does not show "Copy reminder" when the balance is zero', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const studentPaidUp: Student = {
      ...STUDENT,
      paymentSummary: { totalPaid: 100, outstandingBalance: 0, paymentStatus: 'paid', creditBalance: 0 },
    };
    renderModal({ student: studentPaidUp });

    await screen.findByText('Balance');
    expect(screen.queryByRole('button', { name: /copy reminder/i })).not.toBeInTheDocument();
  });

  it('copies a reminder with the first name, school name, and balance - no other personal data - and shows "Copied"', async () => {
    const user = userEvent.setup();
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const studentWithBalance: Student = {
      ...STUDENT,
      firstName: 'Jamie',
      paymentSummary: { totalPaid: 50, outstandingBalance: 100, paymentStatus: 'partial', creditBalance: 0 },
    };
    const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText');
    renderModal({ student: studentWithBalance });

    await user.click(await screen.findByRole('button', { name: /copy reminder/i }));

    expect(writeTextSpy).toHaveBeenCalledTimes(1);
    const copiedText = writeTextSpy.mock.calls[0][0];
    expect(copiedText).toContain('Jamie');
    expect(copiedText).toContain('$100.00');
    expect(copiedText).toContain('Test Driving School');
    // No other personal data - never the student's email/phone/id.
    expect(copiedText).not.toContain(studentWithBalance.email);
    expect(copiedText).not.toContain(studentWithBalance.phone ?? '[none]');

    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('falls back to the first word of fullName when firstName is not on file', async () => {
    const user = userEvent.setup();
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const studentNoFirstName: Student = {
      ...STUDENT,
      firstName: undefined,
      fullName: 'Taylor Rivera',
      paymentSummary: { totalPaid: 50, outstandingBalance: 100, paymentStatus: 'partial', creditBalance: 0 },
    };
    const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText');
    renderModal({ student: studentNoFirstName });

    await user.click(await screen.findByRole('button', { name: /copy reminder/i }));

    expect(writeTextSpy.mock.calls[0][0]).toContain('Taylor');
  });
});

describe('PaymentHistoryModal - Copy phone and Text link (payments-list-and-history-ux, item 12)', () => {
  it('shows "Copy phone" and a Text (sms:) link when the student has a phone on file', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderModal({ student: { ...STUDENT, phone: '555-0100' } });

    expect(await screen.findByRole('button', { name: /copy phone number/i })).toBeInTheDocument();
    const textLink = screen.getByRole('link', { name: /text/i });
    expect(textLink).toHaveAttribute('href', 'sms:555-0100');
  });

  it('copies the exact stored phone number and shows "Copied"', async () => {
    const user = userEvent.setup();
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    const writeTextSpy = vi.spyOn(navigator.clipboard, 'writeText');
    renderModal({ student: { ...STUDENT, phone: '555-0100' } });

    await user.click(await screen.findByRole('button', { name: /copy phone number/i }));

    expect(writeTextSpy).toHaveBeenCalledWith('555-0100');
    expect(await screen.findByText('Copied')).toBeInTheDocument();
  });

  it('does not show Copy phone or Text when the student has no phone on file', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });

    renderModal({ student: { ...STUDENT, phone: undefined } });

    await screen.findByText(STUDENT.email!);
    expect(screen.queryByRole('button', { name: /copy phone number/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^text$/i })).not.toBeInTheDocument();
  });
});

describe('PaymentHistoryModal - write-offs (docs/ARCHITECTURE.md section 67)', () => {
  const closedOutStudent = {
    ...STUDENT,
    paymentSummary: { totalPaid: 100, outstandingBalance: 0, writtenOff: 150, paymentStatus: 'written_off', creditBalance: 0 },
  } as unknown as Student;

  it('lists each write-off and reversal as its own row with reason, date, who and the balance after', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [payment()] });
    (studentsApi.getWriteOffs as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: [
        {
          id: 'wo-1', enrollmentId: 'enrollment-1', programType: 'driver_training', entryType: 'write_off',
          amount: 150, reasonCode: 'uncollectable', note: null, reversesId: null, reversedById: 'wo-2',
          closeOutId: 'co-1', createdByName: 'Devon Ashby', createdAtDateLocal: '2026-12-03', balanceAfter: 0,
        },
        {
          id: 'wo-2', enrollmentId: 'enrollment-1', programType: 'driver_training', entryType: 'reversal',
          amount: 150, reasonCode: 'family_paid', note: 'Called back', reversesId: 'wo-1', reversedById: null,
          closeOutId: null, createdByName: 'Devon Ashby', createdAtDateLocal: '2026-12-10', balanceAfter: 150,
        },
      ],
    });

    renderModal({ student: closedOutStudent });

    const section = await screen.findByRole('region', { name: 'Write-offs' });
    expect(within(section).getByText('Written off $150.00 - Uncollectable')).toBeInTheDocument();
    expect(within(section).getByText('Reversed $150.00 - The family is paying after all')).toBeInTheDocument();
    expect(within(section).getByText('Thu, Dec 3 - Devon Ashby')).toBeInTheDocument();
    expect(within(section).getByText('Thu, Dec 10 - Devon Ashby - Called back')).toBeInTheDocument();
    expect(within(section).getByText('Balance $0.00')).toBeInTheDocument();
    expect(within(section).getByText('Balance $150.00')).toBeInTheDocument();
  });

  it('Total Due still counts written-off money: Paid + Written off + Outstanding', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [payment()] });
    renderModal({ student: closedOutStudent });
    expect(await screen.findByText(/^Total due \$250\.00, total paid \$100\.00$/)).toBeInTheDocument();
  });

  it('shows no write-off section when there are none', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [payment()] });
    renderModal();
    await payments();
    await waitFor(() => expect(studentsApi.getWriteOffs).toHaveBeenCalledWith('student-1'));
    expect(screen.queryByRole('region', { name: 'Write-offs' })).not.toBeInTheDocument();
  });
});

// The same payments, with every kind of line there is, gave exactly these amounts before the
// window became glass (docs/ARCHITECTURE.md §133): this test is green on that code too.
describe('PaymentHistoryModal - every amount, total and sign', () => {
  const later = (id: string, adjustmentType: 'refund' | 'void', amount: number, balanceAfter: number) => ({
    id, tenantId: 'tenant-1', paymentId: id, adjustmentType, amount, reasonCode: 'overpaid', refundMethod: 'cash', note: null,
    createdBy: 'user-1', createdByName: 'Jane Admin', createdAt: new Date('2026-08-12'), createdAtDateLocal: '2026-08-12', balanceAfter,
  });

  it('is what it was', async () => {
    (paymentsApi.getByStudent as ReturnType<typeof vi.fn>).mockResolvedValue({
      data: [
        payment({ id: 'a', amount: '1234.50' as unknown as number, balanceAfter: 765.5 }),
        payment({ id: 'b', amount: 70, displayStatus: 'partly_refunded', netPaid: 45, balanceAfter: 695.5, adjustments: [later('r', 'refund', 25, 720.5)] as never }),
        payment({ id: 'c', amount: 33.33, displayStatus: 'voided', netPaid: 0, balanceAfter: 687.17, adjustments: [later('v', 'void', 33.33, 720.51)] as never }),
        payment({ id: 'd', amount: 50, paymentType: 'cancellation_fee', feeKind: 'no_show', balanceAfter: 720.49 } as Partial<Payment>),
      ],
    });
    (studentsApi.getWriteOffs as ReturnType<typeof vi.fn>).mockResolvedValue({
      success: true,
      data: [{ id: 'w', entryType: 'write_off', amount: 20.01, reasonCode: 'uncollectable', note: null, createdByName: null, createdAtDateLocal: '2026-12-03', balanceAfter: 700.48 }],
    });
    renderModal({ student: { ...STUDENT, paymentSummary: { totalPaid: 1329.5, outstandingBalance: 700.48, writtenOff: 20.01, creditBalance: 15.02, paymentStatus: 'partial' } } as Student });
    await screen.findByRole('region', { name: 'Write-offs' });
    await screen.findAllByText(/^Refunded -/);

    const seen = [...new Set(screen.getByRole('dialog').textContent!.match(/-?\$[\d,]+\.\d\d/g))].sort();
    expect(seen).toEqual([
      '$1,234.50', '$1,329.50', '$15.02', '$2,049.99', '$20.01', '$33.33', '$50.00',
      '$687.17', '$695.50', '$70.00', '$700.48', '$720.49', '$720.50', '$720.51', '$765.50',
      '-$25.00', '-$33.33',
    ]);
    // In words, not by color only.
    for (const words of ['Voided', 'Partly refunded']) expect(screen.getAllByText(words).length).toBeGreaterThan(0);
    expect(screen.getByRole('dialog')).toHaveTextContent('No-show fee');
  });
});
