import React, { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { paymentsApi, approvalsApi } from '@/api';
import { newApprovalRequest } from '@/api/approvals';
import { ModalShell, Button, NumberInput, blankWhenZero } from '@/components/common';
import { ApprovalNotice } from '@/components/approvals/ApprovalNotice';
import type { Payment } from '@/types';
import { formatMoney } from '@/utils/moneyFormat';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { refundMethodOptions } from '@/utils/paymentMethods';
import { useFormPart } from '@/hooks/useFormDialog';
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
  useFormPart({ dirty: !unchanged || note.trim() !== '', saving: mutation.isPending, onClose }, isOpen && Boolean(payment));

  if (!isOpen || !payment) return null;

  const canSubmit = amount > 0 && /^\d{4}-\d{2}-\d{2}$/.test(date) && note.trim().length > 0 && !unchanged;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || mutation.isPending) return;
    setError(null);
    sendOnce(() => mutation.mutateAsync());
  };

  const field = 'block w-full rounded-lg border border-edge-strong py-2 px-3 bg-surface focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

  return (
    <ModalShell maxWidth="max-w-md">
      <div className="flex items-center justify-between border-b border-edge-glass/40 px-6 py-4">
        <h2 className="text-lg font-semibold text-tx-primary">{isRequest ? 'Request a correction' : 'Correct payment'}</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-tx-muted hover:bg-surface2 hover:text-tx-secondary transition-all"
          aria-label="Close correction dialog"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <form onSubmit={handleSubmit} className="px-6 py-5 space-y-4">
        {isRequest && <ApprovalNotice />}
        <p className="text-sm text-tx-secondary">
          The original {formatMoney(Number(payment.amount))} payment is kept and marked void ("entered in error"). A new
          payment with the details below is recorded in its place, linked to it.
        </p>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="correct-amount" className="block text-sm font-medium text-tx-secondary mb-1">
              Amount
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3 text-tx-muted">$</span>
              <NumberInput
                id="correct-amount"
                step="0.01"
                min="0.01"
                value={amount}
                onValueChange={setAmount}
                format={blankWhenZero}
                autoComplete="nope"
                className={`${field} pl-7`}
              />
            </div>
          </div>
          <div>
            <label htmlFor="correct-date" className="block text-sm font-medium text-tx-secondary mb-1">
              Date
            </label>
            <input id="correct-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} className={field} />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="correct-method" className="block text-sm font-medium text-tx-secondary mb-1">
              Method
            </label>
            <select id="correct-method" value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className={field}>
              {refundMethodOptions(payment.paymentMethod).map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="correct-reference" className="block text-sm font-medium text-tx-secondary mb-1">
              Reference (optional)
            </label>
            <input
              id="correct-reference"
              type="text"
              value={referenceNumber}
              onChange={(e) => setReferenceNumber(e.target.value)}
              autoComplete="nope"
              className={field}
            />
          </div>
        </div>

        <div>
          <label htmlFor="correct-note" className="block text-sm font-medium text-tx-secondary mb-1">
            What was wrong (required)
          </label>
          <textarea
            id="correct-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            className={`${field} text-sm`}
            placeholder="e.g. Typed $120, the family paid $150 by Zelle"
          />
        </div>

        {unchanged && <p className="text-xs text-tx-muted">Change at least one detail to correct the payment.</p>}

        {error && (
          <div className="rounded-md bg-status-danger-bg p-3">
            <p className="text-sm text-status-danger-text">{error}</p>
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={mutation.isPending} disabled={!canSubmit}>
            {isRequest ? 'Send for approval' : 'Correct payment'}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
