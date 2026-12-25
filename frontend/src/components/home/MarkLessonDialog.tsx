import React, { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { useLessonFees } from '@/hooks/useLessonFees';
import { useLessonStatusActions, type MarkAction } from '@/hooks/useLessonStatusActions';
import type { Lesson } from '@/types';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { feeNote } from '@/utils/homeDay';
import { noOtherFee, staysPaid, staysUnpaid, waiveLabel } from '@/utils/lessonFees';
import { format12Hour, formatShortDate, toDateOnlyString } from '@/utils/timeFormat';
import { FocusTrap } from './FocusTrap';

/** What the dialog needs to know; a review-queue lesson and a full one both fit. */
export interface MarkableLesson {
  id: string;
  studentId: string;
  student: string;
  instructor: string;
  date: Date | string;
  startTime: string;
  endTime: string;
  /** What a correction starts from. */
  status?: Lesson['status'];
}

export interface MarkRequest {
  lesson: MarkableLesson;
  /** Absent: ask which one first. */
  action?: MarkAction;
  /** Re-marks a lesson that is already completed, a no-show or cancelled. */
  correction?: boolean;
}

interface MarkLessonDialogProps extends MarkRequest {
  clock: SchoolClock;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onMarked: (lesson: MarkableLesson, action: MarkAction) => void;
}

const COPY: Record<MarkAction, { choice: string; title: string; body: string; confirm: string }> = {
  complete: { choice: 'Completed', title: 'Mark as completed?', body: 'The lesson took place.', confirm: 'Mark completed' },
  noShow: { choice: 'No-show', title: 'Mark as a no-show?', body: 'The student did not arrive.', confirm: 'Mark no-show' },
  cancel: { choice: 'Cancel lesson', title: 'Cancel this lesson?', body: 'It comes off the schedule.', confirm: 'Cancel lesson' },
};

const RESULT: Record<MarkAction, Lesson['status']> = { complete: 'completed', noShow: 'no_show', cancel: 'cancelled' };

/**
 * Home's one place to say what happened to a lesson (docs/ARCHITECTURE.md §104):
 * a sheet on a phone, a small dialog on a laptop. It stays open until the
 * server has answered, so an error is shown where the choice was made.
 * A correction also says what happens to a fee the lesson already has (§107).
 */
export const MarkLessonDialog: React.FC<MarkLessonDialogProps> = ({
  lesson,
  action: given,
  correction = false,
  clock,
  fallbackRef,
  onClose,
  onMarked,
}) => {
  const { settings } = useTenant();
  const { markLesson, refreshLessons } = useLessonStatusActions();
  const [action, setAction] = useState(given);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waive, setWaive] = useState(true);
  const { user } = useAuth();
  const canWaive = user?.role === 'owner' || user?.role === 'admin';
  // A second click can come before React has drawn the disabled button.
  const busy = useRef(false);

  const wasNoShow = correction && lesson.status === 'no_show';
  // Correcting a no-show never adds a late-cancellation fee.
  const adds = action && !(wasNoShow && action === 'cancel') ? feeNote(action, lesson, clock, settings) : null;
  const asksFees = wasNoShow || (correction && adds !== null);
  const { fees, failed, retry } = useLessonFees(lesson, asksFees);
  const waivable = wasNoShow && canWaive && !!fees?.unpaid.length;

  const save = async (chosen: MarkAction) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await markLesson(chosen, lesson.id, correction, waivable ? waive : undefined);
      onMarked(lesson, chosen);
    } catch (err) {
      setError(apiErrorMessage(err, "That didn't save. Check your connection and try again."));
      // Someone else may have marked it in the meantime.
      refreshLessons();
      busy.current = false;
      setSaving(false);
    }
  };

  const close = () => {
    if (!busy.current) onClose();
  };
  const title = action ? COPY[action].title : correction ? 'Correct this lesson' : 'What happened?';
  const choices = (Object.keys(COPY) as MarkAction[]).filter((a) => !(correction && RESULT[a] === (lesson.status ?? 'completed')));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-black/40" onClick={close} data-testid="mark-backdrop" />
      <FocusTrap
        label={title}
        onEscape={close}
        fallbackRef={fallbackRef}
        className="frame-sheet relative w-full max-w-md rounded-t-[26px] bg-surface p-5 shadow-[0_-12px_32px_rgba(11,18,32,0.14)] sm:rounded-[26px]"
      >
        <div className="flex items-start justify-between gap-3">
          <h2 className="pt-2 text-lg font-semibold text-tx-primary">{title}</h2>
          <Button variant="ghost" aria-label="Close" onClick={close} disabled={saving} className="!px-3">
            <X className="h-5 w-5" aria-hidden="true" />
          </Button>
        </div>
        <p className="mt-2 break-words font-semibold text-tx-primary">{lesson.student}</p>
        <p className="text-sm text-tx-secondary">
          {formatShortDate(toDateOnlyString(lesson.date))}, {format12Hour(lesson.startTime)} to {format12Hour(lesson.endTime)}
        </p>
        <p className="text-sm text-tx-secondary">{lesson.instructor}</p>

        {action ? (
          <>
            <p className="mt-4 text-sm text-tx-secondary">{COPY[action].body}</p>
            {adds && (!asksFees || fees) && (
              <p className="mt-2 text-sm font-medium text-status-warning-text">
                {fees && fees.unpaid.length + fees.paid.length > 0 ? noOtherFee(fees) : adds}
              </p>
            )}
            {wasNoShow && fees && (
              <>
                {waivable ? (
                  <label className="mt-3 flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl border border-edge-strong px-3 py-2 text-sm font-medium text-tx-primary focus-within:ring-2 focus-within:ring-primary focus-within:ring-offset-2 focus-within:ring-offset-surface">
                    <input
                      type="checkbox"
                      checked={waive}
                      disabled={saving}
                      onChange={(e) => setWaive(e.target.checked)}
                      className="h-5 w-5 flex-shrink-0 accent-primary focus:outline-none"
                    />
                    {waiveLabel(fees.unpaid)}
                  </label>
                ) : (
                  fees.unpaid.length > 0 && <p className="mt-2 text-sm font-medium text-status-warning-text">{staysUnpaid(fees.unpaid)}</p>
                )}
                {fees.paid.length > 0 && <p className="mt-2 text-sm text-tx-secondary">{staysPaid(fees.paid)}</p>}
              </>
            )}
            {asksFees && !fees && !failed && (
              <p role="status" className="mt-2 text-sm text-tx-secondary">
                Checking for a fee...
              </p>
            )}
            {failed && (
              <div className="mt-3 flex items-center justify-between gap-3">
                <p role="alert" className="text-sm text-status-danger-text">
                  Couldn't check for a fee
                </p>
                <Button variant="secondary" onClick={retry}>
                  Try again
                </Button>
              </div>
            )}
            {error && (
              <p role="alert" className="mt-3 rounded-xl bg-status-danger-bg p-3 text-sm text-status-danger-text">
                {error}
              </p>
            )}
            <div className="mt-5 grid grid-cols-2 gap-3">
              <Button variant="secondary" disabled={saving} onClick={given ? close : () => { setAction(undefined); setError(null); }}>
                {given ? (action === 'cancel' ? 'Keep lesson' : 'Not now') : 'Back'}
              </Button>
              <Button loading={saving} disabled={asksFees && !fees} onClick={() => save(action)}>
                {COPY[action].confirm}
              </Button>
            </div>
          </>
        ) : (
          <div className="mt-5 grid gap-3">
            {choices.map((a) => (
              <Button key={a} variant={a === 'complete' ? 'soft' : 'secondary'} onClick={() => setAction(a)}>
                {COPY[a].choice}
              </Button>
            ))}
          </div>
        )}
      </FocusTrap>
    </div>
  );
};
