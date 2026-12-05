import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ReasonForm } from './ReasonForm';
import { studentsApi } from '@/api';
import type { WriteOffEntry } from '@/api/students';
import type { StudentCloseOutSummary } from '@/types';
import { Button } from '@/components/common';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import {
  WRITE_OFF_REVERSAL_REASONS,
  getCloseOutReasonLabel,
  getWriteOffReasonLabel,
  getWriteOffReversalReasonLabel,
} from '@/utils/closeOutReasons';
import { formatShortDate } from '@/utils/timeFormat';
import { formatMoney } from '@/utils/moneyFormat';

interface CloseOutPanelProps {
  studentId: string;
  // The latest drop record (only present while no enrollment is active).
  closeOut: StudentCloseOutSummary | null | undefined;
  // Look up write-offs (any student with money history - a completed
  // student can be written off too, with no drop record).
  hasMoneyHistory: boolean;
  archived: boolean;
  // Owner/admin: may reverse a write-off (the server gates too).
  canManage: boolean;
}

/**
 * The student record's drop record and write-offs (docs/ARCHITECTURE.md
 * §67; internally "close-out"), on the Enrollments tab: who dropped the
 * student, when and why, and every write-off with its reversal. Write-offs
 * are append-only - a reversal is a new row, the original is never
 * changed. Settling money (record payment, refund credit, write off) lives
 * in the Balance box on the main tab, not here.
 */
export const CloseOutPanel: React.FC<CloseOutPanelProps> = ({
  studentId,
  closeOut,
  hasMoneyHistory,
  archived,
  canManage,
}) => {
  const queryClient = useQueryClient();
  const [reversingId, setReversingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const writeOffsQuery = useQuery({
    queryKey: ['students', studentId, 'write-offs'],
    queryFn: () => studentsApi.getWriteOffs(studentId),
    enabled: !!closeOut || hasMoneyHistory,
  });
  const writeOffs: WriteOffEntry[] = writeOffsQuery.data?.data ?? [];

  const reverseMutation = useMutation({
    mutationFn: ({ id, reasonCode, note }: { id: string; reasonCode: string; note: string | null }) =>
      studentsApi.reverseWriteOff(id, { reasonCode, note }),
    onSuccess: () => {
      setReversingId(null);
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['archive'] });
    },
    onError: (err: unknown) => setError(apiErrorMessage(err, 'Could not reverse the write-off. Please try again.')),
  });

  if (!closeOut && writeOffs.length === 0) return null;

  return (
    <section aria-label="Drop and write-offs" className="space-y-3 rounded-lg border border-edge p-4">
      {closeOut && (
        <div>
          <p className="text-sm font-medium text-tx-primary">
            Dropped {formatShortDate(closeOut.closedOnDate)} - {getCloseOutReasonLabel(closeOut.reasonCode)}
          </p>
          <p className="text-xs text-tx-muted">
            {closeOut.closedByName ? `By ${closeOut.closedByName}. ` : ''}
            {closeOut.note ? `Note: ${closeOut.note}` : ''}
          </p>
        </div>
      )}

      {writeOffs.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wide text-tx-muted">Written off</p>
          <ul className="space-y-2">
            {writeOffs.map((w) => (
              <li key={w.id} className="rounded-lg bg-surface2 px-3 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-tx-primary">
                    {w.entryType === 'write_off'
                      ? `Written off ${formatMoney(w.amount)} - ${getWriteOffReasonLabel(w.reasonCode)}`
                      : `Reversed ${formatMoney(w.amount)} - ${getWriteOffReversalReasonLabel(w.reasonCode)}`}
                  </span>
                  <span className="text-xs text-tx-muted">
                    {formatShortDate(w.createdAtDateLocal)}
                    {w.createdByName ? ` - ${w.createdByName}` : ''}
                  </span>
                </div>
                {w.note && <p className="text-xs text-tx-muted">{w.note}</p>}
                {w.entryType === 'write_off' && w.reversedById && (
                  <p className="text-xs text-tx-muted">Reversed - the amount is owed again.</p>
                )}
                {canManage && !archived && w.entryType === 'write_off' && !w.reversedById && reversingId !== w.id && (
                  <Button type="button" variant="secondary" size="sm" className="mt-1" onClick={() => setReversingId(w.id)}>
                    Reverse
                  </Button>
                )}
                {reversingId === w.id && (
                  <div className="mt-2">
                    <ReasonForm
                      idPrefix={`reverse-${w.id}`}
                      reasons={WRITE_OFF_REVERSAL_REASONS}
                      label="Why reverse it?"
                      confirmLabel={`Reverse - owe ${formatMoney(w.amount)} again`}
                      pending={reverseMutation.isPending}
                      onCancel={() => setReversingId(null)}
                      onConfirm={(reasonCode, note) => reverseMutation.mutate({ id: w.id, reasonCode, note })}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <div role="alert" className="rounded-md bg-status-danger-bg p-3">
          <p className="text-sm text-status-danger-text">{error}</p>
        </div>
      )}
    </section>
  );
};
