import { useMutation, useQueryClient } from '@tanstack/react-query';
import { lessonsApi } from '@/api';
import type { CancelReason } from '@/utils/cancelReasons';
import { OPEN_TIMES_KEY } from './useOpenTimes';

// What shows a student's fees or balance: the student page, the fee history,
// the instructor's own fees, Home, Payments and the requests to waive (§107).
const FEE_KEYS = ['fee-flags', 'instructor-fee-flags', 'students', 'student', 'payments', 'who-owes-you', 'payment-status', 'close-out-preview', 'approvals'];

export type MarkAction = 'complete' | 'noShow' | 'cancel';

/** What Home says once it is saved: "Ava Mitchell: lesson marked completed". */
export const markedWords = (student: string, action: MarkAction) =>
  `${student}: lesson ${{ complete: 'marked completed', noShow: 'marked as a no-show', cancel: 'cancelled' }[action]}`;

// Complete/No-show/Cancel - the same three status-transition mutations
// Dashboard.tsx, Lessons.tsx, and ReviewQueue.tsx each define inline.
// `allowCorrection` distinguishes a normal transition (never set from a
// 'scheduled' lesson's own action buttons) from the "Correct" affordance
// on an already-closed lesson, which re-picks a status and needs the
// backend's terminal-status guard bypassed.
export function useLessonStatusActions() {
  const queryClient = useQueryClient();

  // Invalidates every surface that reads lesson status - the Lessons page's
  // table, TodaysScheduleWidget wherever it's mounted (Dashboard, this
  // hook's own callers), and the review queue - not just one page's own
  // query key.
  const invalidateAllLessonQueries = () => {
    queryClient.invalidateQueries({
      predicate: (query) =>
        query.queryKey[0] === 'lessons' ||
        query.queryKey[0] === 'instructor-lessons' ||
        FEE_KEYS.includes(String(query.queryKey[0])),
    });
    queryClient.invalidateQueries({ queryKey: ['dashboard', 'review-queue'] });
    // A cancelled lesson's time can be booked again.
    queryClient.invalidateQueries({ queryKey: OPEN_TIMES_KEY });
    // A no-show raises the follow-up alert (noShowLesson, server-side).
    queryClient.invalidateQueries({ queryKey: ['dashboard', 'no-show-alerts'] });
  };

  const completeLessonMutation = useMutation({
    // The office's complete sends no note at all; only the instructor's
    // (completeLessonWithNote) passes one, even an explicit null.
    mutationFn: ({ id, allowCorrection, instructorNote, waiveFee }: { id: string; allowCorrection?: boolean; instructorNote?: string | null; waiveFee?: boolean }) =>
      waiveFee !== undefined
        ? lessonsApi.complete(id, allowCorrection, instructorNote, waiveFee)
        : instructorNote === undefined
          ? lessonsApi.complete(id, allowCorrection)
          : lessonsApi.complete(id, allowCorrection, instructorNote),
    onSuccess: invalidateAllLessonQueries,
  });

  const noShowLessonMutation = useMutation({
    mutationFn: ({ id, allowCorrection }: { id: string; allowCorrection?: boolean }) =>
      lessonsApi.noShow(id, allowCorrection),
    onSuccess: invalidateAllLessonQueries,
  });

  const cancelLessonMutation = useMutation({
    mutationFn: ({ id, allowCorrection, cancelReason, waiveFee }: { id: string; allowCorrection?: boolean; cancelReason?: CancelReason; waiveFee?: boolean }) =>
      waiveFee === undefined
        ? lessonsApi.cancel(id, allowCorrection, cancelReason)
        : lessonsApi.cancel(id, allowCorrection, cancelReason, waiveFee),
    onSuccess: invalidateAllLessonQueries,
  });

  const handleCompleteLesson = async (id: string, allowCorrection = false) => {
    if (window.confirm('Mark this lesson as completed?')) {
      await completeLessonMutation.mutateAsync({ id, allowCorrection });
    }
  };

  const handleNoShowLesson = async (id: string, allowCorrection = false) => {
    if (window.confirm('Mark this lesson as no-show? The student did not arrive for their scheduled lesson.')) {
      await noShowLessonMutation.mutateAsync({ id, allowCorrection });
    }
  };

  const handleCancelLesson = async (id: string, allowCorrection = false) => {
    if (window.confirm('Are you sure you want to cancel this lesson?')) {
      await cancelLessonMutation.mutateAsync({ id, allowCorrection });
    }
  };

  // Home (§104): no confirm here - MarkLessonDialog is the confirmation.
  const markLesson = (action: MarkAction, id: string, allowCorrection = false, waiveFee?: boolean) =>
    ({
      complete: completeLessonMutation,
      noShow: noShowLessonMutation,
      cancel: cancelLessonMutation,
    })[action].mutateAsync({ id, allowCorrection, waiveFee });

  // The instructor's cancel (§71): no confirm here - CancelLessonDialog is
  // the confirmation, and it has already required a reason.
  const cancelLessonWithReason = (id: string, cancelReason: CancelReason, allowCorrection = false) =>
    cancelLessonMutation.mutateAsync({ id, allowCorrection, cancelReason });

  // The instructor's complete (§72): no confirm here - CompleteLessonDialog
  // is the confirmation, and carries the optional after-lesson note.
  const completeLessonWithNote = (id: string, instructorNote: string | null, allowCorrection = false) =>
    completeLessonMutation.mutateAsync({ id, allowCorrection, instructorNote });

  return {
    markLesson,
    refreshLessons: invalidateAllLessonQueries,
    handleCompleteLesson,
    completeLessonWithNote,
    isCompleting: completeLessonMutation.isPending,
    handleNoShowLesson,
    handleCancelLesson,
    cancelLessonWithReason,
    isCancelling: cancelLessonMutation.isPending,
    isPending:
      completeLessonMutation.isPending ||
      noShowLessonMutation.isPending ||
      cancelLessonMutation.isPending,
  };
}
