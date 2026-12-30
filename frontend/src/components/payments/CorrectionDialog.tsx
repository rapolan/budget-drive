import React, { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { paymentsApi, approvalsApi } from '@/api';
import { newApprovalRequest } from '@/api/approvals';
import { Button, NumberInput, blankWhenZero } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { ApprovalNotice } from '@/components/approvals/ApprovalNotice';
import type { Payment } from '@/types';
import { formatMoney } from '@/utils/moneyFormat';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { refundMethodOptions } from '@/utils/paymentMethods';
import { useSendOnce } from '@/hooks/useSendOnce';

interface CorrectionDialogProps {
  isOpen: boolean;
  onClose: () => void;
  payment: Payment | null;
  // 'direct' (owner/admin) corrects now; 'request' (staff) asks for approval.
  mode?: 'direct' | 'request';
}

/** The payment's own calendar day, as stored (never shifted by the browser's zone). */
const dayOf = (value: unknown): string => String(value ?? '').split('T')[0];

/**
 * Correct a payment (§73) - for a payment entered wrong (amount, date,
 * method or reference). The original is never edited: it is voided ("entered
 * in error") and a new payment with the corrected details is recorded on the
 * same enrollment, linked back to it. Only for a payment with no refund or
 * void yet; a payment on the wrong student is a Void plus a new payment.
 */
export const CorrectionDialog: React.FC<CorrectionDialogProps> = ({ isOpen, onClose, payment, mode = 'direct' }) => {
  const isRequest = mode === 'request';
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState(0);
  const [date, setDate] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [referenceNumber, setReferenceNumber] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && payment) {
      setAmount(Number(payment.amount));
      setDate(dayOf(payment.date));
      setPaymentMethod(payment.paymentMethod);
      setReferenceNumber(payment.referenceNumber ?? '');
      setNote('');
      setError(null);
    }
  }, [isOpen, payment]);

  const corrected = {
    amount,
    date,
    paymentMethod,
    referenceNumber: referenceNumber.trim() || null,
  };

  const sendOnce = useSendOnce();
  const mutation = useMutation({
    mutationFn: async () => {
      if (isRequest) {
        await approvalsApi.create(
          newApprovalRequest('payment_correction', payment!.id, { note: note.trim(), details: corrected })
        );
        return;
      }
      await paymentsApi.correct(payment!.id, { ...corrected, note: note.trim() });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['approvals'] });
      onClose();
    },
    onError: (err: unknown) => {
      setError(apiErrorMessage(err, 'Failed to correct this payment. Please try again.'));
    },
  });

  const unchanged =
    !payment ||
    (amount === Number(payment.amount) &&
      date === dayOf(payment.date) &&
      paymentMethod === payment.paymentMethod &&
      (referenceNumber.trim() || null) === (payment.referenceNumber || null));
  if (!isOpen || !payment) return null;

  const canSubmit = amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && note.trim().length > 0 && !unchanged;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || mutation.isPending) return;
    setError(null);
    sendOnce(() => mutation.mutateAsync());
  };

  return (
    <GlassWindow
      title={isRequest ? 'Request a correction' : 'Correct payment'}
      closeLabel="Close correction dialog"
      onClose={onClose}
      saving={mutation.isPending}
      dirty={!unchanged || note.trim() !== ''}
      onSubmit={handleSubmit}
      footer={
        <>
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending} disabled={!canSubmit}>
            {isRequest ? 'Send for approval' : 'Correct payment'}
          </Button>
        </>
      }
    >
      {isRequest && (
        <WindowCard>
          <ApprovalNotice />
        </WindowCard>
      )}
      <WindowCard>
        The original {formatMoney(Number(payment.amount))} payment is kept and marked void ("entered in error"). A new
        payment with the details below is recorded in its place, linked to it.
      </WindowCard>

      <WindowCard className="space-y-4">
        <div className="grid gap-x-3 gap-y-4 min-[360px]:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor="correct-amount" className={WINDOW_LABEL}>
              Amount
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-tx-secondary">
                $
              </span>
              <NumberInput
                id="correct-amount"
                step="0.01"
                min="0.01"
                value={amount}
                onValueChange={setAmount}
                format={blankWhenZero}
                autoComplete="nope"
                className={`${WINDOW_FIELD} !pl-8`}
              />
            </div>
          </div>
          <div className="min-w-0">
            <label htmlFor="correct-date" className={WINDOW_LABEL}>
              Date
            </label>
            <input
              id="correct-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className={WINDOW_FIELD}
            />
          </div>
        </div>

        <div className="grid gap-x-3 gap-y-4 min-[360px]:grid-cols-2">
          <div className="min-w-0">
            <label htmlFor="correct-method" className={WINDOW_LABEL}>
              Method
            </label>
            <select
              id="correct-method"
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value)}
              className={WINDOW_FIELD}
            >
              {refundMethodOptions(payment.paymentMethod).map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div className="min-w-0">
            <label htmlFor="correct-reference" className={WINDOW_LABEL}>
              Reference (optional)
            </label>
            <input
              id="correct-reference"
              type="text"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              autoComplete="nope"
              className={WINDOW_FIELD}
            />
          </div>
        </div>

        <div>
          <label htmlFor="correct-note" className={WINDOW_LABEL}>
            What was wrong (required)
          </label>
          <textarea
            id="correct-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            className={WINDOW_FIELD}
            placeholder="e.g. Typed $120, the family paid $150 by Zelle"
          />
        </div>

        {unchanged && <p className="text-sm">Change at least one detail to correct the payment.</p>}
      </WindowCard>

      {error && <WindowProblem>{error}</WindowProblem>}
    </GlassWindow>
  );
};
