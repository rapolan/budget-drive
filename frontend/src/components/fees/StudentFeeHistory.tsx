import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { feeFlagsApi } from '@/api';
import type { FeeFlagHistoryEntry } from '@/api/feeFlags';
import { Button } from '@/components/common';
import { Ask } from '@/components/common/Ask';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import {
  feeKindLabel,
  feeOwner,
  formatFeeAmount,
  formatMonthDay,
  officeFeeStatusLabel,
  paidMethodLabel,
} from '@/utils/feeFlagLabels';
import { useSendOnce } from '@/hooks/useSendOnce';
import { refreshFeeViews } from '@/utils/refreshFeeViews';

interface StudentFeeHistoryProps {
  studentId: string;
  // Owner/admin: may undo a "Paid to instructor" (§72).
  canUndo: boolean;
}

/** "Dec 5 (Zelle) by Marcus Webb" - the date, method and who marked it. */
function settledDetail(flag: FeeFlagHistoryEntry): string {
  const parts: string[] = [];
  const day = flag.status === 'waived' ? flag.waivedOn : flag.paidOn;
  if (day) parts.push(formatMonthDay(day));
  if (flag.status === 'paid_to_instructor') {
    const method = paidMethodLabel(flag.instructorPaidMethod);
    if (method) parts.push(`(${method})`);
  }
  if (flag.markedByName) parts.push(`by ${flag.markedByName}`);
  return parts.join(' ');
}

/**
 * The office's fee history for one student (§72): every fee that is no
 * longer outstanding, with its status, date and who marked it. Owner/admin
 * can undo "Paid to instructor" (back to outstanding, logged).
 */
export const StudentFeeHistory: React.FC<StudentFeeHistoryProps> = ({ studentId, canUndo }) => {
  const { data } = useQuery({
    queryKey: ['fee-flags', 'student', studentId, 'history'],
    queryFn: () => feeFlagsApi.getHistoryForStudent(studentId),
  });
  const history = (data?.data ?? []).filter((f) => f.status !== 'outstanding');
  if (history.length === 0) return null;

  return (
    <div className="rounded-lg border border-edge p-4 space-y-2">
      <p className="text-sm font-semibold text-tx-primary">Fee history</p>
      <SettledFees history={history} canUndo={canUndo} />
    </div>
  );
};

/** The settled fees themselves; also in History on the student's own page (§111). */
export const SettledFees: React.FC<{ history: FeeFlagHistoryEntry[]; canUndo: boolean }> = ({ history, canUndo }) => {
  const queryClient = useQueryClient();
  const sendOnce = useSendOnce();
  const [undoing, setUndoing] = useState<FeeFlagHistoryEntry | null>(null);
  const undo = useMutation({
    mutationFn: (id: string) => feeFlagsApi.undoPaidToInstructor(id),
    onSuccess: () => {
      refreshFeeViews(queryClient);
      setUndoing(null);
    },
  });

  return (
    <>
      <ul className="space-y-2">
        {history.map((flag) => {
          const detail = settledDetail(flag);
          return (
            <li key={flag.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-tx-secondary">
                {formatFeeAmount(flag.amount)} {feeKindLabel(flag.reason)}, {formatMonthDay(flag.lessonDate)} -{' '}
                <span className="font-medium text-tx-primary">{officeFeeStatusLabel(flag.status, feeOwner(flag))}</span>
                {detail ? ` ${detail}` : ''}
              </span>
              {canUndo && flag.status === 'paid_to_instructor' && (
                <Button
                  type="button"
                  variant="secondary"
                  loading={undo.isPending && undo.variables === flag.id}
                  disabled={undo.isPending}
                  onClick={() => {
                    undo.reset();
                    setUndoing(flag);
                  }}
                >
                  Undo
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {undoing && (
        <Ask
          question={`Undo "${officeFeeStatusLabel(undoing.status, feeOwner(undoing))}"?`}
          no="Cancel"
          yes="Undo"
          mild
          loading={undo.isPending}
          problem={undo.isError ? apiErrorMessage(undo.error, "Couldn't undo. Try again.") : null}
          onNo={() => setUndoing(null)}
          onYes={() => sendOnce(() => undo.mutateAsync(undoing.id))}
        >
          The fee goes back to outstanding.
        </Ask>
      )}
    </>
  );
};
