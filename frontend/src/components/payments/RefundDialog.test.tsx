import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RefundDialog } from './RefundDialog';
import { paymentsApi } from '@/api';
import type { Payment } from '@/types';

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    paymentsApi: { ...actual.paymentsApi, createAdjustment: vi.fn() },
  };
});

afterEach(cleanup);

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
    ...overrides,
  } as Payment;
}

function renderDialog(props: Partial<React.ComponentProps<typeof RefundDialog>> = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={queryClient}>
      <RefundDialog
        isOpen
        onClose={onClose}
        payment={payment()}
        remainingAmount={100}
        studentName="Jane Doe"
        {...props}
      />
    </QueryClientProvider>
  );
  return { onClose };
}

describe('RefundDialog', () => {
  it('defaults the amount to the full remaining amount', async () => {
    renderDialog({ remainingAmount: 60 });
    const amountInput = screen.getByLabelText('Amount') as HTMLInputElement;
    expect(amountInput.value).toBe('60');
  });

  it('shows what is already refunded when the remaining amount is less than the payment amount', () => {
    renderDialog({ payment: payment({ amount: 100 }), remainingAmount: 60 });
    expect(screen.getByText(/40\.00 already refunded/)).toBeInTheDocument();
  });

  it('caps the amount at the remaining amount and shows an error when exceeded', () => {
    renderDialog({ remainingAmount: 50 });
    const amountInput = screen.getByLabelText('Amount');
    fireEvent.change(amountInput, { target: { value: '51' } });
    expect(screen.getByText(/cannot exceed the remaining amount/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /refund \$51\.00/i })).toBeDisabled();
  });

  it('requires a note when the reason is "Other"', () => {
    renderDialog();
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'other' } });
    expect(screen.getByRole('button', { name: /^refund \$/i })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/note/i), { target: { value: 'customer called' } });
    expect(screen.getByRole('button', { name: /^refund \$/i })).not.toBeDisabled();
  });

  it('submits with the entered amount and reason, and closes on success', async () => {
    (paymentsApi.createAdjustment as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    const { onClose } = renderDialog({ payment: payment({ id: 'payment-xyz' }), remainingAmount: 100 });

    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'duplicate_payment' } });
    fireEvent.click(screen.getByRole('button', { name: /refund \$40\.00/i }));

    await waitFor(() =>
      expect(paymentsApi.createAdjustment).toHaveBeenCalledWith('payment-xyz', {
        adjustmentType: 'refund',
        amount: 40,
        reasonCode: 'duplicate_payment',
        note: undefined,
        refundMethod: 'cash',
      })
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('"Refunded by" defaults to how the payment came in, and sends the method picked (migration 011)', async () => {
    (paymentsApi.createAdjustment as ReturnType<typeof vi.fn>).mockResolvedValue({ data: {} });
    renderDialog({ payment: payment({ id: 'payment-zelle', paymentMethod: 'zelle' }), remainingAmount: 100 });

    const method = screen.getByLabelText('Refunded by') as HTMLSelectElement;
    expect(method.value).toBe('zelle');
    fireEvent.change(method, { target: { value: 'check' } });
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: /refund \$25\.00/i }));

    await waitFor(() =>
      expect(paymentsApi.createAdjustment).toHaveBeenCalledWith(
        'payment-zelle',
        expect.objectContaining({ adjustmentType: 'refund', amount: 25, refundMethod: 'check' })
      )
    );
  });

  it('shows a server error message on failure and does not close', async () => {
    (paymentsApi.createAdjustment as ReturnType<typeof vi.fn>).mockRejectedValue({
      response: { data: { error: 'Refund amount exceeds the remaining unadjusted amount' } },
    });
    const { onClose } = renderDialog();

    fireEvent.click(screen.getByRole('button', { name: /^refund \$/i }));

    expect(await screen.findByText(/exceeds the remaining unadjusted amount/i)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('explains that the original payment stays on record', () => {
    renderDialog({ studentName: 'Pat Taylor' });
    expect(screen.getByText(/stays on record exactly as it is/i)).toBeInTheDocument();
    expect(screen.getByText(/Pat Taylor/)).toBeInTheDocument();
  });

  it('renders nothing when closed', () => {
    renderDialog({ isOpen: false });
    expect(screen.queryByRole('heading', { name: 'Refund' })).not.toBeInTheDocument();
  });
});

// fix/number-input-display (docs/TESTING.md section 2.120): what the box
// shows while typing is exactly what was typed, and that number is sent.
describe('RefundDialog amount box: shows what is typed, refunds exactly that', () => {
  it.each([
    ['99', 99],
    ['12.5', 12.5],
    ['12.50', 12.5],
    ['0.50', 0.5],
  ])('clear, type %j: the box shows it and the refund is %s', async (typed, sent) => {
    (paymentsApi.createAdjustment as ReturnType<typeof vi.fn>).mockReset().mockResolvedValue({ data: {} });
    const user = userEvent.setup();
    renderDialog({ remainingAmount: 100 });
    const box = screen.getByLabelText('Amount') as HTMLInputElement;

    await user.clear(box);
    expect(box.value).toBe('');
    await user.type(box, typed);
    expect(box.value).toBe(typed);

    await user.click(screen.getByRole('button', { name: /^refund \$/i }));
    await waitFor(() =>
      expect(paymentsApi.createAdjustment).toHaveBeenCalledWith('payment-1', expect.objectContaining({ amount: sent }))
    );
  });

  it('an empty amount stays empty and cannot be submitted (never sent as 0)', async () => {
    (paymentsApi.createAdjustment as ReturnType<typeof vi.fn>).mockReset();
    const user = userEvent.setup();
    renderDialog({ remainingAmount: 100 });
    const box = screen.getByLabelText('Amount') as HTMLInputElement;

    await user.clear(box);
    await user.tab();
    expect(box.value).toBe('');
    expect(screen.getByRole('button', { name: /^refund \$/i })).toBeDisabled();
    expect(paymentsApi.createAdjustment).not.toHaveBeenCalled();
  });
});
