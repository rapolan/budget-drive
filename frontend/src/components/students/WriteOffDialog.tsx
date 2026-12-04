import React, { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { studentsApi } from '@/api';
import { ModalShell } from '@/components/common';
import { apiErrorCode, apiErrorMessage } from '@/utils/apiErrorMessage';
import { WRITE_OFF_REASONS } from '@/utils/closeOutReasons';
import { formatMoney } from '@/utils/moneyFormat';
import { ReasonForm } from './ReasonForm';

interface WriteOffDialogProps {
  // The closed-out student and their whole remaining balance (every
  // enrollment, from the server); null renders nothing.
  student: { id: string; fullName: string; owed: number } | null;
  onClose: () => void;
}

/**
 * The standalone write-off (docs/ARCHITECTURE.md §67) outside the student
 * record - opened from Payments -> Who owes you. Same form as the record's
 * Close out panel (ReasonForm) and the same rules: always the full
 * remaining balance, its own reason ("Other" needs a note), and the server
 * re-checks the balance; if it changed, the lists refresh and the user
 * reopens it to review the new amount.
 */
export const WriteOffDialog: React.FC<WriteOffDialogProps> = ({ student, onClose }) => {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['students'] });
    queryClient.invalidateQueries({ queryKey: ['payments'] });
    queryClient.invalidateQueries({ queryKey: ['archive'] });
  };

  const mutation = useMutation({
    mutationFn: ({ reasonCode, note }: { reasonCode: string; note: string | null }) =>
      studentsApi.writeOff(student!.id, { reasonCode, note, expectedOutstanding: student!.owed }),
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
        <h2 className="text-lg font-semibold text-tx-primary">Write off {student.fullName}'s balance</h2>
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
        <p className="text-sm text-tx-secondary">
          This writes off the full {formatMoney(student.owed)} still owed. It is recorded with its reason and can be
          reversed later from the student's record.
        </p>
        <ReasonForm
          idPrefix="who-owes-write-off"
          reasons={WRITE_OFF_REASONS}
          label="Write-off reason"
          confirmLabel={`Write off ${formatMoney(student.owed)}`}
          pending={mutation.isPending}
          onCancel={onClose}
          onConfirm={(reasonCode, note) => mutation.mutate({ reasonCode, note })}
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
