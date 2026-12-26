import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, ModalShell } from '@/components/common';
import { feeFlagsApi } from '@/api';
import type { InstructorPaidMethod } from '@/api/feeFlags';
import { useTenant } from '@/contexts/TenantContext';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { PaidToInstructorFields } from './PaidToInstructorFields';
import { useFormPart } from '@/hooks/useFormDialog';
import { useSendOnce } from '@/hooks/useSendOnce';

interface MarkFeesPaidDialogProps {
  studentId: string;
  studentName: string;
  onClose: () => void;
}

const total = (flags: { amount: number }[]) => flags.reduce((sum, f) => sum + Number(f.amount), 0).toFixed(2);

/**
 * The office's "Mark paid" for all of a student's outstanding fees (§72),
 * used by the Students list and StudentModal. Each fee is settled by its
 * own payee server-side: a fee owed to the school becomes a payment record;
 * a fee owed to the instructor becomes "Paid to instructor", which needs how
 * and when they were paid - so the dialog asks for those only when at least
 * one outstanding fee is owed to the instructor.
 */
export const MarkFeesPaidDialog: React.FC<MarkFeesPaidDialogProps> = ({ studentId, studentName, onClose }) => {
  const queryClient = useQueryClient();
  const { tenantNow } = useTenant();
  const today = tenantNow?.today ?? '';
  const [method, setMethod] = useState<InstructorPaidMethod | null>(null);
  const [paidOn, setPaidOn] = useState(today);
  const [openedOn] = useState(today);

  const { data, isLoading } = useQuery({
    queryKey: ['fee-flags', 'student', studentId],
    queryFn: () => feeFlagsApi.getOutstandingForStudent(studentId),
  });
  const flags = data?.data ?? [];
  const toInstructor = flags.filter((f) => f.payee === 'instructor');
  const toSchool = flags.filter((f) => f.payee === 'school');
  const needsInstructorDetails = toInstructor.length > 0;

  const sendOnce = useSendOnce();
  const mutation = useMutation({
    mutationFn: () =>
      feeFlagsApi.markStudentFeesPaid(
        studentId,
        needsInstructorDetails && method ? { method, paidOn } : undefined
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fee-flags'] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      onClose();
    },
  });

  useFormPart({ dirty: method !== null || paidOn !== openedOn, saving: mutation.isPending, onClose });

  const canSubmit = flags.length > 0 && (!needsInstructorDetails || (method !== null && paidOn !== ''));

  return (
    <ModalShell maxWidth="max-w-md">
      <div className="flex items-center justify-between border-b border-edge-glass/40 px-6 py-4">
        <h2 className="text-lg font-semibold text-tx-primary">Mark fees paid</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-tx-muted hover:bg-surface2 hover:text-tx-secondary transition-all"
          aria-label="Close"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <form
        className="space-y-4 px-6 py-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSubmit) sendOnce(() => mutation.mutateAsync());
        }}
      >
        {isLoading ? (
          <p className="text-sm text-tx-muted">Loading fees...</p>
        ) : flags.length === 0 ? (
          <p className="text-sm text-tx-secondary">{studentName} has no outstanding fees.</p>
        ) : (
          <>
            <p className="text-sm text-tx-secondary">
              Mark ${total(flags)} in outstanding fees as paid for {studentName}?
            </p>
            {toSchool.length > 0 && needsInstructorDetails && (
              <p className="text-xs text-tx-muted">${total(toSchool)} owed to the school is recorded as a payment.</p>
            )}
            {needsInstructorDetails && (
              <>
                <p className="text-sm text-tx-secondary">
                  ${total(toInstructor)} is owed to the instructor. How and when were they paid?
                </p>
                <PaidToInstructorFields
                  idPrefix={`mark-paid-${studentId}`}
                  method={method}
                  paidOn={paidOn}
                  today={today}
                  onMethodChange={setMethod}
                  onPaidOnChange={setPaidOn}
                />
              </>
            )}
          </>
        )}
        {mutation.isError && (
          <div role="alert" className="rounded-md bg-status-danger-bg p-3">
            <p className="text-sm text-status-danger-text">{apiErrorMessage(mutation.error, "Couldn't mark the fees paid. Try again.")}</p>
          </div>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Not yet
          </Button>
          <Button type="submit" disabled={!canSubmit} loading={mutation.isPending}>
            Mark paid
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
