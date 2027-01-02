import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { paymentsApi, studentsApi, approvalsApi } from '@/api';
import { newApprovalRequest } from '@/api/approvals';
import { Button, LoadingSpinner } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { ApprovalNotice } from '@/components/approvals/ApprovalNotice';
import type { AdjustmentReasonCode } from '@/types';
import { prefillRefunds, type RefundRowState } from '@/utils/balanceText';
import { formatMoney } from '@/utils/moneyFormat';
import { EXTRA_LESSONS } from '@/utils/studentStatus';
import { formatShortDate } from '@/utils/timeFormat';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { ADJUSTMENT_REASON_LABELS, ADJUSTMENT_REASON_CODES } from '@/utils/adjustmentReasons';
import { defaultRefundMethod, getPaymentMethodLabel, refundMethodOptions } from '@/utils/paymentMethods';
import { useSendOnce } from '@/hooks/useSendOnce';

interface RefundCreditDialogProps {
  // The student whose credit to refund; null renders nothing.
  student: { id: string; fullName: string } | null;
  onClose: () => void;
  // §73: 'request' (staff) asks an owner/admin; nothing changes until approved.
  mode?: 'direct' | 'request';
}

type RowState = RefundRowState;

const programLabel = (programType: string) =>
  programType === 'driver_education' ? 'Driver Education' : 'Behind-the-wheel';

// Money compared in whole cents, never as floats.
const cents = (n: number) => Math.round(n * 100);
const parseAmount = (typed: string): number => {
  if (typed.trim() === '') return 0;
  const n = Number(typed);
  return Number.isFinite(n) ? n : NaN;
};

/**
 * Refund credit (docs/ARCHITECTURE.md §67) - the Balance box's and Credits
 * to refund's action, owner/admin only (the server gates too). Gives back
 * credit the school holds, against the student's own payments: grouped by
 * enrollment (only enrollments holding credit, only THAT enrollment's
 * payments), one editable amount and method per payment, one reason.
 *
 * Each row is capped at what is left on that payment, each enrollment's
 * total at its credit; Save is disabled while anything is over or the
 * total is $0. The server writes one refund row per payment in one
 * transaction and re-checks every cap under lock - records only, no card
 * processor is called.
 */
export const RefundCreditDialog: React.FC<RefundCreditDialogProps> = ({ student, onClose, mode = 'direct' }) => {
  const isRequest = mode === 'request';
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [reasonCode, setReasonCode] = useState<AdjustmentReasonCode>('student_withdrew');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const creditQuery = useQuery({
    queryKey: ['payments', 'credits-to-refund', student?.id],
    queryFn: () => paymentsApi.getCreditsToRefund(student!.id),
    enabled: !!student,
  });
  const enrollments = useMemo(() => creditQuery.data?.data?.[0]?.enrollments ?? [], [creditQuery.data]);

  useEffect(() => {
    setRows(prefillRefunds(enrollments));
  }, [enrollments]);
  useEffect(() => {
    setReasonCode('student_withdrew');
    setNote('');
    setError(null);
  }, [student?.id]);

  const sendOnce = useSendOnce();
  const mutation = useMutation({
    mutationFn: async () => {
      const input = {
        reasonCode,
        note: note.trim() || null,
        refunds: enrollments
          .flatMap((e) => e.payments)
          .filter((p) => cents(parseAmount(rows[p.paymentId]?.amount ?? '')) > 0)
          .map((p) => ({
            paymentId: p.paymentId,
            amount: cents(parseAmount(rows[p.paymentId].amount)) / 100,
            refundMethod: rows[p.paymentId].method,
          })),
      };
      if (isRequest) {
        await approvalsApi.create(
          newApprovalRequest('credit_refund', student!.id, {
            reasonCode: input.reasonCode,
            note: input.note,
            details: { refunds: input.refunds },
          })
        );
        return;
      }
      await studentsApi.refundCredit(student!.id, input);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['student'] });
      queryClient.invalidateQueries({ queryKey: ['archive'] });
      queryClient.invalidateQueries({ queryKey: ['approvals'] });
      onClose();
    },
    onError: (err: unknown) => {
      setError(apiErrorMessage(err, 'Could not record the refund. Please try again.'));
      // The credit may have changed: reload it (and the prefill) for review.
      creditQuery.refetch();
    },
  });

  if (!student) return null;

  const setRow = (paymentId: string, patch: Partial<RowState>) =>
    setRows((r) => ({ ...r, [paymentId]: { ...r[paymentId], ...patch } }));

  // Validation, all in cents.
  let totalCents = 0;
  let invalid = false;
  const enrollmentTotals = enrollments.map((e) => {
    let sum = 0;
    for (const p of e.payments) {
      const amount = parseAmount(rows[p.paymentId]?.amount ?? '');
      if (Number.isNaN(amount) || amount < 0 || cents(amount) > cents(p.remaining)) invalid = true;
      else sum += cents(amount);
    }
    if (sum > cents(e.credit)) invalid = true;
    totalCents += sum;
    return sum;
  });
  const noteRequired = reasonCode === 'other';
  const canSave = !invalid && totalCents > 0 && (!noteRequired || note.trim().length > 0) && !mutation.isPending;

  return (
    <GlassWindow
      title={`${isRequest ? 'Request a credit refund' : 'Refund credit'} - ${student.fullName}`}
      closeLabel="Close the refund credit dialog"
      width="2xl"
      onClose={onClose}
      saving={mutation.isPending}
      dirty={
        reasonCode !== 'student_withdrew' ||
        note.trim() !== '' ||
        JSON.stringify(rows) !== JSON.stringify(prefillRefunds(enrollments))
      }
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSave) return;
        setError(null);
        sendOnce(() => mutation.mutateAsync());
      }}
      footer={
        <>
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          {enrollments.length > 0 && (
            <Button type="submit" loading={mutation.isPending} disabled={!canSave}>
              {isRequest ? `Ask to refund ${formatMoney(totalCents / 100)}` : `Refund ${formatMoney(totalCents / 100)}`}
            </Button>
          )}
        </>
      }
    >
      {isRequest && (
        <WindowCard>
          <ApprovalNotice />
        </WindowCard>
      )}
      {creditQuery.isLoading && (
        <WindowCard>
          <LoadingSpinner />
        </WindowCard>
      )}
      {creditQuery.isError && (
        <WindowProblem>
          {apiErrorMessage(creditQuery.error, 'Could not load the credit. Please try again.')}
        </WindowProblem>
      )}
      {creditQuery.isSuccess && enrollments.length === 0 && (
        <WindowCard>No credit is held for this student.</WindowCard>
      )}

      {enrollments.length > 0 && (
        <WindowCard>
          Each refund is recorded against the payment it came from - the payments stay on record exactly as they are.
          Record here only money you have actually given back.
        </WindowCard>
      )}

      {enrollments.map((e, i) => {
        const over = enrollmentTotals[i] > cents(e.credit);
        return (
          <WindowCard key={e.enrollmentId}>
            <fieldset className="space-y-3">
              <legend className="pb-2 font-semibold text-tx-primary">
                {e.isExtra ? EXTRA_LESSONS : programLabel(e.programType)} - credit {formatMoney(e.credit)}
              </legend>
              <ul className="space-y-3">
                {e.payments.map((p) => {
                  const row = rows[p.paymentId] ?? { amount: '', method: defaultRefundMethod(p.paymentMethod) };
                  const amount = parseAmount(row.amount);
                  const rowOver = !Number.isNaN(amount) && cents(amount) > cents(p.remaining);
                  const amountId = `refund-credit-amount-${p.paymentId}`;
                  const methodId = `refund-credit-method-${p.paymentId}`;
                  return (
                    <li key={p.paymentId} className="border-t border-edge pt-3">
                      <div className="flex flex-wrap justify-between gap-x-3 gap-y-1">
                        <span className="text-tx-primary">
                          {formatShortDate(p.date)} - {getPaymentMethodLabel(p.paymentMethod)} - {formatMoney(p.amount)}
                        </span>
                        {p.alreadyRefunded > 0 && (
                          <span className="text-sm">{formatMoney(p.alreadyRefunded)} already refunded</span>
                        )}
                      </div>
                      <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label htmlFor={amountId} className={WINDOW_LABEL}>
                            Refund amount (up to {formatMoney(p.remaining)})
                          </label>
                          <div className="relative">
                            <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-tx-secondary">
                              $
                            </span>
                            <input
                              id={amountId}
                              type="number"
                              inputMode="decimal"
                              step="0.01"
                              min="0"
                              max={p.remaining}
                              value={row.amount}
                              onChange={(ev) => setRow(p.paymentId, { amount: ev.target.value })}
                              autoComplete="off"
                              className={`${WINDOW_FIELD} pl-7`}
                            />
                          </div>
                          {rowOver && (
                            <p className="mt-1 text-sm text-status-danger-text">
                              More than is left on this payment ({formatMoney(p.remaining)}).
                            </p>
                          )}
                        </div>
                        <div>
                          <label htmlFor={methodId} className={WINDOW_LABEL}>
                            Refunded by
                          </label>
                          <select
                            id={methodId}
                            value={row.method}
                            onChange={(ev) => setRow(p.paymentId, { method: ev.target.value })}
                            className={WINDOW_FIELD}
                          >
                            {refundMethodOptions(p.paymentMethod).map((m) => (
                              <option key={m.value} value={m.value}>
                                {m.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p
                className={`${over ? 'text-status-danger-text' : 'text-tx-secondary'}`}
                aria-live="polite"
                data-testid={`refund-credit-total-${e.enrollmentId}`}
              >
                Refunding {formatMoney(enrollmentTotals[i] / 100)} of {formatMoney(e.credit)} credit
                {over ? ' - more than the credit held' : ''}
              </p>
            </fieldset>
          </WindowCard>
        );
      })}

      {enrollments.length > 0 && (
        <WindowCard className="space-y-4">
          <div>
            <label htmlFor="refund-credit-reason" className={WINDOW_LABEL}>
              Reason
            </label>
            <select
              id="refund-credit-reason"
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
            <label htmlFor="refund-credit-note" className={WINDOW_LABEL}>
              Note {noteRequired ? '(required)' : '(optional)'}
            </label>
            <textarea
              id="refund-credit-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={WINDOW_FIELD}
            />
          </div>
        </WindowCard>
      )}

      {error && <WindowProblem>{error}</WindowProblem>}
    </GlassWindow>
  );
};
