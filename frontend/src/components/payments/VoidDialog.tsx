import React, { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { paymentsApi, approvalsApi } from '@/api';
import { newApprovalRequest } from '@/api/approvals';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { ApprovalNotice } from '@/components/approvals/ApprovalNotice';
import type { Payment, AdjustmentReasonCode } from '@/types';
import { formatMoney } from '@/utils/moneyFormat';
import { ADJUSTMENT_REASON_LABELS } from '@/utils/adjustmentReasons';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { feeAfterVoid } from '@/utils/feeFlagLabels';
import { refreshFeeViews } from '@/utils/refreshFeeViews';
import { useSendOnce } from '@/hooks/useSendOnce';

interface VoidDialogProps {
  isOpen: boolean;
  onClose: () => void;
  payment: Payment | null;
  // The remaining amount a void will cancel - already computed by the
  // caller (payment.netPaid). The void always covers this exact figure;
  // there is no amount field to edit.
  remainingAmount: number;
  onOpenRefund: () => void;
  // §73: 'request' (staff) asks an owner/admin; nothing changes until approved.
  mode?: 'direct' | 'request';
}

// Void's own reason list is a subset of the full adjustment reason set -
// the task names these three plus Other explicitly, distinct from
// refund's full list (which includes reasons like "lesson_cancelled" or
// "student_withdrew" that describe why MONEY is going back, not why a
// RECORD was wrong).
const VOID_REASON_CODES: AdjustmentReasonCode[] = ['entered_in_error', 'duplicate_payment', 'wrong_student', 'other'];

/**
 * Void dialog (payments-adjustments) - explains that a void cancels the
 * FULL remaining amount (no amount field - there is nothing to edit) and
 * points to Refund if money is actually going back to the family. Reason
 * required; note required for "Other". Of a fee's payment it says that the
 * fee is unpaid again after it (docs/ARCHITECTURE.md §67). Submits via
 * POST /payments/:id/adjustments (adjustmentType: 'void').
 */
export const VoidDialog: React.FC<VoidDialogProps> = ({
  isOpen,
  onClose,
  payment,
  remainingAmount,
  onOpenRefund,
  mode = 'direct',
}) => {
  const isRequest = mode === 'request';
  const queryClient = useQueryClient();
  const [reasonCode, setReasonCode] = useState<AdjustmentReasonCode>('entered_in_error');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setReasonCode('entered_in_error');
      setNote('');
      setError(null);
    }
  }, [isOpen]);

  const sendOnce = useSendOnce();
  const mutation = useMutation({
    mutationFn: async () => {
      if (isRequest) {
        await approvalsApi.create(
          newApprovalRequest('payment_void', payment!.id, { reasonCode, note: note.trim() || null })
        );
        return;
      }
      await paymentsApi.createAdjustment(payment!.id, {
        adjustmentType: 'void',
        reasonCode,
        note: note.trim() || undefined,
      });
    },
    onSuccess: () => {
      refreshFeeViews(queryClient);
      onClose();
    },
    onError: (err: unknown) => {
      setError(
        apiErrorMessage(
          err,
          isRequest ? 'Failed to send the request. Please try again.' : 'Failed to void this payment. Please try again.'
        )
      );
    },
  });

  if (!isOpen || !payment) return null;

  const noteRequired = reasonCode === 'other';
  const canSubmit = !noteRequired || note.trim().length > 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || mutation.isPending) return;
    setError(null);
    sendOnce(() => mutation.mutateAsync());
  };

  return (
    <GlassWindow
      title={isRequest ? 'Request a void' : 'Void'}
      closeLabel="Close void dialog"
      onClose={onClose}
      saving={mutation.isPending}
      dirty={reasonCode !== 'entered_in_error' || note.trim() !== ''}
      onSubmit={handleSubmit}
      footer={
        <>
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="destructive" loading={mutation.isPending} disabled={!canSubmit}>
            {isRequest ? `Ask to void ${formatMoney(remainingAmount)}` : `Void ${formatMoney(remainingAmount)}`}
          </Button>
        </>
      }
    >
      {isRequest && (
        <WindowCard>
          <ApprovalNotice />
        </WindowCard>
      )}
      <WindowCard className="!bg-status-warning-bg !text-status-warning-text">
        <p>
          Voiding cancels the full remaining amount ({formatMoney(remainingAmount)}) on this payment - it's for
          correcting a record that shouldn't have been entered this way, not for money going back to the family.
        </p>
        {payment.feeKind && <p className="mt-2 font-semibold">{feeAfterVoid(remainingAmount < Number(payment.amount))}</p>}
        <button
          type="button"
          disabled={mutation.isPending}
          onClick={() => {
            onClose();
            onOpenRefund();
          }}
          className="mt-1 min-h-[44px] rounded-2xl text-left font-semibold underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Money is going back to the family? Use Refund instead.
        </button>
      </WindowCard>

      <WindowCard className="space-y-4">
        <div>
          <label htmlFor="void-reason" className={WINDOW_LABEL}>
            Reason
          </label>
          <select
            id="void-reason"
            value={reasonCode}
            onChange={(e) => setReasonCode(e.target.value as AdjustmentReasonCode)}
            className={WINDOW_FIELD}
          >
            {VOID_REASON_CODES.map((code) => (
              <option key={code} value={code}>
                {ADJUSTMENT_REASON_LABELS[code]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="void-note" className={WINDOW_LABEL}>
            Note {noteRequired ? '(required)' : '(optional)'}
          </label>
          <textarea
            id="void-note"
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
