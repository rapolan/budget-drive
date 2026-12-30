import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { lessonsApi } from '@/api';
import type { FeeFlagForInstructor } from '@/api/feeFlags';
import { GlassWindow, WindowCard } from '@/components/common/GlassWindow';
import type { Lesson } from '@/types';
import { hoursOf } from '@/utils/instructorDay';
import { formatShortDate } from '@/utils/timeFormat';
import { OwesYouLines } from './InstructorStudentFees';

interface InstructorLessonDetailProps {
  lesson: Lesson;
  studentName: string;
  // This instructor's own fee flags for the student (§72) - outstanding
  // ones show as "Owes you ..." lines.
  feeFlags?: FeeFlagForInstructor[];
  onClose: () => void;
}

const STATUS: Record<Lesson['status'], string> = { scheduled: 'Scheduled', completed: 'Completed', cancelled: 'Cancelled', no_show: 'No-show' };

const Fact: React.FC<{ name: string; children: React.ReactNode }> = ({ name, children }) => (
  <div>
    <dt className="text-sm text-tx-secondary">{name}</dt>
    <dd className="whitespace-pre-wrap break-words text-tx-primary [overflow-wrap:anywhere]">{children}</dd>
  </div>
);

// Lesson details on the instructor's Today page - reuses data already fetched
// for the day, unlike the office's LessonDetailsPanel. It only shows: the note
// has its own window (today/LessonNoteWindow).
export const InstructorLessonDetail: React.FC<InstructorLessonDetailProps> = ({ lesson, studentName, feeFlags, onClose }) => {
  // The student's previous after-lesson note (before this lesson) - only
  // returned for a student assigned to this instructor.
  const { data: lastNoteData } = useQuery({
    queryKey: ['last-completed-note', lesson.studentId, lesson.id],
    queryFn: () => lessonsApi.getLastCompletedNoteByStudent(lesson.studentId, lesson.id),
    // A student no longer assigned to this instructor is a 403 - nothing
    // to show, and nothing to retry.
    retry: false,
  });
  const lastNote = lastNoteData?.data;

  return (
    <GlassWindow title="Lesson details" onClose={onClose} justShows>
      <WindowCard>
        <p className="text-lg font-semibold leading-6 text-tx-primary [overflow-wrap:anywhere]">{studentName}</p>
        <OwesYouLines flags={feeFlags} />
        <dl className="mt-3 space-y-2.5">
          <Fact name="When">{formatShortDate(lesson.date)}, {hoursOf(lesson)} ({Number(lesson.duration)} min)</Fact>
          {lesson.pickupAddress && <Fact name="Pickup">{lesson.pickupAddress}</Fact>}
          {lesson.vehicleId && <Fact name="Car">Vehicle assigned</Fact>}
          {lesson.notes && <Fact name="Note from the office">{lesson.notes}</Fact>}
          {lastNote?.instructorNote && <Fact name={`Last time, ${formatShortDate(lastNote.date)}`}>{lastNote.instructorNote}</Fact>}
          {lesson.status === 'completed' && <Fact name="After-lesson note">{lesson.instructorNote || 'No note.'}</Fact>}
          <Fact name="Status">{STATUS[lesson.status]}</Fact>
        </dl>
      </WindowCard>
    </GlassWindow>
  );
};
