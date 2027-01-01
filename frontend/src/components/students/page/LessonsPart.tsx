import React from 'react';
import { Building2, Check, Plus, X } from 'lucide-react';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { formatDuration } from '@/components/lessons/lessonDuration';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import type { Lesson, OtherSchoolHours } from '@/types';
import { cancelReasonLabel } from '@/utils/cancelReasons';
import { hoursWords } from '@/utils/drivingHours';
import { entriesOf, proofOf, whereWords } from '@/utils/hoursElsewhere';
import { EXTRA_LESSON, notCounted, olderKind } from '@/utils/lessonKind';
import { canReschedule } from '@/utils/lessonsCalendar';
import { lessonToBook, whenWords } from '@/utils/studentCards';
import { pickupWords } from '@/utils/studentPickupAddress';
import { Heading, PartView, Quiet } from './PartView';
import { lastDone, type StudentParts } from './useStudentParts';

interface LessonsPartProps {
  student: OverviewStudent;
  parts: StudentParts;
  clock: SchoolClock & { today: string };
  canWrite: boolean;
  /** "3 lessons done": how many there were, as only the last one is here. null: none are counted. */
  counted: string | null;
  /** Every lesson there was, newest first. */
  all: boolean;
  /** The lesson whose "Reschedule" is already somewhere else beside the list (§115). */
  movedElsewhere?: string;
  onReschedule: (lesson: Lesson) => void;
  onMark: (lesson: Lesson) => void;
  onBook: () => void;
  /** Absent: hours from another school can't be added, or not by them. */
  onAddHours?: () => void;
  onRemoveHours?: (entry: OtherSchoolHours) => void;
}

const CIRCLE = 'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold';
const PILL = '!px-4 !text-[15px] !font-semibold';
const join = (...words: (string | null | undefined | false)[]) => words.filter(Boolean).join(', ');

const Row: React.FC<{ mark: React.ReactNode; title: string; children: React.ReactNode; button?: React.ReactNode }> = ({ mark, title, children, button }) => (
  <li className="flex flex-wrap items-center gap-x-3.5 gap-y-2 py-3">
    <div className="flex min-w-0 flex-1 basis-52 items-center gap-3.5">
      {mark}
      <div className="min-w-0 break-words text-sm leading-[19px] text-tx-secondary [overflow-wrap:anywhere]">
        <Heading level={3} className="text-[15px] font-semibold leading-5 text-tx-primary">{title}</Heading>
        {children}
      </div>
    </div>
    {button}
  </li>
);

/** What was, what is booked, and which planned lesson isn't. */
export const LessonsPart: React.FC<LessonsPartProps> = ({ student, parts, clock, canWrite, counted, all, movedElsewhere, onReschedule, onMark, onBook, onAddHours, onRemoveHours }) => {
  const { today } = clock;
  const isOver = (lesson: Lesson) => lesson.status === 'scheduled' && !canReschedule(lesson, clock);

  const row = (lesson: Lesson, number: number | null) => {
    const { status } = lesson;
    const over = isOver(lesson);
    const what = join(parts.instructorName(lesson), formatDuration(lesson.duration), olderKind(lesson.lessonType)?.toLowerCase(), lesson.isExtra && EXTRA_LESSON.toLowerCase(), status === 'scheduled' && pickupWords(lesson, student));
    const became =
      status === 'cancelled' ? join('Cancelled', cancelReasonLabel(lesson.cancelReason))
      : status === 'no_show' ? 'No-show'
      : over ? 'Not marked yet'
      : null;
    const when = whenWords(lesson, today);
    return (
      <Row
        key={lesson.id}
        mark={
          status === 'completed' ? <span role="img" aria-label="Completed" className={`${CIRCLE} bg-status-success-bg text-status-success-text`}><Check className="h-4 w-4" aria-hidden="true" /></span>
          : status === 'scheduled' ? <span className={`${CIRCLE} ${over ? 'border border-status-warning-border bg-status-warning-bg text-status-warning-text' : 'bg-primary text-surface'}`}>{number ?? <span className="h-1.5 w-1.5 rounded-full bg-current" />}</span>
          : <span className={`${CIRCLE} bg-surface2 text-tx-secondary`}><X className="h-4 w-4" aria-hidden="true" /></span>
        }
        title={when}
        button={
          canWrite && status === 'scheduled' && (over
            ? <Button variant="secondary" className={`${PILL} !text-tx-primary`} aria-label={`Mark lesson, ${when}`} onClick={() => onMark(lesson)}>Mark</Button>
            : lesson.id !== movedElsewhere && <Button variant="secondary" className={`${PILL} !text-tx-primary`} aria-label={`Reschedule, ${when}`} onClick={() => onReschedule(lesson)}>Reschedule</Button>)
        }
      >
        <p>{what}</p>
        {notCounted(lesson) && <p>{notCounted(lesson)}</p>}
        {became && <p className={over ? 'font-semibold text-status-warning-text' : 'text-tx-primary'}>{became}</p>}
        {lesson.instructorNote && <p className="whitespace-pre-line text-tx-primary">{lesson.instructorNote}</p>}
        {lesson.notes && (all || status === 'scheduled') && <p className="whitespace-pre-line">For the instructor: {lesson.notes}</p>}
      </Row>
    );
  };

  // Hours they came with (§123). Not our lessons, and before them.
  const entries = entriesOf(student, parts.enrollments.data);
  const entryRow = (entry: OtherSchoolHours) => {
    const hours = hoursWords(entry.hours);
    return (
      <Row
        key={entry.id}
        mark={<span className={`${CIRCLE} bg-accent-soft text-primary`}><Building2 className="h-4 w-4" aria-hidden="true" /></span>}
        title={`${hours} at another school`}
        button={onRemoveHours && <Button variant="ghost" className="-mr-2 !px-2" aria-label={`Remove ${hours}, ${whereWords(entry, today)}`} onClick={() => onRemoveHours(entry)}>Remove</Button>}
      >
        <p>{whereWords(entry, today)}</p>
        <p>{proofOf(entry).onFile}</p>
      </Row>
    );
  };
  const addRow = onAddHours && (
    <li className="py-1">
      <Button variant="ghost" className="-ml-2 !gap-3 !px-2 !text-left !text-[15px] !text-primary" onClick={onAddHours}>
        <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
        Add hours from another school
      </Button>
    </li>
  );

  return (
    <>
      {counted && <p data-testid="lessons" className="break-words pb-1 text-sm leading-5 text-tx-secondary">{counted}</p>}
      {/* The ring counts them: never silently absent here. */}
      {Boolean(student.progress?.hoursElsewhere) && !parts.enrollments.data && <PartView part={parts.enrollments} what="The hours from another school">{() => null}</PartView>}
      <PartView part={parts.lessons} what="The lessons" lines={4}>
        {(lessons) => {
          const booked = lessons.filter((l) => l.status === 'scheduled');
          // Only a drive is one of the planned lessons (§121).
          const drives = booked.filter((l) => !notCounted(l));
          const done = student.progress?.lessonsCompleted ?? 0;
          const numberOf = (lesson: Lesson) => (student.progress && lesson.enrollmentId === student.activeEnrollment?.id && !notCounted(lesson) ? done + drives.indexOf(lesson) + 1 : null);
          const last = lastDone(lessons);
          const missing = lessonToBook(student);
          const nothing = all ? lessons.length === 0 : !last && booked.length === 0 && missing === null;
          const quiet = nothing && entries.length === 0 && <Quiet>{lessons.length === 0 ? 'No lessons yet' : 'Nothing done or booked'}</Quiet>;
          if (quiet && !addRow) return quiet;
          if (all) return <ul className="divide-y divide-edge">{quiet && <li>{quiet}</li>}{entries.map(entryRow)}{[...lessons].reverse().map((l) => row(l, numberOf(l)))}{addRow}</ul>;
          return (
            <ul className="divide-y divide-edge">
              {quiet && <li>{quiet}</li>}
              {entries.map(entryRow)}
              {last && row(last, null)}
              {booked.map((l) => row(l, numberOf(l)))}
              {missing !== null && (
                <Row
                  mark={<span className={`${CIRCLE} border border-dashed border-edge-strong text-tx-secondary`}>{missing.number}</span>}
                  title={`Lesson ${missing.number}`}
                  button={canWrite && <Button variant="soft" className={PILL} aria-label={`Book lesson ${missing.number}`} onClick={onBook}>Book</Button>}
                >
                  {hoursWords(missing.hours).replace(' ', ' more ')} to book
                </Row>
              )}
              {addRow}
            </ul>
          );
        }}
      </PartView>
    </>
  );
};
