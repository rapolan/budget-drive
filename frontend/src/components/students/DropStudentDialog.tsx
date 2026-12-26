import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { studentsApi } from '@/api';
import type { CloseOutPreview, CloseOutResult } from '@/api/students';
import { ModalShell, Button, LoadingSpinner } from '@/components/common';
import { apiErrorCode, apiErrorMessage } from '@/utils/apiErrorMessage';
import { CLOSE_OUT_REASONS, noteRequired } from '@/utils/closeOutReasons';
import { formatShortDate, format12Hour } from '@/utils/timeFormat';
import { formatMoney } from '@/utils/moneyFormat';
import { dropMoneyLine } from '@/utils/balanceText';
import { useFormPart } from '@/hooks/useFormDialog';
import { useSendOnce } from '@/hooks/useSendOnce';

interface DropStudentDialogProps {
  // The student to drop; null renders nothing.
  student: { id: string; fullName: string } | null;
  onClose: () => void;
  // Called after a successful drop, with what it did.
  onDropped?: (result: CloseOutResult) => void;
}

const fieldClass =
  'w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 text-sm text-tx-primary focus:outline-none focus:ring-2 focus:ring-primary';

const programLabel = (programType: string) =>
  programType === 'driver_education' ? 'Driver Education' : 'Behind-the-wheel';

/**
 * Drop student (docs/ARCHITECTURE.md §67; internally "close-out" - the API
 * path is /students/:id/close-out) - owner/admin only. Only the leaving
 * part: a required reason, the upcoming lessons that will be cancelled
 * (each inside the late window with an unticked fee box), "Notify the
 * student" (off by default, never for a duplicate record), and one
 * read-only money line. A drop never writes off and never archives - the
 * money is settled any time later from the Balance box.
 *
 * The server does it all in one transaction and re-checks the balance and
 * the lesson list; if either changed since this dialog loaded it refuses,
 * and the dialog reloads its summary.
 */
export const DropStudentDialog: React.FC<DropStudentDialogProps> = ({ student, onClose, onDropped }) => {
  const queryClient = useQueryClient();
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const [lateFeeLessonIds, setLateFeeLessonIds] = useState<string[]>([]);
  const [notifyStudent, setNotifyStudent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReasonCode('');
    setNote('');
    setLateFeeLessonIds([]);
    setNotifyStudent(false);
    setError(null);
  }, [student?.id]);

  const previewQuery = useQuery({
    queryKey: ['close-out-preview', student?.id],
    queryFn: () => studentsApi.getCloseOutPreview(student!.id),
    enabled: !!student,
  });
  const preview: CloseOutPreview | undefined = previewQuery.data?.data;

  // A duplicate record never emails anyone.
  const isDuplicate = reasonCode === 'duplicate_record';
  const canOfferNotify = !!preview?.canNotifyStudent && !isDuplicate && (preview?.futureLessons.length ?? 0) > 0;
  useEffect(() => {
    if (!canOfferNotify) setNotifyStudent(false);
  }, [canOfferNotify]);

  const lateLessons = useMemo(() => preview?.futureLessons.filter((l) => l.withinLateWindow) ?? [], [preview]);
  const reasonValid = reasonCode !== '' && (!noteRequired(reasonCode) || note.trim().length > 0);

  const sendOnce = useSendOnce();
  const dropMutation = useMutation({
    mutationFn: () =>
      studentsApi.closeOut(student!.id, {
        reasonCode,
        note: note.trim() || null,
        expectedOutstanding: preview?.totalOwed ?? 0,
        expectedCredit: preview?.totalCredit ?? 0,
        expectedFutureLessonIds: preview?.futureLessons.map((l) => l.id) ?? [],
        lateFeeLessonIds,
        notifyStudent: canOfferNotify && notifyStudent,
      }),
    onSuccess: (response) => {
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['student'] });
      queryClient.invalidateQueries({ queryKey: ['lessons'] });
      queryClient.invalidateQueries({ queryKey: ['payments'] });
      queryClient.invalidateQueries({ queryKey: ['archive'] });
      if (response.data) onDropped?.(response.data);
      onClose();
    },
    onError: (err: unknown) => {
      const code = apiErrorCode(err);
      setError(apiErrorMessage(err, 'Could not drop this student. Please try again.'));
      // The money or the lessons changed since this loaded: show the new
      // summary so the user reviews it again before confirming.
      if (code === 'BALANCE_CHANGED' || code === 'LESSONS_CHANGED') {
        setLateFeeLessonIds([]);
        previewQuery.refetch();
      }
    },
  });

  useFormPart(
    {
      dirty: reasonCode !== '' || note.trim() !== '' || lateFeeLessonIds.length > 0 || notifyStudent,
      saving: dropMutation.isPending,
      onClose,
    },
    Boolean(student)
  );

  if (!student) return null;

  const toggleLateFee = (lessonId: string) =>
    setLateFeeLessonIds((ids) => (ids.includes(lessonId) ? ids.filter((id) => id !== lessonId) : [...ids, lessonId]));

  return (
    <ModalShell maxWidth="max-w-lg">
      <div className="flex items-center justify-between border-b border-edge-glass/40 px-6 py-4">
        <h2 className="text-lg font-semibold text-tx-primary">Drop {student.fullName}</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-tx-muted hover:bg-surface2 hover:text-tx-secondary transition-all"
          aria-label="Close the drop student dialog"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="max-h-[75vh] overflow-y-auto px-6 py-5 space-y-5">
        {previewQuery.isLoading && <LoadingSpinner />}
        {previewQuery.isError && (
          <div role="alert" className="rounded-md bg-status-danger-bg p-3">
            <p className="text-sm text-status-danger-text">
              {apiErrorMessage(previewQuery.error, 'Could not load this student. Please try again.')}
            </p>
          </div>
        )}

        {preview && !preview.available && (
          <div className="rounded-lg bg-status-warning-bg p-3">
            <p className="text-sm text-status-warning-text">{preview.unavailableReason}</p>
          </div>
        )}

        {preview && preview.available && (
          <>
            {/* 1. Reason */}
            <div className="space-y-2">
              <label htmlFor="drop-reason" className="block text-sm font-medium text-tx-primary">
                Why is this student leaving? (required)
              </label>
              <select
                id="drop-reason"
                value={reasonCode}
                onChange={(e) => setReasonCode(e.target.value)}
                className={fieldClass}
              >
                <option value="">Choose a reason...</option>
                {CLOSE_OUT_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
              <label htmlFor="drop-note" className="block text-xs font-medium text-tx-secondary">
                {noteRequired(reasonCode) ? 'Note (required for Other)' : 'Note (optional)'}
              </label>
              <textarea
                id="drop-note"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className={fieldClass}
              />
            </div>

            {/* 2. What leaving does */}
            <div className="rounded-lg border border-edge p-3 space-y-2" aria-label="What will happen">
              <p className="text-sm font-medium text-tx-primary">This will:</p>
              <ul className="list-disc pl-5 text-sm text-tx-secondary space-y-1">
                <li>
                  Withdraw{' '}
                  {preview.enrollmentsToWithdraw.length === 0
                    ? 'no enrollments (already withdrawn)'
                    : preview.enrollmentsToWithdraw.map((e) => programLabel(e.programType)).join(' and ') +
                      (preview.enrollmentsToWithdraw.length === 1 ? ' enrollment' : ' enrollments')}
                </li>
                <li>
                  Cancel {preview.futureLessons.length} upcoming{' '}
                  {preview.futureLessons.length === 1 ? 'lesson' : 'lessons'} (instructors are notified, calendar events
                  cancelled)
                </li>
                <li>
                  Keep {preview.pastLessonsKept} past {preview.pastLessonsKept === 1 ? 'lesson' : 'lessons'} on record,
                  unchanged
                </li>
              </ul>
            </div>

            {/* Upcoming lessons, with the late-fee choice for late ones */}
            {preview.futureLessons.length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium text-tx-primary">Lessons to cancel</p>
                <ul className="space-y-2">
                  {preview.futureLessons.map((lesson) => (
                    <li key={lesson.id} className="rounded-lg border border-edge px-3 py-2 text-sm">
                      <div className="text-tx-primary">
                        {formatShortDate(lesson.date)}, {format12Hour(lesson.startTime.slice(0, 5))}
                        {lesson.instructorName ? ` - ${lesson.instructorName}` : ''}
                      </div>
                      {lesson.withinLateWindow && (
                        <label className="mt-1 flex items-center gap-2 text-xs text-tx-secondary">
                          <input
                            type="checkbox"
                            checked={lateFeeLessonIds.includes(lesson.id)}
                            onChange={() => toggleLateFee(lesson.id)}
                          />
                          Flag late-cancellation fee for the instructor ({formatMoney(preview.lateFeeAmount)}, within{' '}
                          {preview.lateWindowHours}h)
                        </label>
                      )}
                    </li>
                  ))}
                </ul>
                {lateLessons.length > 0 && (
                  <p className="text-xs text-tx-muted">No fee is flagged unless you tick it.</p>
                )}
              </div>
            )}

            {canOfferNotify && (
              <label className="flex items-center gap-2 text-sm text-tx-secondary">
                <input type="checkbox" checked={notifyStudent} onChange={(e) => setNotifyStudent(e.target.checked)} />
                Notify the student (one email listing the cancelled lessons)
              </label>
            )}

            {/* 3. Money: read-only. A drop never writes off or archives. */}
            <div className="rounded-lg bg-surface2 p-3" aria-label="Balance after the drop">
              <p className="text-sm font-medium text-tx-primary">{dropMoneyLine(preview)}</p>
              <p className="text-xs text-tx-muted">Settle it any time from the Balance box.</p>
            </div>
          </>
        )}

        {error && (
          <div role="alert" className="rounded-md bg-status-danger-bg p-3">
            <p className="text-sm text-status-danger-text">{error}</p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {preview?.available && (
            <Button
              type="button"
              variant="destructive"
              loading={dropMutation.isPending}
              disabled={!reasonValid || dropMutation.isPending || previewQuery.isFetching}
              onClick={() => {
                setError(null);
                sendOnce(() => dropMutation.mutateAsync());
              }}
            >
              Drop student
            </Button>
          )}
        </div>
      </div>
    </ModalShell>
  );
};
