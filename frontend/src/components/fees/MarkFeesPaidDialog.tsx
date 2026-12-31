import React, { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { feeFlagsApi } from '@/api';
import type { InstructorPaidMethod } from '@/api/feeFlags';
import { useTenant } from '@/contexts/TenantContext';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { listed } from '@/utils/bookingTimes';
import { missingToMarkPaid, owedTo } from '@/utils/feeFlagLabels';
import { owedByInstructor } from '@/utils/lessonFees';
import { refreshFeeViews } from '@/utils/refreshFeeViews';
import { PaidToInstructorFields } from './PaidToInstructorFields';
import { WhyGray } from './WhyGray';
import { useSendOnce } from '@/hooks/useSendOnce';

interface MarkFeesPaidDialogProps {
  studentId: string;
  studentName: string;
  onClose: () => void;
  /** Gets the focus when the button that opened the dialog is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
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
export const MarkFeesPaidDialog: React.FC<MarkFeesPaidDialogProps> = ({
  studentId,
  studentName,
  onClose,
  fallbackRef,
}) => {
  const whyId = useId();
  const queryClient = useQueryClient();
  const { tenantNow } = useTenant();
  const today = tenantNow?.today ?? '';
  const [method, setMethod] = useState<InstructorPaidMethod | null>(null);
  const [paidOn, setPaidOn] = useState(today);
  const [openedOn] = useState(today);

  const outstanding = ['fee-flags', 'student', studentId];
  const { data, isLoading, isError, isFetching, refetch } = useQuery({
    queryKey: outstanding,
    queryFn: () => feeFlagsApi.getOutstandingForStudent(studentId),
  });
  const flags = data?.data ?? [];
  const toInstructor = flags.filter((f) => f.payee === 'instructor');
  const toSchool = flags.filter((f) => f.payee === 'school');
  const needsInstructorDetails = toInstructor.length > 0;

  const sendOnce = useSendOnce();
  const mutation = useMutation({
    mutationFn: () =>
      feeFlagsApi.markStudentFeesPaid(studentId, needsInstructorDetails && method ? { method, paidOn } : undefined),
    onSuccess: () => {
      // The server marked all of them.
      queryClient.setQueryData<typeof data>(outstanding, (now) => now && { ...now, data: [] });
      refreshFeeViews(queryClient);
      onClose();
    },
    // Somebody else may have cleared one meanwhile.
    onError: () => refreshFeeViews(queryClient),
  });

  const missing = needsInstructorDetails ? missingToMarkPaid(method, paidOn) : null;
  const canSubmit = flags.length > 0 && !missing;
  const notLoaded = isError && !data;

  return (
    <GlassWindow
      title="Mark fees paid"
      onClose={onClose}
      saving={mutation.isPending}
      dirty={method !== null || paidOn !== openedOn}
      fallbackRef={fallbackRef}
      onSubmit={(e) => {
        e.preventDefault();
        if (canSubmit) sendOnce(() => mutation.mutateAsync());
      }}
      footer={
        <>
          <WhyGray id={whyId} why={missing} />
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Not yet
          </Button>
          <Button type="submit" disabled={!canSubmit} loading={mutation.isPending} aria-describedby={missing ? whyId : undefined}>
            Mark paid
          </Button>
        </>
      }
    >
      <WindowCard className="space-y-4">
        {isLoading ? (
          <p>Loading fees...</p>
        ) : notLoaded ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="alert" className="text-status-danger-text">Couldn&apos;t load the fees.</p>
            <Button variant="secondary" loading={isFetching} onClick={() => void refetch()}>Try again</Button>
          </div>
        ) : flags.length === 0 ? (
          <p>{studentName} has no outstanding fees.</p>
        ) : (
          <>
            <p>
              Mark ${total(flags)} in outstanding fees as paid for {studentName}?
            </p>
            {toSchool.length > 0 && needsInstructorDetails && (
              <p className="text-sm">${total(toSchool)} owed to the school is recorded as a payment.</p>
            )}
            {needsInstructorDetails && (
              <>
                <p>{listed(owedByInstructor(toInstructor).map(({ name, amount }) => `$${amount.toFixed(2)} is ${owedTo([name])}`))}. How and when were they paid?</p>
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
      </WindowCard>
      {mutation.isError && (
        <WindowProblem>{apiErrorMessage(mutation.error, "Couldn't mark the fees paid. Try again.")}</WindowProblem>
      )}
    </GlassWindow>
  );
};
