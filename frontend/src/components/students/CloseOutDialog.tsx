import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { studentsApi } from '@/api';
import type { CloseOutPreview, CloseOutResult } from '@/api/students';
import { ModalShell, Button, LoadingSpinner } from '@/components/common';
import { apiErrorCode, apiErrorMessage } from '@/utils/apiErrorMessage';
import { CLOSE_OUT_REASONS, WRITE_OFF_REASONS, noteRequired } from '@/utils/closeOutReasons';
import { formatShortDate, format12Hour } from '@/utils/timeFormat';
import { formatMoney } from '@/utils/moneyFormat';

interface CloseOutDialogProps {
  // The student to close out; null renders nothing.
  student: { id: string; fullName: string } | null;
  onClose: () => void;
  // Called after a successful close-out, with what it did.
  onClosedOut?: (result: CloseOutResult) => void;
}

const fieldClass =
  'w-full rounded-lg border border-edge-strong bg-surface px-3 py-2 text-sm text-tx-primary focus:outline-none focus:ring-2 focus:ring-primary';

const programLabel = (programType: string) =>
  programType === 'driver_education' ? 'Driver Education' : 'Behind-the-wheel';

/**
 * Close out student (docs/ARCHITECTURE.md §67) - owner/admin only. One
 * guided action: a required reason, then a summary of exactly what will
 * happen (enrollments withdrawn, future lessons cancelled, past lessons
 * kept, the balance kept owed or written off, archived or not) before the
 * user confirms. The server does it all in one transaction and re-checks
 * the balance and the lesson list; if either changed since this dialog
 * loaded it refuses, and the dialog reloads its summary.
 *
 * Fee flags are never automatic: each lesson inside the late window gets an
 * unticked checkbox. "Notify the student" is off by default and never
 * offered for a duplicate record or when there is no email on file.
 */
export const CloseOutDialog: React.FC<CloseOutDialogProps> = ({ student, onClose, onClosedOut }) => {
  const queryClient = useQueryClient();
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const [balanceAction, setBalanceAction] = useState<'keep_owed' | 'write_off'>('keep_owed');
  const [writeOffReasonCode, setWriteOffReasonCode] = useState('');
  const [writeOffNote, setWriteOffNote] = useState('');
  const [lateFeeLessonIds, setLateFeeLessonIds] = useState<string[]>([]);
  const [notifyStudent, setNotifyStudent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReasonCode('');
    setNote('');
    setBalanceAction('keep_owed');
    setWriteOffReasonCode('');
    setWriteOffNote('');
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

  const owed = preview?.totalOwed ?? 0;
  const willArchive = owed === 0 || balanceAction === 'write_off';
  const lateLessons = useMemo(() => preview?.futureLessons.filter((l) => l.withinLateWindow) ?? [], [preview]);

  const reasonValid = reasonCode !== '' && (!noteRequired(reasonCode) || note.trim().length > 0);
  const writeOffValid =
    balanceAction === 'keep_owed' ||
    owed === 0 ||
    (writeOffReasonCode !== '' && (!noteRequired(writeOffReasonCode) || writeOffNote.trim().length > 0));

  const closeOutMutation = useMutation({
    mutationFn: () =>
      studentsApi.closeOut(student!.id, {
        reasonCode,
        note: note.trim() || null,
        balanceAction: owed > 0 ? balanceAction : 'keep_owed',
        writeOffReasonCode: owed > 0 && balanceAction === 'write_off' ? writeOffReasonCode : null,
        writeOffNote: owed > 0 && balanceAction === 'write_off' ? writeOffNote.trim() || null : null,
        expectedOutstanding: owed,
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
      if (response.data) onClosedOut?.(response.data);
      onClose();
    },
    onError: (err: unknown) => {
      const code = apiErrorCode(err);
      setError(apiErrorMessage(err, 'Could not close out this student. Please try again.'));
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
    <ModalShell maxWidth="max-w-lg">
      <div className="flex items-center justify-between border-b border-edge-glass/40 px-6 py-4">
        <h2 className="text-lg font-semibold text-tx-primary">Close out {student.fullName}</h2>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg p-1.5 text-tx-muted hover:bg-surface2 hover:text-tx-secondary transition-all"
          aria-label="Close the close-out dialog"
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
              <label htmlFor="close-out-reason" className="block text-sm font-medium text-tx-primary">
                Why is this student leaving? (required)
              </label>
              <select
                id="close-out-reason"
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
              <label htmlFor="close-out-note" className="block text-xs font-medium text-tx-secondary">
                {noteRequired(reasonCode) ? 'Note (required for Other)' : 'Note (optional)'}
              </label>
              <textarea
                id="close-out-note"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                className={fieldClass}
              />
            </div>

            {/* 2. Summary of what will happen */}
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
                <li>
                  {owed === 0
                    ? 'Nothing is owed'
                    : balanceAction === 'write_off'
                      ? `Write off ${formatMoney(owed)}`
                      : `Keep ${formatMoney(owed)} owed`}
                </li>
                <li>{willArchive ? 'Archive the student' : 'Not archive the student yet'}</li>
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

            {/* 3. Balance */}
            {owed > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-tx-primary">
                  Unpaid balance: {formatMoney(owed)}
                </legend>
                <label className="flex items-center gap-2 text-sm text-tx-secondary">
                  <input
                    type="radio"
                    name="balance-action"
                    checked={balanceAction === 'keep_owed'}
                    onChange={() => setBalanceAction('keep_owed')}
                  />
                  Keep owed
                </label>
                <label className="flex items-center gap-2 text-sm text-tx-secondary">
                  <input
                    type="radio"
                    name="balance-action"
                    checked={balanceAction === 'write_off'}
                    onChange={() => setBalanceAction('write_off')}
                  />
                  Write off the full {formatMoney(owed)}
                </label>
                {balanceAction === 'keep_owed' && (
                  <p className="rounded-lg bg-status-warning-bg p-2 text-sm text-status-warning-text">
                    Because {formatMoney(owed)} is still owed, this student stays in your lists until it's paid or
                    written off.
                  </p>
                )}
                {balanceAction === 'write_off' && (
                  <div className="space-y-2 pl-6">
                    <label htmlFor="write-off-reason" className="block text-xs font-medium text-tx-secondary">
                      Write-off reason (required)
                    </label>
                    <select
                      id="write-off-reason"
                      value={writeOffReasonCode}
                      onChange={(e) => setWriteOffReasonCode(e.target.value)}
                      className={fieldClass}
                    >
                      <option value="">Choose a reason...</option>
                      {WRITE_OFF_REASONS.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                    <label htmlFor="write-off-note" className="block text-xs font-medium text-tx-secondary">
                      {noteRequired(writeOffReasonCode) ? 'Note (required for Other)' : 'Note (optional)'}
                    </label>
                    <textarea
                      id="write-off-note"
                      rows={2}
                      value={writeOffNote}
                      onChange={(e) => setWriteOffNote(e.target.value)}
                      className={fieldClass}
                    />
                    <p className="text-xs text-tx-muted">
                      If part of it was collected, record that payment first - the write-off is always the full
                      remainder. A write-off can be reversed later.
                    </p>
                  </div>
                )}
              </fieldset>
            )}

            {canOfferNotify && (
              <label className="flex items-center gap-2 text-sm text-tx-secondary">
                <input type="checkbox" checked={notifyStudent} onChange={(e) => setNotifyStudent(e.target.checked)} />
                Notify the student (one email listing the cancelled lessons)
              </label>
            )}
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
              loading={closeOutMutation.isPending}
              disabled={!reasonValid || !writeOffValid || closeOutMutation.isPending || previewQuery.isFetching}
              onClick={() => {
                setError(null);
                closeOutMutation.mutate();
              }}
            >
              Close out student
            </Button>
          )}
        </div>
      </div>
    </ModalShell>
  );
};
