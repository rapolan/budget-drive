import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RefundCreditDialog } from './RefundCreditDialog';
import { prefillRefunds } from '@/utils/balanceText';
import { paymentsApi, studentsApi } from '@/api';
import type { CreditToRefundEnrollment, CreditToRefundRow } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    paymentsApi: { ...actual.paymentsApi, getCreditsToRefund: vi.fn() },
    studentsApi: { ...actual.studentsApi, refundCredit: vi.fn() },
  };
});

afterEach(cleanup);

// A dropped student who prepaid $270 for BTW (cost now $70 -> $200 credit,
// split over two payments) and $50 for DE (cost now $0 -> $50 credit).
const btw: CreditToRefundEnrollment = {
  enrollmentId: 'enr-btw',
  programType: 'driver_training',
  credit: 200,
  payments: [
    { paymentId: 'pay-new', date: '2026-11-20', paymentMethod: 'cash', amount: 120, alreadyRefunded: 0, remaining: 120 },
    { paymentId: 'pay-old', date: '2026-10-01', paymentMethod: 'check', amount: 150, alreadyRefunded: 0, remaining: 150 },
  ],
};
const de: CreditToRefundEnrollment = {
  enrollmentId: 'enr-de',
  programType: 'driver_education',
  credit: 50,
  payments: [
    { paymentId: 'pay-de', date: '2026-09-15', paymentMethod: 'zelle', amount: 60, alreadyRefunded: 10, remaining: 50 },
  ],
};
const row: CreditToRefundRow = {
  studentId: 'student-1',
  studentName: 'Dana Driver',
  lifecycleStatus: 'dropped',
  credit: 250,
  enrollments: [btw, de],
};

function renderDialog() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <RefundCreditDialog student={{ id: 'student-1', fullName: 'Dana Driver' }} onClose={onClose} />
    </QueryClientProvider>
  );
  return { onClose };
}

const amountInput = (paymentId: string) =>
  document.getElementById(`refund-credit-amount-${paymentId}`) as HTMLInputElement;
const total = (enrollmentId: string) => screen.getByTestId(`refund-credit-total-${enrollmentId}`);

// The amounts are prefilled by an effect AFTER the inputs first render
// (one render with blank amounts), so wait for the prefilled values
// themselves, never just for the inputs to exist.
const waitForPrefill = () =>
  waitFor(() => {
    expect(amountInput('pay-new').value).toBe('120.00');
    expect(amountInput('pay-old').value).toBe('80.00');
    expect(amountInput('pay-de').value).toBe('50.00');
  });

describe('prefillRefunds', () => {
  it('fills newest-first up to the credit, each row capped at what is left on that payment', () => {
    expect(prefillRefunds([btw, de])).toEqual({
      'pay-new': { amount: '120.00', method: 'cash' },
      'pay-old': { amount: '80.00', method: 'check' },
      'pay-de': { amount: '50.00', method: 'zelle' },
    });
  });
});

describe('RefundCreditDialog (docs/ARCHITECTURE.md section 67)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (paymentsApi.getCreditsToRefund as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [row] });
  });

  it('loads only this student, prefills, and shows each enrollment\'s running total', async () => {
    renderDialog();
    await waitForPrefill();
    expect(paymentsApi.getCreditsToRefund).toHaveBeenCalledWith('student-1');
    expect(amountInput('pay-new').value).toBe('120.00');
    expect(amountInput('pay-old').value).toBe('80.00');
    expect(total('enr-btw')).toHaveTextContent('Refunding $200.00 of $200.00 credit');
    expect(total('enr-de')).toHaveTextContent('Refunding $50.00 of $50.00 credit');
    expect(screen.getByRole('button', { name: 'Refund $250.00' })).toBeEnabled();
  });

  it('sends the exact payload: one row per payment with an amount, its method, one reason, note null', async () => {
    (studentsApi.refundCredit as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    const { onClose } = renderDialog();
    await waitForPrefill();

    fireEvent.change(document.getElementById('refund-credit-method-pay-old')!, { target: { value: 'zelle' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refund $250.00' }));

    await waitFor(() =>
      expect(studentsApi.refundCredit).toHaveBeenCalledWith('student-1', {
        reasonCode: 'student_withdrew',
        note: null,
        refunds: [
          { paymentId: 'pay-new', amount: 120, refundMethod: 'cash' },
          { paymentId: 'pay-old', amount: 80, refundMethod: 'zelle' },
          { paymentId: 'pay-de', amount: 50, refundMethod: 'zelle' },
        ],
      })
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('a partial refund leaves the rest: blank rows are left out of the payload', async () => {
    (studentsApi.refundCredit as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    renderDialog();
    await waitForPrefill();
    fireEvent.change(amountInput('pay-old'), { target: { value: '' } });
    fireEvent.change(amountInput('pay-de'), { target: { value: '' } });
    expect(total('enr-btw')).toHaveTextContent('Refunding $120.00 of $200.00 credit');
    fireEvent.click(screen.getByRole('button', { name: 'Refund $120.00' }));
    await waitFor(() =>
      expect(studentsApi.refundCredit).toHaveBeenCalledWith('student-1', {
        reasonCode: 'student_withdrew',
        note: null,
        refunds: [{ paymentId: 'pay-new', amount: 120, refundMethod: 'cash' }],
      })
    );
  });

  it('caps: over what is left on a payment, or over the enrollment\'s credit, disables Save', async () => {
    renderDialog();
    await waitForPrefill();

    fireEvent.change(amountInput('pay-old'), { target: { value: '150.01' } });
    expect(screen.getByText(/More than is left on this payment/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Refund \$/ })).toBeDisabled();

    // Within each payment, but $120 + $150 = $270 > the $200 credit.
    fireEvent.change(amountInput('pay-old'), { target: { value: '150' } });
    expect(total('enr-btw')).toHaveTextContent('Refunding $270.00 of $200.00 credit - more than the credit held');
    expect(screen.getByRole('button', { name: /^Refund \$/ })).toBeDisabled();
    expect(studentsApi.refundCredit).not.toHaveBeenCalled();
  });

  it('a $0 total disables Save', async () => {
    renderDialog();
    await waitForPrefill();
    for (const id of ['pay-new', 'pay-old', 'pay-de']) fireEvent.change(amountInput(id), { target: { value: '' } });
    expect(screen.getByRole('button', { name: 'Refund $0.00' })).toBeDisabled();
  });

  it('reason Other needs a note, which is sent trimmed', async () => {
    (studentsApi.refundCredit as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    renderDialog();
    await waitForPrefill();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'other' } });
    expect(screen.getByRole('button', { name: 'Refund $250.00' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Note/), { target: { value: '  handed back at the office  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Refund $250.00' }));
    await waitFor(() =>
      expect(studentsApi.refundCredit).toHaveBeenCalledWith(
        'student-1',
        expect.objectContaining({ reasonCode: 'other', note: 'handed back at the office' })
      )
    );
  });

  it('shows the server error, stays open, and reloads the credit', async () => {
    (studentsApi.refundCredit as ReturnType<typeof vi.fn>).mockRejectedValue({
      response: { data: { error: 'The credit changed - review and try again.' } },
    });
    const { onClose } = renderDialog();
    await waitForPrefill();
    fireEvent.click(screen.getByRole('button', { name: 'Refund $250.00' }));
    expect(await screen.findByText('The credit changed - review and try again.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    await waitFor(() => expect(paymentsApi.getCreditsToRefund).toHaveBeenCalledTimes(2));
  });

  it('while the credit is still loading there is no Refund button, so nothing can be submitted', async () => {
    (paymentsApi.getCreditsToRefund as ReturnType<typeof vi.fn>).mockReturnValue(new Promise(() => {}));
    renderDialog();
    await waitFor(() => expect(paymentsApi.getCreditsToRefund).toHaveBeenCalledWith('student-1'));
    expect(screen.queryByRole('button', { name: /^Refund \$/ })).not.toBeInTheDocument();
    expect(document.querySelector('input[id^="refund-credit-amount-"]')).toBeNull();
  });

  it('no credit held: says so, with no Save button', async () => {
    (paymentsApi.getCreditsToRefund as ReturnType<typeof vi.fn>).mockResolvedValue({ data: [] });
    renderDialog();
    expect(await screen.findByText('No credit is held for this student.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Refund \$/ })).not.toBeInTheDocument();
  });
});
