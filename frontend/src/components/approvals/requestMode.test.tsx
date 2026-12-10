import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type React from 'react';
import { RefundDialog } from '@/components/payments/RefundDialog';
import { VoidDialog } from '@/components/payments/VoidDialog';
import { CorrectionDialog } from '@/components/payments/CorrectionDialog';
import { WriteOffDialog } from '@/components/students/WriteOffDialog';
import { approvalsApi, paymentsApi, studentsApi } from '@/api';
import type { Payment } from '@/types';

/**
 * §73 request mode: every staff money dialog sends ONE approval request
 * with the real POST /approvals body (every key present, nulls kept) and
 * never calls the direct endpoint. The direct (owner/admin) path is
 * covered by each dialog's own test file.
 */

vi.mock('@/api', async () => {
  const actual = await vi.importActual<typeof import('@/api')>('@/api');
  return {
    ...actual,
    approvalsApi: { ...actual.approvalsApi, create: vi.fn() },
    paymentsApi: { ...actual.paymentsApi, createAdjustment: vi.fn(), correct: vi.fn() },
    studentsApi: { ...actual.studentsApi, writeOff: vi.fn(), refundCredit: vi.fn() },
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  (approvalsApi.create as ReturnType<typeof vi.fn>).mockResolvedValue({});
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

function wrap(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
}

describe('request mode (staff) - nothing changes until approved', () => {
  it('Refund: "Ask to refund" sends a payment_refund request, not an adjustment', async () => {
    const onClose = vi.fn();
    wrap(<RefundDialog isOpen onClose={onClose} payment={payment()} remainingAmount={100} studentName="Jane Doe" mode="request" />);

    expect(screen.getByText(/approves this before anything changes/i)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Amount'), { target: { value: '40' } });
    fireEvent.click(screen.getByRole('button', { name: /ask to refund \$40\.00/i }));

    await waitFor(() => expect(approvalsApi.create).toHaveBeenCalledTimes(1));
    expect(approvalsApi.create).toHaveBeenCalledWith(
      expect.objectContaining({ requestType: 'payment_refund', subjectId: 'payment-1', amount: 40, details: { refundMethod: 'cash' } })
    );
    expect(paymentsApi.createAdjustment).not.toHaveBeenCalled();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('Void: "Ask to void" sends a payment_void request', async () => {
    wrap(<VoidDialog isOpen onClose={vi.fn()} payment={payment()} remainingAmount={100} onOpenRefund={vi.fn()} mode="request" />);

    fireEvent.click(screen.getByRole('button', { name: /ask to void \$100\.00/i }));

    await waitFor(() => expect(approvalsApi.create).toHaveBeenCalledTimes(1));
    const body = (approvalsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(body).toMatchObject({ requestType: 'payment_void', subjectId: 'payment-1', amount: null, details: {} });
    expect(Object.keys(body).sort()).toEqual(['amount', 'details', 'note', 'reasonCode', 'requestType', 'subjectId']);
    expect(paymentsApi.createAdjustment).not.toHaveBeenCalled();
  });

  it('Correction: sends the corrected fields as a payment_correction request', async () => {
    wrap(<CorrectionDialog isOpen onClose={vi.fn()} payment={payment()} mode="request" />);

    fireEvent.change(screen.getByLabelText(/amount/i), { target: { value: '90' } });
    fireEvent.change(screen.getByLabelText(/what was wrong/i), { target: { value: 'Typed 100, paid 90' } });
    fireEvent.click(screen.getByRole('button', { name: /send for approval/i }));

    await waitFor(() => expect(approvalsApi.create).toHaveBeenCalledTimes(1));
    expect(approvalsApi.create).toHaveBeenCalledWith({
      requestType: 'payment_correction',
      subjectId: 'payment-1',
      amount: null,
      reasonCode: null,
      note: 'Typed 100, paid 90',
      details: { amount: 90, date: '2026-08-10', paymentMethod: 'cash', referenceNumber: null },
    });
    expect(paymentsApi.correct).not.toHaveBeenCalled();
  });

  it('Write-off: sends a write_off request with no figure (the approver confirms what is owed)', async () => {
    wrap(<WriteOffDialog student={{ id: 'student-1', fullName: 'Dana Driver', owed: 150 }} onClose={vi.fn()} mode="request" />);

    expect(screen.getByRole('heading', { name: 'Request a write-off for Dana Driver' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/write-off reason/i), { target: { value: (screen.getByLabelText(/write-off reason/i) as HTMLSelectElement).options[1].value } });
    fireEvent.click(screen.getByRole('button', { name: /ask to write off \$150\.00/i }));

    await waitFor(() => expect(approvalsApi.create).toHaveBeenCalledTimes(1));
    const body = (approvalsApi.create as ReturnType<typeof vi.fn>).mock.calls[0][0];
    expect(body).toMatchObject({ requestType: 'write_off', subjectId: 'student-1', amount: null, details: {} });
    expect(studentsApi.writeOff).not.toHaveBeenCalled();
  });
});
