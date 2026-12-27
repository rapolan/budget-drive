import React from 'react';
import { Check, X } from 'lucide-react';
import type { OverviewStudent } from '@/api/students';
import { Button } from '@/components/common/Button';
import { formatDuration } from '@/components/lessons/lessonDuration';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import type { Lesson } from '@/types';
import { cancelReasonLabel } from '@/utils/cancelReasons';
import { hoursWords } from '@/utils/drivingHours';
import { notCounted, olderKind } from '@/utils/lessonKind';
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
  /** Every lesson there was, newest first. */
  all: boolean;
  /** The lesson whose "Reschedule" is already somewhere else beside the list (§115). */
  movedElsewhere?: string;
  onReschedule: (lesson: Lesson) => void;
  onMark: (lesson: Lesson) => void;
  onBook: () => void;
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
export const LessonsPart: React.FC<LessonsPartProps> = ({ student, parts, clock, canWrite, all, movedElsewhere, onReschedule, onMark, onBook }) => {
  const { today } = clock;
  const isOver = (lesson: Lesson) => lesson.status === 'scheduled' && !canReschedule(lesson, clock);

  const row = (lesson: Lesson, number: number | null) => {
    const { status } = lesson;
    const over = isOver(lesson);
    const what = join(parts.instructorName(lesson), formatDuration(lesson.duration), olderKind(lesson.lessonType)?.toLowerCase(), status === 'scheduled' && pickupWords(lesson, student));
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

  return (
    <PartView part={parts.lessons} what="The lessons" lines={4}>
      {(lessons) => {
        const booked = lessons.filter((l) => l.status === 'scheduled');
        // Only a drive is one of the planned lessons (§121).
        const drives = booked.filter((l) => !notCounted(l));
        const done = student.progress?.lessonsCompleted ?? 0;
        const numberOf = (lesson: Lesson) => (student.progress && lesson.enrollmentId === student.activeEnrollment?.id && !notCounted(lesson) ? done + drives.indexOf(lesson) + 1 : null);
        const last = lastDone(lessons);
        const missing = lessonToBook(student);
        if (all) return <ul className="divide-y divide-edge">{[...lessons].reverse().map((l) => row(l, numberOf(l)))}</ul>;
        if (!last && booked.length === 0 && missing === null) return <Quiet>{lessons.length === 0 ? 'No lessons yet' : 'Nothing done or booked'}</Quiet>;
        return (
          <ul className="divide-y divide-edge">
            {last && row(last, null)}
            {booked.map((l) => row(l, numberOf(l)))}
            {missing !== null && (
              <Row
                mark={<span className={`${CIRCLE} border border-dashed border-edge-strong text-tx-secondary`}>{missing.number}</span>}
                title={`Lesson ${missing.number}`}
                button={canWrite && <Button variant="soft" className={PILL} aria-label={`Book lesson ${missing.number}`} onClick={onBook}>Book</Button>}
              >
                {hoursWords(missing.hours).replace(' ', ' more ')} to do
              </Row>
            )}
          </ul>
        );
      }}
    </PartView>
  );
};
