import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { studentsApi, approvalsApi } from '@/api';
import { newApprovalRequest } from '@/api/approvals';
import { ModalShell } from '@/components/common';
import { ApprovalNotice } from '@/components/approvals/ApprovalNotice';
import { apiErrorCode, apiErrorMessage } from '@/utils/apiErrorMessage';
import { WRITE_OFF_REASONS } from '@/utils/closeOutReasons';
import { formatMoney } from '@/utils/moneyFormat';
import { ReasonForm } from './ReasonForm';
import { useSendOnce } from '@/hooks/useSendOnce';

interface WriteOffDialogProps {
  // A dropped or completed student and their whole remaining balance
  // (every enrollment, from the server); null renders nothing.
  student: { id: string; fullName: string; owed: number } | null;
  onClose: () => void;
  // §73: 'request' (staff) asks an owner/admin; the approver writes off
  // whatever is owed when they approve, after seeing it.
  mode?: 'direct' | 'request';
}

/**
 * Write off (docs/ARCHITECTURE.md §67) - opened from the student record's
 * Balance box and from Payments -> Who owes you; owner/admin only, for a
 * Dropped or Completed student who owes. Always the full remaining
 * balance, its own reason ("Other" needs a note), and the server re-checks
 * the balance; if it changed, the lists refresh and the user reopens it to
 * review the new amount.
 */
export const WriteOffDialog: React.FC<WriteOffDialogProps> = ({ student, onClose, mode = 'direct' }) => {
  const isRequest = mode === 'request';
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['students'] });
    queryClient.invalidateQueries({ queryKey: ['payments'] });
    queryClient.invalidateQueries({ queryKey: ['archive'] });
    queryClient.invalidateQueries({ queryKey: ['approvals'] });
  };

  const sendOnce = useSendOnce();
  const mutation = useMutation({
    mutationFn: async ({ reasonCode, note }: { reasonCode: string; note: string | null }) => {
      if (isRequest) {
        await approvalsApi.create(newApprovalRequest('write_off', student!.id, { reasonCode, note }));
        return;
      }
      await studentsApi.writeOff(student!.id, { reasonCode, note, expectedOutstanding: student!.owed });
    },
    onSuccess: () => {
      refresh();
      setError(null);
      onClose();
    },
    onError: (err: unknown) => {
      setError(apiErrorMessage(err, 'Could not write off the balance. Please try again.'));
      if (apiErrorCode(err) === 'BALANCE_CHANGED') refresh();
    },
  });

  if (!student) return null;

  return (
    <ModalShell maxWidth="max-w-md">
      <div className="flex items-center justify-between border-b border-edge-glass/40 px-6 py-4">
        <h2 className="text-lg font-semibold text-tx-primary">
          {isRequest ? `Request a write-off for ${student.fullName}` : `Write off ${student.fullName}'s balance`}
        </h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-tx-muted hover:bg-surface2 hover:text-tx-secondary transition-all"
          aria-label="Close the write-off dialog"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="space-y-3 px-6 py-5">
        {isRequest && <ApprovalNotice />}
        <p className="text-sm text-tx-secondary">
          This writes off the full {formatMoney(student.owed)} still owed. It is recorded with its reason and can be
          reversed later from the student's record.
        </p>
        <ReasonForm
          idPrefix="who-owes-write-off"
          reasons={WRITE_OFF_REASONS}
          label="Write-off reason"
          confirmLabel={isRequest ? `Ask to write off ${formatMoney(student.owed)}` : `Write off ${formatMoney(student.owed)}`}
          pending={mutation.isPending}
          onCancel={onClose}
          inDialog
          onConfirm={(reasonCode, note) => sendOnce(() => mutation.mutateAsync({ reasonCode, note }))}
        />
        {error && (
          <div role="alert" className="rounded-md bg-status-danger-bg p-3">
            <p className="text-sm text-status-danger-text">{error}</p>
          </div>
        )}
      </div>
    </ModalShell>
  );
};
