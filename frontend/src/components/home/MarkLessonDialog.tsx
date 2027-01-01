import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/common/Button';
import { GlassWindow, WindowCard, WindowProblem } from '@/components/common/GlassWindow';
import { windowChoice } from '@/components/common/windowLook';
import { useAuth } from '@/contexts/AuthContext';
import { useBadgeMoment } from '@/contexts/badgeMoment';
import { useTenant } from '@/contexts/TenantContext';
import { useLessonFees } from '@/hooks/useLessonFees';
import { useLessonStatusActions, type MarkAction } from '@/hooks/useLessonStatusActions';
import type { Lesson } from '@/types';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { feeNote } from '@/utils/homeDay';
import { noOtherFee, staysPaid, staysUnpaid, waiveLabel } from '@/utils/lessonFees';
import { format12Hour, formatShortDate, toDateOnlyString } from '@/utils/timeFormat';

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
  /** Its place in the history is the page's own (useBackCloses). */
  hasPlace: boolean;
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

/** Somebody was faster, here or in another window. The server names what it is now. */
function alreadyMarked(error: unknown): string | null {
  if ((error as { response?: { status?: number } })?.response?.status !== 409) return null;
  const how = apiErrorMessage(error, '').match(/already (completed|no show|cancelled)/)?.[1];
  if (!how) return null;
  const did = { completed: 'marked this lesson as completed', 'no show': 'marked this lesson as a no-show', cancelled: 'cancelled this lesson' }[how];
  return `Somebody already ${did}. Nothing was changed.`;
}

const RESULT: Record<MarkAction, Lesson['status']> = { complete: 'completed', noShow: 'no_show', cancel: 'cancelled' };

/**
 * Home's one place to say what happened to a lesson (docs/ARCHITECTURE.md §104):
 * the window of §133. It stays open until the server has answered, so an error is
 * shown where the choice was made.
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
  const { celebrate } = useBadgeMoment();
  const [action, setAction] = useState(given);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Nothing is left to save here. */
  const [tooLate, setTooLate] = useState(false);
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
    setTooLate(false);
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
      const answer = await markLesson(chosen, lesson.id, correction, waivable ? waive : undefined);
      onMarked(lesson, chosen);
      celebrate(answer);
    } catch (err) {
      const late = correction ? null : alreadyMarked(err);
      setTooLate(late !== null);
      setError(late ?? apiErrorMessage(err, "That didn't save. Check your connection and try again."));
      // Someone else may have marked it in the meantime.
      refreshLessons();
      busy.current = false;
      setSaving(false);
    }
  };

  const title = action ? COPY[action].title : correction ? 'Correct this lesson' : 'What happened?';
  const choices = (Object.keys(COPY) as MarkAction[]).filter((a) => !(correction && RESULT[a] === (lesson.status ?? 'completed')));

  const when = (
    <>
      <p>
        {formatShortDate(toDateOnlyString(lesson.date))}, {format12Hour(lesson.startTime)} to {format12Hour(lesson.endTime)}
      </p>
      <p>{lesson.instructor}</p>
    </>
  );
  const confirmation = action && (
    <>
      <WindowCard>
        {series && <h4 ref={questionRef} tabIndex={-1} className="mb-1 text-lg font-semibold text-tx-primary focus:outline-none">{title}</h4>}
        <p>{COPY[action].body}</p>
        {adds && (!asksFees || fees) && (
          <p className="mt-2 font-medium text-status-warning-text">
            {fees && fees.unpaid.length + fees.paid.length > 0 ? noOtherFee(fees) : adds}
          </p>
        )}
        {wasNoShow && fees && (
          <>
            {waivable ? (
              <label className={`mt-3 font-medium ${windowChoice(waive)}`}>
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
              fees.unpaid.length > 0 && <p className="mt-2 font-medium text-status-warning-text">{staysUnpaid(fees.unpaid)}</p>
            )}
            {fees.paid.length > 0 && <p className="mt-2">{staysPaid(fees.paid)}</p>}
          </>
        )}
        {asksFees && !fees && !failed && (
          <p role="status" className="mt-2">
            Checking for a fee...
          </p>
        )}
        {failed && (
          <div className="mt-3 flex items-center justify-between gap-3">
            <p role="alert" className="text-status-danger-text">
              Couldn't check for a fee
            </p>
            <Button variant="secondary" onClick={retry}>
              Try again
            </Button>
          </div>
        )}
      </WindowCard>
      {error && <WindowProblem>{error}</WindowProblem>}
    </>
  );
  const confirmButtons = action && (tooLate && !series ? (
    <Button onClick={onClose}>Close</Button>
  ) : (
    <>
      <Button variant="secondary" disabled={saving} onClick={given ? onClose : () => { setAction(undefined); setError(null); }}>
        {given ? (action === 'cancel' ? 'Keep lesson' : 'Not now') : 'Back'}
      </Button>
      <Button loading={saving} disabled={asksFees && !fees} onClick={() => save(action)}>
        {COPY[action].confirm}
      </Button>
    </>
  ));
  const choiceButtons = (words: (a: MarkAction) => string) =>
    choices.map((a) => (
      <Button key={a} variant={a === 'complete' ? 'primary' : 'secondary'} onClick={() => setAction(a)}>
        {words(a)}
      </Button>
    ));

  if (series) {
    return (
      <GlassWindow
        title="Mark lessons"
        line={!ended && `${series.at} of ${series.of}`}
        hasPlace={series.hasPlace}
        justShows={Boolean(ended)}
        saving={saving}
        onClose={onClose}
        fallbackRef={fallbackRef}
        onClickCapture={ignoreDoubleTap}
        footer={
          ended ? (
            <Button onClick={onClose}>Close</Button>
          ) : (
            confirmButtons || (
              <div className="grid w-full gap-2.5 sm:grid-cols-2 [&>button]:min-h-[52px] [&>button]:text-base [&>button]:font-semibold">
                {choiceButtons((a) => (a === 'cancel' ? 'Cancelled' : COPY[a].choice))}
                <Button variant="secondary" onClick={series.onSkip}>
                  Skip for now
                </Button>
              </div>
            )
          )
        }
      >
        <p role="status" className="sr-only">{series.said}</p>
        <WindowCard className="select-none">
          <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-surface3">
            <div className="h-full rounded-full bg-primary" style={{ width: `${((ended ? series.of : series.at - 1) / series.of) * 100}%` }} />
          </div>
          {series.note && <p className="mt-3 rounded-xl bg-status-info-bg px-3 py-2 text-sm text-status-info-text">{series.note}</p>}
          <h3 ref={nameRef} tabIndex={-1} className="mt-4 break-words text-[1.75rem] font-semibold leading-tight tracking-[-0.03em] text-tx-primary focus:outline-none">
            {ended ?? lesson.student}
          </h3>
          {!ended && <div className="mt-1 text-base">{when}</div>}
        </WindowCard>
        {!ended && confirmation}
      </GlassWindow>
    );
  }

  return (
    <GlassWindow
      title={title}
      saving={saving}
      dirty={waivable && !waive}
      onClose={onClose}
      fallbackRef={fallbackRef}
      footer={
        confirmButtons || (
          <div className="grid w-full gap-2.5 [&>button]:min-h-[48px] [&>button]:text-base [&>button]:font-semibold">{choiceButtons((a) => COPY[a].choice)}</div>
        )
      }
    >
      <WindowCard>
        <p className="font-semibold text-tx-primary">{lesson.student}</p>
        {when}
      </WindowCard>
      {confirmation}
    </GlassWindow>
  );
};
