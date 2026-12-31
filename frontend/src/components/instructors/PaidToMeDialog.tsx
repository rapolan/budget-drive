import React, { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { useSendOnce } from '@/hooks/useSendOnce';
import { PaidToInstructorFields } from '@/components/fees/PaidToInstructorFields';
import { feeFlagsApi } from '@/api';
import type { FeeFlagForInstructor, InstructorPaidMethod } from '@/api/feeFlags';
import { feeLine, missingToMarkPaid, owesYou } from '@/utils/feeFlagLabels';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { refreshFeeViews } from '@/utils/refreshFeeViews';
import { WhyGray } from '@/components/fees/WhyGray';

interface PaidToMeDialogProps {
  flag: FeeFlagForInstructor;
  today: string; // TenantNow.today
  onClose: () => void;
}

/**
 * The instructor's only write about money (§72): mark one of their own
 * outstanding fees "Paid to me", with how and when. Logged; they cannot
 * undo it (owner/admin can), so the dialog says so before they confirm.
 */
export const PaidToMeDialog: React.FC<PaidToMeDialogProps> = ({ flag, today, onClose }) => {
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<InstructorPaidMethod | null>(null);
  const [paidOn, setPaidOn] = useState(today);
  const [openedOn] = useState(today);
  const sendOnce = useSendOnce();
  const whyId = useId();
  const missing = missingToMarkPaid(method, paidOn);

  const mutation = useMutation({
    mutationFn: () => feeFlagsApi.paidToMe(flag.id, { method: method!, paidOn }),
    onSuccess: () => {
      refreshFeeViews(queryClient);
      onClose();
    },
  });

  return (
    <GlassWindow
      title="Paid to me"
      onClose={onClose}
      saving={mutation.isPending}
      dirty={method !== null || paidOn !== openedOn}
      onSubmit={(e) => {
        e.preventDefault();
        if (!missing) sendOnce(() => mutation.mutateAsync());
      }}
      footer={
        <>
          <WhyGray id={whyId} why={missing} />
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Not yet
          </Button>
          <Button type="submit" disabled={missing !== null} loading={mutation.isPending} aria-describedby={missing ? whyId : undefined}>
            Mark paid to me
          </Button>
        </>
      }
    >
      <WindowCard className="!text-tx-primary">
        {flag.studentName} · {owesYou(flag.amount)} · {feeLine(flag)}
      </WindowCard>
      <WindowCard className="space-y-4">
        <PaidToInstructorFields
          idPrefix={`paid-to-me-${flag.id}`}
          method={method}
          paidOn={paidOn}
          today={today}
          onMethodChange={setMethod}
          onPaidOnChange={setPaidOn}
        />
        <p className="text-sm">You can't undo this yourself - ask the office if it was a mistake.</p>
      </WindowCard>
      {mutation.isError && (
        <WindowProblem>{apiErrorMessage(mutation.error, "Couldn't save. Try again.")}</WindowProblem>
      )}
    </GlassWindow>
  );
};
