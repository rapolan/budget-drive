import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { CorrectionDialog } from './CorrectionDialog';
import { paymentsApi } from '@/api';
import type { Payment } from '@/types';

// fix/number-input-display (docs/TESTING.md section 2.120): the Correct
// payment dialog's amount box shows exactly what was typed, and that number
// is what the correction sends.

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    paymentsApi: { ...actual.paymentsApi, correct: vi.fn() },
  };
});

afterEach(cleanup);

function payment(): Payment {
  return {
    id: 'payment-1',
    tenantId: 'tenant-1',
    studentId: 'student-1',
    enrollmentId: 'enrollment-1',
    amount: '100.00' as unknown as number, // numeric columns arrive as strings
    paymentMethod: 'cash',
    paymentType: 'lesson_payment',
    date: '2026-08-10T00:00:00.000Z' as unknown as Date,
    status: 'confirmed',
    referenceNumber: null,
    createdAt: new Date('2026-08-10'),
    updatedAt: new Date('2026-08-10'),
  } as unknown as Payment;
}

function renderDialog() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <CorrectionDialog isOpen onClose={vi.fn()} payment={payment()} />
    </QueryClientProvider>
  );
}

describe('CorrectionDialog amount box: shows what is typed, corrects to exactly that', () => {
  it('opens with the payment amount', () => {
    renderDialog();
    expect((screen.getByLabelText('Amount') as HTMLInputElement).value).toBe('100');
  });

  it.each([
    ['99', 99],
    ['12.5', 12.5],
    ['12.50', 12.5],
    ['0.50', 0.5],
  ])('clear, type %j: the box shows it and the correction sends %s', async (typed, sent) => {
    (paymentsApi.correct as ReturnType<typeof vi.fn>).mockReset().mockResolvedValue({ data: {} });
    const user = userEvent.setup();
    renderDialog();
    const box = screen.getByLabelText('Amount') as HTMLInputElement;

    await user.clear(box);
    expect(box.value).toBe('');
    await user.type(box, typed);
    expect(box.value).toBe(typed);

    await user.type(screen.getByLabelText(/what was wrong/i), 'typed the wrong amount');
    await user.click(screen.getByRole('button', { name: 'Correct payment' }));
    await waitFor(() =>
      expect(paymentsApi.correct).toHaveBeenCalledWith('payment-1', expect.objectContaining({ amount: sent }))
    );
  });

  it('an empty amount stays empty and cannot be submitted (never sent as 0)', async () => {
    (paymentsApi.correct as ReturnType<typeof vi.fn>).mockReset();
    const user = userEvent.setup();
    renderDialog();
    const box = screen.getByLabelText('Amount') as HTMLInputElement;

    await user.clear(box);
    await user.type(screen.getByLabelText(/what was wrong/i), 'typed the wrong amount');
    expect(box.value).toBe('');
    expect(screen.getByRole('button', { name: 'Correct payment' })).toBeDisabled();
    expect(paymentsApi.correct).not.toHaveBeenCalled();
  });
});
