import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { PaymentNeededBanner } from '../PaymentNeededBanner';
import type { Student } from '@/types';

afterEach(cleanup);

const getPaymentStatus = vi.fn();

vi.mock('@/api', () => ({
  enrollmentsApi: {
    getPaymentStatus: (...args: unknown[]) => getPaymentStatus(...args),
  },
}));

// PaymentModal itself is fully exercised by its own test file - here it's
// stubbed to a simple marker so this file can assert ONLY the banner's own
// show/hide/re-check logic without depending on PaymentModal's internals.
vi.mock('@/components/payments/PaymentModal', () => ({
  PaymentModal: ({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) =>
    isOpen ? (
      <div data-testid="payment-modal-stub">
        <button type="button" onClick={onClose}>Close payment modal</button>
      </div>
    ) : null,
}));

const STUDENT_WITH_ENROLLMENT: Student = {
  id: 'student-1',
  tenantId: 'tenant-1',
  fullName: 'Aisha Williams',
  email: 'aisha@example.com',
  activeEnrollment: { id: 'enrollment-1' },
} as unknown as Student;

function renderBanner(props: Partial<React.ComponentProps<typeof PaymentNeededBanner>> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <PaymentNeededBanner student={STUDENT_WITH_ENROLLMENT} lessonCost={75} {...props} />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  getPaymentStatus.mockReset();
});

describe('PaymentNeededBanner (payment-reminder-only - informational, never blocks booking)', () => {
  it('shows the "Payment needed" reminder, with the "you can still book it" wording, when not covered', async () => {
    getPaymentStatus.mockResolvedValue({ data: { covered: false, hasPaymentArrangement: false } });

    renderBanner();

    expect(await screen.findByText('Payment needed')).toBeInTheDocument();
    expect(screen.getByText('No payment recorded yet for this lesson. You can still book it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /record payment/i })).toBeInTheDocument();
  });

  it('shows nothing when covered (no arrangement)', async () => {
    getPaymentStatus.mockResolvedValue({ data: { covered: true, hasPaymentArrangement: false } });

    renderBanner();

    await waitFor(() => expect(getPaymentStatus).toHaveBeenCalled());
    expect(screen.queryByText('Payment needed')).not.toBeInTheDocument();
    expect(screen.queryByText(/payment arrangement on file/i)).not.toBeInTheDocument();
  });

  it('shows the "Payment needed" reminder for a FIRST lesson (not covered) the same as any other booking', async () => {
    // A brand-new enrollment's very first lesson, with nothing paid yet,
    // still reads as not-covered - the reminder shows the same as it
    // would for any later booking. There is no special-cased "first
    // lesson" exemption any more; this is purely informational either
    // way, so showing it here is correct, not a regression.
    getPaymentStatus.mockResolvedValue({ data: { covered: false, hasPaymentArrangement: false } });

    renderBanner();

    expect(await screen.findByText('Payment needed')).toBeInTheDocument();
  });

  it('shows the blue payment-arrangement note instead of the reminder, and booking is implied to work (no blocking UI)', async () => {
    getPaymentStatus.mockResolvedValue({ data: { covered: true, hasPaymentArrangement: true } });

    renderBanner();

    expect(await screen.findByText(/payment arrangement on file\. no payment is needed to book\./i)).toBeInTheDocument();
    expect(screen.queryByText('Payment needed')).not.toBeInTheDocument();
  });

  it('shows the arrangement note even when the underlying numbers would otherwise show the reminder (arrangement always wins)', async () => {
    // hasPaymentArrangement: true together with covered: true is the only
    // shape the server ever sends for an arrangement (see
    // evaluatePaymentStatus - the arrangement branch returns before
    // credit is ever computed) - this test locks in that the banner reads
    // hasPaymentArrangement FIRST, matching that server-side precedence.
    getPaymentStatus.mockResolvedValue({ data: { covered: true, hasPaymentArrangement: true } });

    renderBanner({ lessonCost: 999999 });

    expect(await screen.findByText(/payment arrangement on file/i)).toBeInTheDocument();
    expect(screen.queryByText('Payment needed')).not.toBeInTheDocument();
  });

  it('clicking "Record payment" opens PaymentModal, and closing it re-runs the check and clears the reminder', async () => {
    getPaymentStatus
      .mockResolvedValueOnce({ data: { covered: false, hasPaymentArrangement: false } })
      .mockResolvedValueOnce({ data: { covered: true, hasPaymentArrangement: false } });

    renderBanner();

    fireEvent.click(await screen.findByRole('button', { name: /record payment/i }));
    expect(screen.getByTestId('payment-modal-stub')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /close payment modal/i }));

    await waitFor(() => expect(getPaymentStatus).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('Payment needed')).not.toBeInTheDocument());
  });

  it('renders nothing (no query at all) when the student has no active enrollment', () => {
    const studentWithoutEnrollment = { ...STUDENT_WITH_ENROLLMENT, activeEnrollment: undefined } as Student;

    renderBanner({ student: studentWithoutEnrollment });

    expect(getPaymentStatus).not.toHaveBeenCalled();
    expect(screen.queryByText('Payment needed')).not.toBeInTheDocument();
  });
});
