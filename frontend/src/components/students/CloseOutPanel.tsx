import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
  noteRequired,
} from '@/utils/closeOutReasons';
import { formatShortDate } from '@/utils/timeFormat';
import { formatMoney } from '@/utils/moneyFormat';

const fieldClass =
  'w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 text-sm text-tx-primary focus:outline-none focus:ring-2 focus:ring-primary';

interface CloseOutPanelProps {
  studentId: string;
  // The latest close-out (only present while no enrollment is active).
  closeOut: StudentCloseOutSummary | null | undefined;
  // The student's shared server-side balance, never recomputed here.
  outstanding: number;
  archived: boolean;
  // The server's own answer (student.closeOutAvailable) - the same rule it
  // enforces, so the button never appears for a student it would refuse
  // (completed, already closed out, archived).
  closeOutAvailable: boolean;
  // Owner/admin: may close out, write off and reverse (the server gates too).
  canManage: boolean;
  onStartCloseOut: () => void;
}

/** A reason dropdown + note, used for the write-off and the reversal. */
const ReasonForm: React.FC<{
  idPrefix: string;
  reasons: readonly { value: string; label: string }[];
  label: string;
  confirmLabel: string;
  pending: boolean;
  onCancel: () => void;
  onConfirm: (reasonCode: string, note: string | null) => void;
}> = ({ idPrefix, reasons, label, confirmLabel, pending, onCancel, onConfirm }) => {
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const valid = reasonCode !== '' && (!noteRequired(reasonCode) || note.trim().length > 0);
  return (
    <div className="space-y-2 rounded-lg border border-edge p-3">
      <label htmlFor={`${idPrefix}-reason`} className="block text-xs font-medium text-tx-secondary">
        {label} (required)
      </label>
      <select id={`${idPrefix}-reason`} value={reasonCode} onChange={(e) => setReasonCode(e.target.value)} className={fieldClass}>
        <option value="">Choose a reason...</option>
        {reasons.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>
      <label htmlFor={`${idPrefix}-note`} className="block text-xs font-medium text-tx-secondary">
        {noteRequired(reasonCode) ? 'Note (required for Other)' : 'Note (optional)'}
      </label>
      <textarea id={`${idPrefix}-note`} rows={2} value={note} onChange={(e) => setNote(e.target.value)} className={fieldClass} />
      <div className="flex gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          loading={pending}
          disabled={!valid || pending}
          onClick={() => onConfirm(reasonCode, note.trim() || null)}
        >
          {confirmLabel}
        </Button>
      </div>
    </div>
  );
};

/**
 * The student record's Close out section (docs/ARCHITECTURE.md §67): the
 * "Close out student" entry point, and for a closed-out student the
 * who/when/why, the remaining balance with a full-balance write-off, and
 * every write-off with its reversal. Write-offs are append-only - a
 * reversal is a new row, the original is never changed.
 */
export const CloseOutPanel: React.FC<CloseOutPanelProps> = ({
  studentId,
  closeOut,
  outstanding,
  archived,
  closeOutAvailable,
  canManage,
  onStartCloseOut,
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

  if (!closeOut) {
    if (!canManage || archived || !closeOutAvailable) return null;
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-edge p-3">
        <p className="text-sm text-tx-secondary">
          Leaving? Close out withdraws every enrollment, cancels upcoming lessons and records why - in one step.
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={onStartCloseOut}>
          Close out student
        </Button>
      </div>
    );
  }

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
