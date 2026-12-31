import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { lessonsApi } from '@/api';
import type { FeeFlagForInstructor, FeeToCollect } from '@/api/feeFlags';
import { GlassWindow, WindowCard } from '@/components/common/GlassWindow';
import { NoteHistory, useNoteHistory } from '@/components/lessons/NoteHistory';
import type { Lesson } from '@/types';
import { hoursOf } from '@/utils/instructorDay';
import { formatShortDate } from '@/utils/timeFormat';
import { FeeLines } from './InstructorStudentFees';

interface InstructorLessonDetailProps {
  lesson: Lesson;
  studentName: string;
  // This instructor's own fee flags for the student (§72) - outstanding
  // ones show as "Owes you ..." lines.
  feeFlags?: FeeFlagForInstructor[];
  // What to collect for a colleague, with this lesson (§72).
  toCollect?: FeeToCollect[];
  onClose: () => void;
}

const STATUS: Record<Lesson['status'], string> = { scheduled: 'Scheduled', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };

const Fact: React.FC<{ name: string; children: React.ReactNode; below?: React.ReactNode }> = ({ name, children, below }) => (
  <div>
    <dt className="text-sm text-tx-secondary">{name}</dt>
    <dd className="whitespace-pre-wrap break-words text-tx-primary [overflow-wrap:anywhere]">{children}</dd>
    {below && <dd className="empty:hidden">{below}</dd>}
  </div>
);

// Lesson details on the instructor's Today page - reuses data already fetched
// for the day, unlike the office's LessonDetailsPanel. It only shows: the note
// has its own window (today/LessonNoteWindow).
export const InstructorLessonDetail: React.FC<InstructorLessonDetailProps> = ({ lesson, studentName, feeFlags, toCollect, onClose }) => {
  // The student's previous after-lesson note (before this lesson) - returned for
  // a student assigned to this instructor, and for a lesson they cover (§28).
  const { data: lastNoteData } = useQuery({
    queryKey: ['last-completed-note', lesson.studentId, lesson.id],
    queryFn: () => lessonsApi.getLastCompletedNoteByStudent(lesson.studentId, lesson.id),
    // Once such a lesson is over for good it is a 403 - nothing to show, and
    // nothing to retry.
    retry: false,
  });
  const lastNote = lastNoteData?.data;
  const { note, versions } = useNoteHistory(lesson);

  return (
    <GlassWindow title="Lesson details" onClose={onClose} justShows>
      <WindowCard>
        <p className="text-lg font-semibold leading-6 text-tx-primary [overflow-wrap:anywhere]">{studentName}</p>
        <FeeLines own={feeFlags} toCollect={toCollect} />
        <dl className="mt-3 space-y-2.5">
          <Fact name="When">{formatShortDate(lesson.date)}, {hoursOf(lesson)} ({Number(lesson.duration)} min)</Fact>
          {lesson.pickupAddress && <Fact name="Pickup">{lesson.pickupAddress}</Fact>}
          {lesson.vehicleId && <Fact name="Car">Vehicle assigned</Fact>}
          {lesson.notes && <Fact name="Note from the office">{lesson.notes}</Fact>}
          {lastNote?.instructorNote && <Fact name={`Last time, ${formatShortDate(lastNote.date)}`}>{lastNote.instructorNote}</Fact>}
          {lesson.status === 'completed' && (
            <Fact name="After-lesson note" below={<NoteHistory lessonId={lesson.id} versions={versions} />}>{note || (versions.length === 0 ? 'No note.' : null)}</Fact>
          )}
          <Fact name="Status">{STATUS[lesson.status]}</Fact>
        </dl>
      </WindowCard>
    </GlassWindow>
  );
};
