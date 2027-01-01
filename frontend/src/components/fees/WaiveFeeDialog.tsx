import React, { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { approvalsApi, feeFlagsApi } from '@/api';
import { newApprovalRequest } from '@/api/approvals';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { useSendOnce } from '@/hooks/useSendOnce';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { refreshFeeViews } from '@/utils/refreshFeeViews';

interface WaiveFeeDialogProps {
  feeId: string;
  studentName: string;
  /** "No-show, Dec 21, $50, owed to Maria Lopez" */
  what: string;
  /** Staff: an owner or admin approves it first (§73). */
  asks: boolean;
  onClose: () => void;
  fallbackRef?: React.RefObject<HTMLElement | null>;
}

/** The same waiving as on the student's full record: a reason, and for staff a request (docs/ARCHITECTURE.md §72, §73). */
export const WaiveFeeDialog: React.FC<WaiveFeeDialogProps> = ({ feeId, studentName, what, asks, onClose, fallbackRef }) => {
  const id = useId();
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const sendOnce = useSendOnce();
  const waive = useMutation({
    mutationFn: async () => {
      if (asks) await approvalsApi.create(newApprovalRequest('fee_waiver', feeId, { note: reason.trim() }));
      else await feeFlagsApi.waive(feeId, reason);
    },
    onSuccess: () => {
      refreshFeeViews(queryClient);
      if (!asks) onClose();
    },
    // Somebody else may have cleared it meanwhile.
    onError: () => refreshFeeViews(queryClient),
  });
  if (asks && waive.isSuccess) {
    return (
      <GlassWindow title="Waiver requested" line={studentName} justShows onClose={onClose} fallbackRef={fallbackRef} footer={<Button onClick={onClose}>Done</Button>}>
        <WindowCard><p role="status">An owner or admin decides. Until then the fee stays unpaid.</p></WindowCard>
      </GlassWindow>
    );
  }
  return (
    <GlassWindow
      title={asks ? 'Ask to waive the fee' : 'Waive the fee'}
      line={studentName}
      onClose={onClose}
      saving={waive.isPending}
      dirty={reason.trim() !== ''}
      fallbackRef={fallbackRef}
      onSubmit={(event) => {
        event.preventDefault();
        if (reason.trim()) void sendOnce(() => waive.mutateAsync());
      }}
      footer={
        <>
          <Button variant="secondary" disabled={waive.isPending} onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={asks ? 'primary' : 'destructive'} disabled={!reason.trim()} loading={waive.isPending}>{asks ? 'Ask to waive' : 'Waive'}</Button>
        </>
      }
    >
      <WindowCard>
        <p className="font-semibold text-tx-primary">{what}</p>
        <p>{asks ? 'An owner or admin approves this before anything changes.' : 'The student then owes this fee no more.'}</p>
      </WindowCard>
      <WindowCard>
        <label htmlFor={id} className={WINDOW_LABEL}>Reason for waiving</label>
        <input id={id} type="text" value={reason} onChange={(e) => setReason(e.target.value)} className={WINDOW_FIELD} placeholder="e.g. first offense, goodwill" autoComplete="off" />
      </WindowCard>
      {waive.isError && <WindowProblem>{apiErrorMessage(waive.error, asks ? 'Could not send the request.' : "Couldn't waive the fee. Try again.")}</WindowProblem>}
    </GlassWindow>
  );
};
