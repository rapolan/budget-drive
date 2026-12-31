import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { studentsApi } from '@/api';
import type { CloseOutPreview, CloseOutResult } from '@/api/students';
import { Button, LoadingSpinner } from '@/components/common';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { WINDOW_FIELD, WINDOW_LABEL } from '@/components/common/windowLook';
import { apiErrorCode, apiErrorMessage } from '@/utils/apiErrorMessage';
import { CLOSE_OUT_REASONS, noteRequired } from '@/utils/closeOutReasons';
import { formatShortDate, format12Hour } from '@/utils/timeFormat';
import { formatMoney } from '@/utils/moneyFormat';
import { dropMoneyLine } from '@/utils/balanceText';
import { owedTo } from '@/utils/feeFlagLabels';
import { useSendOnce } from '@/hooks/useSendOnce';

interface DropStudentDialogProps {
  // The student to drop; null renders nothing.
  student: { id: string; fullName: string } | null;
  onClose: () => void;
  // Called after a successful drop, with what it did.
  onDropped?: (result: CloseOutResult) => void;
  /** Gets the focus when the button that opened the dialog is gone. */
  fallbackRef?: React.RefObject<HTMLElement | null>;
}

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
export const DropStudentDialog: React.FC<DropStudentDialogProps> = ({ student, onClose, onDropped, fallbackRef }) => {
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

  if (!student) return null;

  const toggleLateFee = (lessonId: string) =>
    setLateFeeLessonIds((ids) => (ids.includes(lessonId) ? ids.filter((id) => id !== lessonId) : [...ids, lessonId]));

  return (
    <GlassWindow
      title={`Drop ${student.fullName}`}
      closeLabel="Close the drop student dialog"
      width="lg"
      onClose={onClose}
      saving={dropMutation.isPending}
      dirty={reasonCode !== '' || note.trim() !== '' || lateFeeLessonIds.length > 0 || notifyStudent}
      fallbackRef={fallbackRef}
      footer={
        <>
          <Button variant="secondary" disabled={dropMutation.isPending} onClick={onClose}>
            Cancel
          </Button>
          {preview?.available && (
            <Button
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
        </>
      }
    >
      {previewQuery.isLoading && (
        <WindowCard>
          <LoadingSpinner />
        </WindowCard>
      )}
      {previewQuery.isError && (
        <WindowProblem>
          {apiErrorMessage(previewQuery.error, 'Could not load this student. Please try again.')}
        </WindowProblem>
      )}

      {preview && !preview.available && (
        <WindowCard className="!bg-status-warning-bg !text-status-warning-text">{preview.unavailableReason}</WindowCard>
      )}

      {preview && preview.available && (
        <>
          {/* 1. Reason */}
          <WindowCard>
            <label htmlFor="drop-reason" className={WINDOW_LABEL}>
              Why is this student leaving? (required)
            </label>
            <select
              id="drop-reason"
              value={reasonCode}
              onChange={(e) => setReasonCode(e.target.value)}
              className={WINDOW_FIELD}
            >
              <option value="">Choose a reason...</option>
              {CLOSE_OUT_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            <label htmlFor="drop-note" className={`mt-4 ${WINDOW_LABEL}`}>
              {noteRequired(reasonCode) ? 'Note (required for Other)' : 'Note (optional)'}
            </label>
            <textarea
              id="drop-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={WINDOW_FIELD}
            />
          </WindowCard>

          {/* 2. What leaving does */}
          <WindowCard role="group" aria-label="What will happen">
            <p className="font-semibold text-tx-primary">This will:</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">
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
          </WindowCard>

          {/* Upcoming lessons, with the late-fee choice for late ones */}
          {preview.futureLessons.length > 0 && (
            <WindowCard>
              <p className="font-semibold text-tx-primary">Lessons to cancel</p>
              <ul className="divide-y divide-edge">
                {preview.futureLessons.map((lesson) => (
                  <li key={lesson.id} className="py-2">
                    <div className="text-tx-primary">
                      {formatShortDate(lesson.date)}, {format12Hour(lesson.startTime.slice(0, 5))}
                      {lesson.instructorName ? ` - ${lesson.instructorName}` : ''}
                    </div>
                    {lesson.withinLateWindow && (
                      <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          className="h-5 w-5 shrink-0 accent-primary"
                          checked={lateFeeLessonIds.includes(lesson.id)}
                          onChange={() => toggleLateFee(lesson.id)}
                        />
                        Flag late-cancellation fee, {owedTo([preview.lateFeePayee === 'school' ? null : lesson.instructorName || 'the instructor'])} ({formatMoney(preview.lateFeeAmount)}, within{' '}
                        {preview.lateWindowHours}h)
                      </label>
                    )}
                  </li>
                ))}
              </ul>
              {lateLessons.length > 0 && <p className="text-sm">No fee is flagged unless you tick it.</p>}
            </WindowCard>
          )}

          {canOfferNotify && (
            <WindowCard className="!py-1.5">
              <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-primary"
                  checked={notifyStudent}
                  onChange={(e) => setNotifyStudent(e.target.checked)}
                />
                Notify the student (one email listing the cancelled lessons)
              </label>
            </WindowCard>
          )}

          {/* 3. Money: read-only. A drop never writes off or archives. */}
          <WindowCard role="group" aria-label="Balance after the drop">
            <p className="font-semibold text-tx-primary">{dropMoneyLine(preview)}</p>
            <p>Settle it any time from the Balance box.</p>
          </WindowCard>
        </>
      )}

      {error && <WindowProblem>{error}</WindowProblem>}
    </GlassWindow>
  );
};
