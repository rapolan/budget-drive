import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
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

/** Marking lessons one after another (MarkLessons): the same steps, in a panel that stays. */
export interface MarkSeries {
  /** "2 of 6" */
  at: number;
  of: number;
  /** In place of a lesson, once the last one is dealt with. */
  ended?: string;
  /** Shown above the lesson. */
  note?: string;
  /** For screen readers: what was saved and who is next. */
  said: string;
  onSkip: () => void;
  /** Whether a save is running, for whoever else can close the panel. */
  busyRef: React.MutableRefObject<boolean>;
}

interface MarkLessonDialogProps extends MarkRequest {
  clock: SchoolClock;
  fallbackRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onMarked: (lesson: MarkableLesson, action: MarkAction) => void;
  series?: MarkSeries;
}

/** After something new is shown in a series, taps are ignored this long: the second half of a double tap was meant for what was there before. */
const REST_MS = 400;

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
 * With `series` it is one step of marking several, below 1024px.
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
  series,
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
  const ownBusy = useRef(false);
  const busy = series?.busyRef ?? ownBusy;

  // The next lesson of a series starts from the beginning.
  const ended = series?.ended;
  const step = ended ?? lesson.id;
  const [shownStep, setShownStep] = useState(step);
  if (shownStep !== step) {
    setShownStep(step);
    setAction(given);
    setSaving(false);
    setError(null);
    setWaive(true);
  }
  const inSeries = series !== undefined;
  const nameRef = useRef<HTMLHeadingElement>(null);
  const questionRef = useRef<HTMLHeadingElement>(null);
  const shownAt = useRef<number | null>(null);
  useLayoutEffect(() => {
    const first = shownAt.current === null;
    shownAt.current = performance.now();
    if (!inSeries) return;
    busy.current = false;
    // The button that was pressed is gone.
    if (!first) (questionRef.current ?? nameRef.current)?.focus({ preventScroll: true });
  }, [inSeries, busy, step, action]);
  useEffect(() => {
    if (inSeries && error) questionRef.current?.focus({ preventScroll: true });
  }, [inSeries, error]);
  const ignoreDoubleTap = (event: React.MouseEvent) => {
    if (!inSeries || performance.now() - (shownAt.current ?? 0) >= REST_MS) return;
    event.preventDefault();
    event.stopPropagation();
  };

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

  const when = (
    <>
      <p className={series ? 'mt-1.5 text-base text-tx-secondary' : 'text-sm text-tx-secondary'}>
        {formatShortDate(toDateOnlyString(lesson.date))}, {format12Hour(lesson.startTime)} to {format12Hour(lesson.endTime)}
      </p>
      <p className={series ? 'text-base text-tx-secondary' : 'text-sm text-tx-secondary'}>{lesson.instructor}</p>
    </>
  );
  const confirmation = action && (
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
  );

  if (series) {
    return (
      <div className="fixed inset-0 z-50 flex items-end justify-center" onClickCapture={ignoreDoubleTap}>
        <div className="absolute inset-0 bg-black/40" onClick={close} data-testid="mark-backdrop" />
        <FocusTrap
          label="Mark lessons"
          onEscape={close}
          fallbackRef={fallbackRef}
          className="frame-sheet mark-panel relative select-none max-h-[90vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-[26px] bg-surface px-[18px] pt-[18px] shadow-[0_-12px_32px_rgba(11,18,32,0.14)] supports-[height:100dvh]:max-h-[90dvh]"
        >
          <p role="status" className="sr-only">{series.said}</p>
          <div className="flex items-center justify-between gap-3">
            <p className="text-[0.9375rem] text-tx-secondary">{!ended && `${series.at} of ${series.of}`}</p>
            {!ended && (
              <Button variant="ghost" onClick={close} disabled={saving} className="-mr-3 !text-base !font-semibold !text-primary">
                Close
              </Button>
            )}
          </div>
          <div aria-hidden="true" className="mt-2 h-1 overflow-hidden rounded-full bg-surface3">
            <div className="h-full rounded-full bg-primary" style={{ width: `${((ended ? series.of : series.at - 1) / series.of) * 100}%` }} />
          </div>
          {series.note && <p className="mt-4 rounded-xl bg-status-info-bg px-3 py-2 text-sm text-status-info-text">{series.note}</p>}
          <h2 ref={nameRef} tabIndex={-1} className="mt-6 break-words text-[1.75rem] font-semibold leading-tight tracking-[-0.03em] text-tx-primary focus:outline-none">
            {ended ?? lesson.student}
          </h2>
          {ended ? (
            <Button onClick={close} className="mb-3 mt-6 min-h-[56px] w-full !text-base !font-semibold">
              Close
            </Button>
          ) : (
            <>
              {when}
              {action ? (
                <div className="mb-3 mt-5">
                  <h3 ref={questionRef} tabIndex={-1} className="text-lg font-semibold text-tx-primary focus:outline-none">{title}</h3>
                  {confirmation}
                </div>
              ) : (
                <div className="mt-6 grid gap-2.5">
                  {choices.map((a) => (
                    <Button
                      key={a}
                      variant={a === 'complete' ? 'primary' : 'secondary'}
                      onClick={() => setAction(a)}
                      className={`min-h-[56px] !text-base !font-semibold ${a === 'complete' ? '' : '!text-tx-primary'}`}
                    >
                      {a === 'cancel' ? 'Cancelled' : COPY[a].choice}
                    </Button>
                  ))}
                  <Button variant="ghost" onClick={series.onSkip} className="min-h-[56px] !text-base !font-semibold !text-tx-secondary">
                    Skip for now
                  </Button>
                </div>
              )}
            </>
          )}
        </FocusTrap>
      </div>
    );
  }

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
        {when}

        {confirmation || (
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
