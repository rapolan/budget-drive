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
import { apiErrorMessage } from '@/utils/apiErrorMessage';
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

  const { handleCompleteLesson, handleNoShowLesson, cancelLessonWithReason, isCancelling } = useLessonStatusActions();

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
        onCompleteLesson={handleCompleteLesson}
        onNoShowLesson={handleNoShowLesson}
        onCancelLesson={openCancelDialog}
        getStudentName={getStudentName}
        getInstructorName={getInstructorName}
      />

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
          lesson={viewingLesson}
          studentName={getStudentName(viewingLesson.studentId)}
          onClose={() => setViewingLesson(null)}
        />
      )}
    </div>
  );
};
