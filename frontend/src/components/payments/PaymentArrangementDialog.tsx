import React, { useState, useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { enrollmentsApi } from '@/api';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL, windowChoice } from '@/components/common/windowLook';
import type { PaymentArrangement } from '@/types';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { useSendOnce } from '@/hooks/useSendOnce';

interface PaymentArrangementDialogProps {
  isOpen: boolean;
  onClose: () => void;
  enrollmentId: string | null;
  // The current marker, if one is already set - drives the toggle's
  // initial state and the "who set it and when" display. Null/undefined
  // when nothing is set yet.
  current: PaymentArrangement | null | undefined;
}

/**
 * Payment arrangement dialog (payments-adjustments) - a toggle plus a
 * note, showing who set it and when. No booking-rule behavior is wired to
 * this anywhere; it is purely informational (an amber badge in the
 * who-owes-you list and the payment history header).
 */
export const PaymentArrangementDialog: React.FC<PaymentArrangementDialogProps> = ({
  isOpen,
  onClose,
  enrollmentId,
  current,
}) => {
  const queryClient = useQueryClient();
  const [enabled, setEnabled] = useState(!!current);
  const [note, setNote] = useState(current?.note ?? '');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setEnabled(!!current);
      setNote(current?.note ?? '');
      setError(null);
    }
  }, [isOpen, current]);

  const setMutation = useMutation({
    mutationFn: () => enrollmentsApi.setPaymentArrangement(enrollmentId!, note.trim() || undefined),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['enrollments'] });
      onClose();
    },
    onError: (err: unknown) => {
      setError(apiErrorMessage(err, 'Failed to update the payment arrangement. Please try again.'));
    },
  });

  const clearMutation = useMutation({
    mutationFn: () => enrollmentsApi.clearPaymentArrangement(enrollmentId!),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['enrollments'] });
      onClose();
    },
    onError: (err: unknown) => {
      setError(apiErrorMessage(err, 'Failed to clear the payment arrangement. Please try again.'));
    },
  });

  const sendOnce = useSendOnce();
  const isPending = setMutation.isPending || clearMutation.isPending;
  if (!isOpen || !enrollmentId) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending) return;
    setError(null);
    sendOnce(() => (enabled ? setMutation : clearMutation).mutateAsync());
  };

  return (
    <GlassWindow
      title="Payment Arrangement"
      closeLabel="Close payment arrangement dialog"
      onClose={onClose}
      saving={isPending}
      dirty={enabled !== !!current || note !== (current?.note ?? '')}
      onSubmit={handleSubmit}
      footer={
        <>
          <Button variant="secondary" disabled={isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={isPending}>
            Save
          </Button>
        </>
      }
    >
      <WindowCard>
        Marks this family as on an agreed, non-standard payment plan - they won't show the usual "who owes you" age
        warning. This is informational only and doesn't change any booking rules.
      </WindowCard>

      <WindowCard className="space-y-4">
        <label className={`justify-between ${windowChoice(enabled)}`}>
          <span className="font-semibold">On a payment arrangement</span>
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-5 w-5 shrink-0 accent-primary focus:outline-none"
          />
        </label>

        {enabled && (
          <div>
            <label htmlFor="arrangement-note" className={WINDOW_LABEL}>
              Note (optional)
            </label>
            <textarea
              id="arrangement-note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              className={WINDOW_FIELD}
              placeholder="e.g. Paying $50/month until balance clears"
            />
          </div>
        )}

        {current && (
          <p className="text-sm">
            Last set {new Date(current.setAt).toLocaleDateString()}
            {current.setByName ? ` by ${current.setByName}` : ''}
          </p>
        )}
      </WindowCard>

      {error && <WindowProblem>{error}</WindowProblem>}
    </GlassWindow>
  );
};
