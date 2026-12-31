import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import type { PaymentReceiptData } from '@/types';
import { PaymentReceiptDocument } from './PaymentReceiptDocument';

afterEach(cleanup);
const receipt = (over: Partial<PaymentReceiptData>) => ({
  receiptNumber: 'R-1', adjustments: [], studentName: 'Ava Mitchell', amount: 50, date: '2026-12-20', paymentMethod: 'check',
  paymentType: 'cancellation_fee', appliedToProgramType: 'driver_training', enrollmentTotalPaid: 360, enrollmentOutstandingBalance: 0, enrollmentCreditBalance: 270, ...over,
}) as unknown as PaymentReceiptData;

it("a fee's receipt names the fee, without the program or its figures, which don't count it (§67)", () => {
  render(<PaymentReceiptDocument businessName="Test School" receipt={receipt({ feeKind: 'no_show' })} />);
  expect(screen.getByText('No-show fee')).toBeInTheDocument();
  expect(screen.queryByText('driver training')).toBeNull();
  expect(screen.queryByText('Total paid on this enrollment')).toBeNull();
  expect(screen.queryByText('Remaining credit')).toBeNull();
});

it('a receipt for lessons is as it was', () => {
  render(<PaymentReceiptDocument businessName="Test School" receipt={receipt({ feeKind: null })} />);
  expect(screen.getByText('driver training')).toBeInTheDocument();
  expect(screen.getByText('Total paid on this enrollment')).toBeInTheDocument();
  expect(screen.getByText('Remaining credit')).toBeInTheDocument();
});
