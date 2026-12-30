import React, { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { studentsApi, approvalsApi } from '@/api';
import { newApprovalRequest } from '@/api/approvals';
import { Button } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { ApprovalNotice } from '@/components/approvals/ApprovalNotice';
import { apiErrorCode, apiErrorMessage } from '@/utils/apiErrorMessage';
import { noteRequired, WRITE_OFF_REASONS } from '@/utils/closeOutReasons';
import { formatMoney } from '@/utils/moneyFormat';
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
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Another student, or opened again: from the beginning.
  useEffect(() => {
    setReasonCode('');
    setNote('');
    setError(null);
  }, [student?.id]);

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

  const valid = reasonCode !== '' && (!noteRequired(reasonCode) || note.trim().length > 0);
  const amount = formatMoney(student.owed);
  return (
    <GlassWindow
      title={isRequest ? `Request a write-off for ${student.fullName}` : `Write off ${student.fullName}'s balance`}
      closeLabel="Close the write-off dialog"
      onClose={onClose}
      saving={mutation.isPending}
      dirty={reasonCode !== '' || note.trim() !== ''}
      footer={
        <>
          <Button variant="secondary" disabled={mutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            loading={mutation.isPending}
            disabled={!valid}
            onClick={() => sendOnce(() => mutation.mutateAsync({ reasonCode, note: note.trim() || null }))}
          >
            {isRequest ? `Ask to write off ${amount}` : `Write off ${amount}`}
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
        This writes off the full {amount} still owed. It is recorded with its reason and can be reversed later from the
        student's record.
      </WindowCard>
      <WindowCard>
        <label htmlFor="who-owes-write-off-reason" className={WINDOW_LABEL}>
          Write-off reason (required)
        </label>
        <select
          id="who-owes-write-off-reason"
          value={reasonCode}
          onChange={(e) => setReasonCode(e.target.value)}
          className={WINDOW_FIELD}
        >
          <option value="">Choose a reason...</option>
          {WRITE_OFF_REASONS.map((r) => (
            <option key={r.value} value={r.value}>
              {r.label}
            </option>
          ))}
        </select>
        <label htmlFor="who-owes-write-off-note" className={`mt-4 ${WINDOW_LABEL}`}>
          {noteRequired(reasonCode) ? 'Note (required for Other)' : 'Note (optional)'}
        </label>
        <textarea
          id="who-owes-write-off-note"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={WINDOW_FIELD}
        />
      </WindowCard>
      {error && <WindowProblem>{error}</WindowProblem>}
    </GlassWindow>
  );
};
