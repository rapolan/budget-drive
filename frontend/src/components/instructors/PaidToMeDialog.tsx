import React, { useState } from 'react';
import { X } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, ModalShell } from '@/components/common';
import { PaidToInstructorFields } from '@/components/fees/PaidToInstructorFields';
import { feeFlagsApi } from '@/api';
import type { FeeFlagForInstructor, InstructorPaidMethod } from '@/api/feeFlags';
import { owesYouLine } from '@/utils/feeFlagLabels';
import { apiErrorMessage } from '@/utils/apiErrorMessage';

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

  const mutation = useMutation({
    mutationFn: () => feeFlagsApi.paidToMe(flag.id, { method: method!, paidOn }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['instructor-fee-flags'] });
      onClose();
    },
  });

  return (
    <ModalShell maxWidth="max-w-md">
      <div className="flex items-center justify-between border-b border-edge-glass/40 px-6 py-4">
        <h2 className="text-lg font-semibold text-tx-primary">Paid to me</h2>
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
          if (method && paidOn) mutation.mutate();
        }}
      >
        <p className="text-sm text-tx-secondary">
          {flag.studentName} · {owesYouLine(flag)}
        </p>
        <PaidToInstructorFields
          idPrefix={`paid-to-me-${flag.id}`}
          method={method}
          paidOn={paidOn}
          today={today}
          onMethodChange={setMethod}
          onPaidOnChange={setPaidOn}
        />
        <p className="text-xs text-tx-muted">You can't undo this yourself - ask the office if it was a mistake.</p>
        {mutation.isError && (
          <div role="alert" className="rounded-md bg-status-danger-bg p-3">
            <p className="text-sm text-status-danger-text">{apiErrorMessage(mutation.error, "Couldn't save. Try again.")}</p>
          </div>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Not yet
          </Button>
          <Button type="submit" disabled={!method || !paidOn} loading={mutation.isPending}>
            Mark paid to me
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
