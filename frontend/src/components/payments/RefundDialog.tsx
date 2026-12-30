import React, { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { paymentsApi, approvalsApi } from '@/api';
import { newApprovalRequest } from '@/api/approvals';
import { Button, NumberInput, blankWhenZero } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { ApprovalNotice } from '@/components/approvals/ApprovalNotice';
import type { Payment, AdjustmentReasonCode } from '@/types';
import { formatMoney } from '@/utils/moneyFormat';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { ADJUSTMENT_REASON_LABELS, ADJUSTMENT_REASON_CODES } from '@/utils/adjustmentReasons';
import { defaultRefundMethod, refundMethodOptions } from '@/utils/paymentMethods';
import { useSendOnce } from '@/hooks/useSendOnce';

interface RefundDialogProps {
  isOpen: boolean;
  onClose: () => void;
  payment: Payment | null;
  // The remaining amount this payment can still be refunded for - already
  // computed by the caller (payment.netPaid), not recomputed here.
  remainingAmount: number;
  studentName: string;
  // §73: 'request' (staff) sends it to an owner/admin for approval -
  // nothing changes until it is approved. Default 'direct' (owner/admin).
  mode?: 'direct' | 'request';
}

/**
 * Refund dialog (payments-adjustments) - amount defaults to and is capped
 * at the full remaining amount, shows what's already been refunded,
 * requires how the money went back ("Refunded by", defaulting to the
 * payment's own method - migration 011) and a reason (note required for
 * "Other"), and explains plainly
 * that the original payment stays on record - this is a NEW row, never an
 * edit to the original. Submits via POST /payments/:id/adjustments
 * (adjustmentType: 'refund').
 */
export const RefundDialog: React.FC<RefundDialogProps> = ({
  isOpen,
  onClose,
  payment,
  remainingAmount,
  studentName,
  mode = 'direct',
}) => {
  const isRequest = mode === 'request';
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState(remainingAmount);
  const [reasonCode, setReasonCode] = useState<AdjustmentReasonCode>('overpaid');
  const [note, setNote] = useState('');
  const [refundMethod, setRefundMethod] = useState(defaultRefundMethod(payment?.paymentMethod));
  const [error, setError] = useState<string | null>(null);

  // Reset to the full remaining amount every time the dialog opens for a
  // (possibly different) payment - never carries a stale amount over from
  // a previous refund on a different payment.
  useEffect(() => {
    if (isOpen) {
      setAmount(remainingAmount);
      setReasonCode('overpaid');
      setNote('');
      setRefundMethod(defaultRefundMethod(payment?.paymentMethod));
      setError(null);
    }
  }, [isOpen, remainingAmount, payment?.paymentMethod]);

  const sendOnce = useSendOnce();
  const mutation = useMutation({
    mutationFn: async () => {
      if (isRequest) {
        await approvalsApi.create(
          newApprovalRequest('payment_refund', payment!.id, {
            amount,
            reasonCode,
            note: note.trim() || null,
            details: { refundMethod },
          })
        );
        return;
      }
      await paymentsApi.createAdjustment(payment!.id, {
        adjustmentType: 'refund',
        amount,
        reasonCode,
        note: note.trim() || undefined,
        refundMethod,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['approvals'] });
      onClose();
    },
    onError: (err: unknown) => {
      setError(
        apiErrorMessage(
          err,
          isRequest ? 'Failed to send the request. Please try again.' : 'Failed to record the refund. Please try again.'
        )
      );
    },
  });

  if (!isOpen || !payment) return null;

  const alreadyRefunded = payment.amount - remainingAmount;
  const noteRequired = reasonCode === 'other';
  const canSubmit =
    amount > 0 && amount <= remainingAmount && refundMethod !== '' && (!noteRequired || note.trim().length > 0);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || mutation.isPending) return;
    setError(null);
    sendOnce(() => mutation.mutateAsync());
  };

  return (
    <GlassWindow
      title={isRequest ? 'Request a refund' : 'Refund'}
      closeLabel="Close refund dialog"
      onClose={onClose}
      saving={mutation.isPending}
      dirty={
        amount !== remainingAmount ||
        reasonCode !== 'overpaid' ||
        note.trim() !== '' ||
        refundMethod !== defaultRefundMethod(payment.paymentMethod)
      }
      onSubmit={handleSubmit}
      footer={
        <>
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={mutation.isPending} disabled={!canSubmit}>
            {isRequest ? `Ask to refund ${formatMoney(amount)}` : `Refund ${formatMoney(amount)}`}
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
        The original payment stays on record exactly as it is - this is recorded as a separate entry showing how the
        school returned the money to {studentName}.
        {alreadyRefunded > 0 && (
          <span className="mt-2 block text-tx-primary">
            {formatMoney(alreadyRefunded)} already refunded on this payment.
          </span>
        )}
      </WindowCard>

      <WindowCard className="space-y-4">
        <div>
          <label htmlFor="refund-amount" className={WINDOW_LABEL}>
            Amount
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-tx-secondary">
              $
            </span>
            <NumberInput
              id="refund-amount"
              step="0.01"
              min="0.01"
              max={remainingAmount}
              value={amount}
              onValueChange={setAmount}
              format={blankWhenZero}
              autoComplete="nope"
              className={`${WINDOW_FIELD} !pl-8`}
            />
          </div>
          <p className="mt-1.5 text-sm">Up to {formatMoney(remainingAmount)} remaining</p>
          {amount > remainingAmount && (
            <p className="mt-1 text-sm text-status-danger-text">Cannot exceed the remaining amount.</p>
          )}
        </div>

        <div>
          <label htmlFor="refund-method" className={WINDOW_LABEL}>
            Refunded by
          </label>
          <select
            id="refund-method"
            value={refundMethod}
            onChange={(e) => setRefundMethod(e.target.value)}
            className={WINDOW_FIELD}
          >
            {refundMethodOptions(payment.paymentMethod).map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="refund-reason" className={WINDOW_LABEL}>
            Reason
          </label>
          <select
            id="refund-reason"
            value={reasonCode}
            onChange={(e) => setReasonCode(e.target.value as AdjustmentReasonCode)}
            className={WINDOW_FIELD}
          >
            {ADJUSTMENT_REASON_CODES.map((code) => (
              <option key={code} value={code}>
                {ADJUSTMENT_REASON_LABELS[code]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="refund-note" className={WINDOW_LABEL}>
            Note {noteRequired ? '(required)' : '(optional)'}
          </label>
          <textarea
            id="refund-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            className={WINDOW_FIELD}
            placeholder={noteRequired ? 'Required when the reason is "Other"' : 'Optional details'}
          />
        </div>
      </WindowCard>

      {error && <WindowProblem>{error}</WindowProblem>}
    </GlassWindow>
  );
};
