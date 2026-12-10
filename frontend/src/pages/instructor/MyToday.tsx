import React, { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { lessonsApi } from '@/api';
import { useAuth } from '@/contexts/AuthContext';
import { useTenant } from '@/contexts/TenantContext';
import { TodaysScheduleWidget } from '@/components/lessons/TodaysScheduleWidget';
import { WeekStrip } from '@/components/instructors/WeekStrip';
import { InstructorLessonDetail } from '@/components/instructors/InstructorLessonDetail';
import { useLessonStatusActions } from '@/hooks/useLessonStatusActions';
import { CancelLessonDialog } from '@/components/lessons/CancelLessonDialog';
import { CompleteLessonDialog } from '@/components/lessons/CompleteLessonDialog';
import { OwesYouLines } from '@/components/instructors/InstructorStudentFees';
import { useMyFeeFlagsByStudent } from '@/hooks/useMyFeeFlagsByStudent';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { Button } from '@/components/common';
import { format12Hour, formatShortDate } from '@/utils/timeFormat';
import type { Lesson } from '@/types';

// The instructor-role landing page: a week-ahead strip above the exact
// same Now/Needs-marking/Upcoming/Completed-today widget every other page
// uses, scoped to this instructor's own lessons only. Fetches via
// lessonsApi.getByInstructor(user.instructorId) explicitly (now
// ownership-checked server-side) rather than relying on the implicit
// role-branch inside GET /lessons - makes the scoping visible here rather
// than requiring a reader to already know the backend silently substitutes
// a different query for an instructor-role caller.
export const InstructorMyTodayPage: React.FC = () => {
  const { user } = useAuth();
  const { tenantNow } = useTenant();
  const instructorId = user?.instructorId ?? '';

  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [viewingLesson, setViewingLesson] = useState<Lesson | null>(null);

  const { data: lessonsData, isLoading: lessonsLoading } = useQuery({
    queryKey: ['instructor-lessons', instructorId],
    queryFn: () => lessonsApi.getByInstructor(instructorId),
    enabled: Boolean(instructorId),
  });

  const { handleNoShowLesson, cancelLessonWithReason, isCancelling, completeLessonWithNote, isCompleting } =
    useLessonStatusActions();

  // This instructor's own fee flags, by student (§72) - shown on each
  // student's next lesson card and in the lesson detail.
  const feeFlagsByStudent = useMyFeeFlagsByStudent(instructorId);

  // Complete asks for an optional after-lesson note (§72): the widget's
  // Complete (and its "Correct" -> Completed) open CompleteLessonDialog
  // instead of a plain confirm.
  const [completing, setCompleting] = useState<{ id: string; allowCorrection: boolean } | null>(null);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const openCompleteDialog = (id: string, allowCorrection = false) => {
    setCompleteError(null);
    setCompleting({ id, allowCorrection });
  };

  // Cancel asks why first (§71): the widget's Cancel (and its "Correct" ->
  // Cancelled) open CancelLessonDialog instead of a plain confirm.
  const [cancelling, setCancelling] = useState<{ id: string; allowCorrection: boolean } | null>(null);
  const [cancelError, setCancelError] = useState<string | null>(null);
  const openCancelDialog = (id: string, allowCorrection = false) => {
    setCancelError(null);
    setCancelling({ id, allowCorrection });
  };

  const lessons = useMemo(() => lessonsData?.data ?? [], [lessonsData]);
  const cancellingLesson = cancelling ? lessons.find((l) => l.id === cancelling.id) ?? null : null;
  const completingLesson = completing ? lessons.find((l) => l.id === completing.id) ?? null : null;

  // Each student's next lesson: their earliest still-scheduled lesson from
  // today on (tenant today, plain YYYY-MM-DD string comparison). "Owes you"
  // shows on that card only, not on every lesson the student has.
  const nextLessonIdByStudent = useMemo(() => {
    const today = tenantNow?.today ?? '';
    const next = new Map<string, Lesson>();
    if (!today) return new Map<string, string>();
    for (const lesson of lessons) {
      if (lesson.status !== 'scheduled') continue;
      const day = String(lesson.date).split('T')[0];
      if (day < today) continue;
      const current = next.get(lesson.studentId);
      const key = `${day} ${lesson.startTime}`;
      if (!current || key < `${String(current.date).split('T')[0]} ${current.startTime}`) {
        next.set(lesson.studentId, lesson);
      }
    }
    return new Map([...next].map(([studentId, lesson]) => [studentId, lesson.id]));
  }, [lessons, tenantNow?.today]);

  // Completed before today whose after-lesson note can still be written
  // (the server's instructorNoteEditable: within 7 days, tenant time) -
  // the week strip only looks ahead, so these need their own list.
  const recentlyCompleted = useMemo(() => {
    const today = tenantNow?.today ?? '';
    return lessons
      .filter((l) => l.status === 'completed' && l.instructorNoteEditable && String(l.date).split('T')[0] < today)
      .sort((a, b) => `${String(b.date).split('T')[0]} ${b.startTime}`.localeCompare(`${String(a.date).split('T')[0]} ${a.startTime}`));
  }, [lessons, tenantNow?.today]);

  const renderOwesYou = (lesson: Lesson) =>
    nextLessonIdByStudent.get(lesson.studentId) === lesson.id ? (
      <OwesYouLines flags={feeFlagsByStudent.get(lesson.studentId)} />
    ) : null;

  // lesson.studentName is server-populated (joined to students, tenant-
  // scoped) for every lesson this endpoint returns, regardless of whether
  // the student is on this instructor's current roster - covering
  // instructors, reassigned/completed students, and lessons now assigned
  // to a different instructor all still resolve correctly.
  const getStudentName = (studentId: string) =>
    lessons.find((l) => l.studentId === studentId)?.studentName || 'Unknown Student';
  const getInstructorName = () => user?.fullName || 'You';

  const activeDate = selectedDate ?? tenantNow?.today ?? '';

  const lessonsForSelectedDay = useMemo(() => {
    if (!activeDate) return [];
    return lessons.filter((l) => String(l.date).split('T')[0] === activeDate);
  }, [lessons, activeDate]);

  const isLoading = lessonsLoading || !tenantNow;

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <div className="animate-spin rounded-full h-10 w-10 border-4 border-primary border-t-transparent" />
      </div>
    );
  }

  return (
    <div>
      <h1 className="text-xl font-semibold text-tx-primary mb-1">My Schedule</h1>
      <p className="text-sm text-tx-muted mb-4">
        {lessonsForSelectedDay.filter((l) => l.status === 'scheduled').length} lesson
        {lessonsForSelectedDay.filter((l) => l.status === 'scheduled').length === 1 ? '' : 's'} scheduled
        {activeDate === tenantNow.today ? ' today' : ` on ${activeDate}`}
      </p>

      <WeekStrip
        lessons={lessons}
        tenantToday={tenantNow.today}
        selectedDate={activeDate}
        onSelectDate={setSelectedDate}
      />

      <TodaysScheduleWidget
        lessons={lessonsForSelectedDay}
        onViewLesson={setViewingLesson}
        onCompleteLesson={openCompleteDialog}
        onNoShowLesson={handleNoShowLesson}
        onCancelLesson={openCancelDialog}
        getStudentName={getStudentName}
        getInstructorName={getInstructorName}
        renderLessonExtra={renderOwesYou}
        viewCompleted
      />

      {recentlyCompleted.length > 0 && (
        <div className="mt-4 rounded-lg border border-edge bg-surface p-4">
          <h2 className="text-sm font-semibold text-tx-primary">Recently completed</h2>
          <p className="text-xs text-tx-muted mb-2">You can add or edit an after-lesson note for 7 days.</p>
          <ul className="divide-y divide-edge">
            {recentlyCompleted.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-tx-primary truncate">{getStudentName(l.studentId)}</p>
                  <p className="text-xs text-tx-muted truncate">
                    {formatShortDate(l.date)} · {l.instructorNote ? l.instructorNote : 'No note yet'}
                  </p>
                </div>
                <Button type="button" size="sm" variant="secondary" onClick={() => setViewingLesson(l)}>
                  {l.instructorNote ? 'Edit note' : 'Add note'}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {completing && completingLesson && (
        <CompleteLessonDialog
          studentName={getStudentName(completingLesson.studentId)}
          when={`${formatShortDate(completingLesson.date)}, ${format12Hour(completingLesson.startTime)} - ${format12Hour(completingLesson.endTime)}`}
          pending={isCompleting}
          error={completeError}
          onClose={() => setCompleting(null)}
          onConfirm={async (note) => {
            try {
              await completeLessonWithNote(completing.id, note, completing.allowCorrection);
              setCompleting(null);
            } catch (err) {
              setCompleteError(apiErrorMessage(err, "Couldn't complete the lesson. Try again."));
            }
          }}
        />
      )}

      {cancelling && cancellingLesson && (
        <CancelLessonDialog
          studentName={getStudentName(cancellingLesson.studentId)}
          when={`${formatShortDate(cancellingLesson.date)}, ${format12Hour(cancellingLesson.startTime)} - ${format12Hour(cancellingLesson.endTime)}`}
          pending={isCancelling}
          error={cancelError}
          onClose={() => setCancelling(null)}
          onConfirm={async (reason) => {
            try {
              await cancelLessonWithReason(cancelling.id, reason, cancelling.allowCorrection);
              setCancelling(null);
            } catch (err) {
              setCancelError(apiErrorMessage(err, "Couldn't cancel the lesson. Try again."));
            }
          }}
        />
      )}

      {viewingLesson && (
        <InstructorLessonDetail
          // The live copy, so a saved after-lesson note shows straight away.
          lesson={lessons.find((l) => l.id === viewingLesson.id) ?? viewingLesson}
          studentName={getStudentName(viewingLesson.studentId)}
          feeFlags={feeFlagsByStudent.get(viewingLesson.studentId)}
          onClose={() => setViewingLesson(null)}
        />
      )}
    </div>
  );
};
