import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ReasonForm } from './ReasonForm';
import { studentsApi } from '@/api';
import type { WriteOffEntry } from '@/api/students';
import type { StudentCloseOutSummary } from '@/types';
import { Button } from '@/components/common';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import {
  WRITE_OFF_REASONS,
  WRITE_OFF_REVERSAL_REASONS,
  getCloseOutReasonLabel,
  getWriteOffReasonLabel,
  getWriteOffReversalReasonLabel,
} from '@/utils/closeOutReasons';
import { formatShortDate } from '@/utils/timeFormat';
import { formatMoney } from '@/utils/moneyFormat';

interface CloseOutPanelProps {
  studentId: string;
  // The latest close-out (only present while no enrollment is active).
  closeOut: StudentCloseOutSummary | null | undefined;
  // The student's shared server-side balance, never recomputed here.
  outstanding: number;
  archived: boolean;
  // Owner/admin: may write off and reverse (the server gates too).
  canManage: boolean;
}

/**
 * The student record's Close out section (docs/ARCHITECTURE.md §67), for a
 * closed-out student: the who/when/why, the remaining balance with a full-balance write-off, and
 * every write-off with its reversal. Write-offs are append-only - a
 * reversal is a new row, the original is never changed.
 */
export const CloseOutPanel: React.FC<CloseOutPanelProps> = ({
  studentId,
  closeOut,
  outstanding,
  archived,
  canManage,
}) => {
  const queryClient = useQueryClient();
  const [writingOff, setWritingOff] = useState(false);
  const [reversingId, setReversingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const writeOffsQuery = useQuery({
    queryKey: ['students', studentId, 'write-offs'],
    queryFn: () => studentsApi.getWriteOffs(studentId),
    enabled: !!closeOut,
  });
  const writeOffs: WriteOffEntry[] = writeOffsQuery.data?.data ?? [];

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['students'] });
    queryClient.invalidateQueries({ queryKey: ['payments'] });
    queryClient.invalidateQueries({ queryKey: ['archive'] });
  };

  const writeOffMutation = useMutation({
    mutationFn: ({ reasonCode, note }: { reasonCode: string; note: string | null }) =>
      studentsApi.writeOff(studentId, { reasonCode, note, expectedOutstanding: outstanding }),
    onSuccess: () => {
      setWritingOff(false);
      setError(null);
      refresh();
    },
    onError: (err: unknown) => setError(apiErrorMessage(err, 'Could not write off the balance. Please try again.')),
  });

  const reverseMutation = useMutation({
    mutationFn: ({ id, reasonCode, note }: { id: string; reasonCode: string; note: string | null }) =>
      studentsApi.reverseWriteOff(id, { reasonCode, note }),
    onSuccess: () => {
      setReversingId(null);
      setError(null);
      refresh();
    },
    onError: (err: unknown) => setError(apiErrorMessage(err, 'Could not reverse the write-off. Please try again.')),
  });

  // Close out itself starts from the record's header (and the Students
  // list menu); this panel is the close-out's history on the Enrollments
  // tab: who/when/why, the remaining balance, write-offs and reversals.
  if (!closeOut) return null;

  return (
    <section aria-label="Close-out" className="space-y-3 rounded-lg border border-edge p-4">
      <div>
        <p className="text-sm font-medium text-tx-primary">
          Closed out {formatShortDate(closeOut.closedOnDate)} - {getCloseOutReasonLabel(closeOut.reasonCode)}
        </p>
        <p className="text-xs text-tx-muted">
          {closeOut.closedByName ? `By ${closeOut.closedByName}. ` : ''}
          {closeOut.note ? `Note: ${closeOut.note}` : ''}
        </p>
      </div>

      {outstanding > 0 ? (
        <div className="space-y-2">
          <p className="text-sm text-status-warning-text">
            Still owes {formatMoney(outstanding)} - this student stays in your lists until it's paid or written off.
          </p>
          {canManage && !archived && !writingOff && (
            <Button type="button" variant="secondary" size="sm" onClick={() => setWritingOff(true)}>
              Write off {formatMoney(outstanding)}
            </Button>
          )}
          {writingOff && (
            <ReasonForm
              idPrefix="write-off"
              reasons={WRITE_OFF_REASONS}
              label="Write-off reason"
              confirmLabel={`Write off ${formatMoney(outstanding)}`}
              pending={writeOffMutation.isPending}
              onCancel={() => setWritingOff(false)}
              onConfirm={(reasonCode, note) => writeOffMutation.mutate({ reasonCode, note })}
            />
          )}
        </div>
      ) : (
        <p className="text-sm text-tx-secondary">Nothing is owed.</p>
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
