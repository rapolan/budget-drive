import React from 'react';
import { X } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { Skeleton } from '@/components/common/Skeleton';
import type { Lesson, Student, Vehicle } from '@/types';
import { cancelReasonLabel } from '@/utils/cancelReasons';
import { LessonAudit } from './LessonAudit';
import { notCounted, olderKind } from '@/utils/lessonKind';
import { formatMoney } from '@/utils/moneyFormat';
import { format12Hour, formatShortDate } from '@/utils/timeFormat';

interface MarkHandlers {
  onComplete: (id: string) => void;
  onNoShow: (id: string) => void;
  onCancel: (id: string) => void;
}

/** First thing in an ended lesson's details, beside the calendar and in the sheet. */
export const WhatHappened: React.FC<MarkHandlers & { lessonId: string }> = ({ lessonId, onComplete, onNoShow, onCancel }) => (
  <div className="rounded-[18px] bg-status-warning-bg p-3.5">
    <p className="text-sm font-semibold text-status-warning-text">This lesson ended. What happened?</p>
    <div className="mt-2.5 grid grid-cols-2 gap-2">
      <Button className="col-span-2" onClick={() => onComplete(lessonId)}>Completed</Button>
      <Button variant="secondary" className="!text-tx-primary" onClick={() => onNoShow(lessonId)}>No-show</Button>
      <Button variant="secondary" className="!text-tx-primary" onClick={() => onCancel(lessonId)}>Cancel</Button>
    </div>
  </div>
);

interface LessonBesidePanelProps extends MarkHandlers {
  lesson: Lesson;
  student: Student | null | undefined;
  instructorName: string | undefined;
  vehicle: Vehicle | undefined;
  progress: { lessonsCompleted?: number; lessonsRequired?: number } | null | undefined;
  paymentSummary: { totalPaid: number; outstandingBalance: number | null; paymentStatus: string } | null | undefined;
  lastNote: { date: string; notes?: string | null; instructorNote: string | null } | null | undefined;
  mapsHref: string | null;
  ended: boolean;
  canReschedule: boolean;
  onClose: () => void;
  onReschedule: (lesson: Lesson) => void;
  onBookAgain: (lesson: Lesson) => void;
  onCorrect?: (lesson: Lesson) => void;
  onOpenStudent?: () => void;
  editing: boolean;
  onEdit: () => void;
  /** The edit form. */
  children: React.ReactNode;
}

const STATUS: Record<Lesson['status'], string> = { scheduled: 'Scheduled', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };

/** "$150", and "$150.50" when there are cents. */
const dollars = (amount: number) => formatMoney(amount).replace(/\.00$/, '');

const Ring: React.FC<{ done: number; of: number }> = ({ done, of }) => (
  <svg viewBox="0 0 46 46" role="img" aria-label={`${done} of ${of} lessons done`} className="h-[46px] w-[46px] shrink-0">
    <circle cx="23" cy="23" r="20" fill="none" strokeWidth="4" className="stroke-surface3" />
    <circle
      cx="23" cy="23" r="20" fill="none" strokeWidth="4" strokeLinecap="round" pathLength={100}
      strokeDasharray={`${Math.min(100, (done / of) * 100)} 100`} transform="rotate(-90 23 23)"
      className={done > 0 ? 'stroke-primary' : 'stroke-transparent'}
    />
    <text x="23" y="27.5" textAnchor="middle" className="fill-tx-primary text-[13px] font-semibold">{done}/{of}</text>
  </svg>
);

const Row: React.FC<{ name: string; children: React.ReactNode }> = ({ name, children }) => (
  <div className="flex gap-3 text-sm">
    <dt className="w-[74px] shrink-0 text-tx-secondary">{name}</dt>
    <dd className="min-w-0 break-words text-tx-primary">{children}</dd>
  </div>
);

const LINK = '-my-[5px] inline-block rounded py-[5px] hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

/**
 * LessonDetailsPanel as Lessons shows it next to its day calendar
 * (docs/ARCHITECTURE.md §105). LessonDetailsPanel reads the data and owns the
 * form; this only lays it out.
 */
export const LessonBesidePanel: React.FC<LessonBesidePanelProps> = ({
  lesson, student, instructorName, vehicle, progress, paymentSummary, lastNote, mapsHref, ended, canReschedule,
  onClose, onReschedule, onComplete, onNoShow, onCancel, onBookAgain, onCorrect, onOpenStudent, editing, onEdit, children,
}) => {
  const type = olderKind(lesson.lessonType)?.toLowerCase() ?? 'behind the wheel';
  const required = progress?.lessonsRequired;
  // A number past the plan ("4 of 3") would read as a mistake (see LessonDetailsPanel),
  // and a lesson that isn't a drive is none of the planned ones (§121).
  const place =
    lesson.lessonNumber != null
      ? required != null && lesson.lessonNumber <= required && !notCounted(lesson) ? `${lesson.lessonNumber} of ${required}` : `Lesson ${lesson.lessonNumber}`
      : null;
  const owed = Number(paymentSummary?.outstandingBalance ?? 0);
  const money = !paymentSummary || paymentSummary.paymentStatus === 'unknown'
    ? null
    : owed > 0 ? `${dollars(owed)} left to pay` : `${dollars(Number(paymentSummary.totalPaid))} paid`;
  const reason = lesson.status === 'cancelled' ? cancelReasonLabel(lesson.cancelReason) : null;
  const upcoming = lesson.status === 'scheduled' && !ended;
  const second = '!text-tx-primary';

  return (
    <div className="page-card p-5 shadow-[0_12px_32px_rgba(11,18,32,0.12)]">
      <div className="flex items-start gap-3">
        {progress && required ? <Ring done={progress.lessonsCompleted ?? 0} of={required} /> : null}
        <div className="min-w-0 flex-1">
          {student ? (
            <h2 className="break-words text-[22px] font-semibold leading-tight tracking-[-0.02em] text-tx-primary">{student.fullName}</h2>
          ) : (
            <Skeleton width={140} height={26} />
          )}
          <p className="text-sm text-tx-secondary">
            {format12Hour(lesson.startTime)} to {format12Hour(lesson.endTime)}
          </p>
        </div>
        <Button variant="ghost" aria-label="Close panel" onClick={onClose} className="-mr-2 -mt-1 !px-3 !text-tx-primary">
          <X className="h-5 w-5" aria-hidden="true" />
        </Button>
      </div>

      <div className="mt-4 space-y-4">
        {editing ? children : (
          <>
            {ended && <WhatHappened lessonId={lesson.id} {...{ onComplete, onNoShow, onCancel }} />}
            <dl className="space-y-2.5">
              {lesson.status !== 'scheduled' && <Row name="Status">{STATUS[lesson.status]}{reason && `: ${reason}`}</Row>}
              <Row name="Instructor">{instructorName ?? <Skeleton width={100} height={16} />}</Row>
              <Row name="Pickup">
                {mapsHref ? (
                  <a href={mapsHref} target="_blank" rel="noopener noreferrer" className={LINK}>{lesson.pickupAddress}</a>
                ) : 'Not set'}
              </Row>
              <Row name="Phone">
                {student?.phone ? <a href={`tel:${student.phone}`} className={LINK}>{student.phone}</a> : 'Not on file'}
              </Row>
              {vehicle && <Row name="Vehicle">{vehicle.make} {vehicle.model} ({vehicle.licensePlate})</Row>}
              <Row name="Lesson">
                {place ? `${place}, ${type}` : <span className="inline-block first-letter:uppercase">{type}</span>}
                {notCounted(lesson) && <span className="block text-tx-secondary">{notCounted(lesson)}</span>}
              </Row>
              {money && <Row name="Money">{money}</Row>}
            </dl>

            <div className="space-y-2 border-t border-edge pt-4 text-sm text-tx-secondary empty:hidden">
              {lesson.notes && <Note title="For the instructor">{lesson.notes}</Note>}
              {lesson.instructorNote && <Note title="After the lesson">{lesson.instructorNote}</Note>}
              {lastNote?.instructorNote && <Note title="Last note" date={lastNote.date}>{lastNote.instructorNote}</Note>}
              {lastNote?.notes && (
                <Note title={lastNote.instructorNote ? 'Last booking note' : 'Last note'} date={lastNote.date}>{lastNote.notes}</Note>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {upcoming && (
                <>
                  <Button variant="secondary" className={second} onClick={() => onComplete(lesson.id)}>Complete</Button>
                  <Button variant="secondary" className={second} onClick={() => onNoShow(lesson.id)}>No-show</Button>
                  <Button variant="secondary" className={canReschedule ? second : `${second} col-span-2`} onClick={() => onCancel(lesson.id)}>Cancel lesson</Button>
                  {canReschedule && <Button variant="secondary" className={second} onClick={() => onReschedule(lesson)}>Reschedule</Button>}
                </>
              )}
              {lesson.status !== 'scheduled' && onCorrect && (
                <Button variant="secondary" className={`${second} col-span-2`} onClick={() => onCorrect(lesson)}>Correct</Button>
              )}
              {lesson.status === 'cancelled' && (
                <Button variant="secondary" className={`${second} col-span-2`} onClick={() => onBookAgain(lesson)}>Book Again</Button>
              )}
              <Button variant="secondary" className={second} onClick={onOpenStudent}>Open student</Button>
              <Button variant="secondary" className={second} onClick={onEdit}>Edit</Button>
            </div>
            <LessonAudit lesson={lesson} />
          </>
        )}
      </div>
    </div>
  );
};

const Note: React.FC<{ title: string; date?: string; children: string }> = ({ title, date, children }) => (
  <p className="whitespace-pre-wrap break-words">
    <span className="font-semibold text-tx-primary" title={date && formatShortDate(date)}>{title}:</span> {children}
  </p>
);
