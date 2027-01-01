import React, { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, UserX, XCircle, ClipboardCheck } from 'lucide-react';
import { dashboardApi, lessonsApi } from '@/api';
import type { ReviewQueueDay, ReviewQueueLesson } from '@/api/dashboard';
import { BackButton, Button, EmptyState, LoadingSpinner, PageHeader, ToastContainer } from '@/components/common';
import { Ask } from '@/components/common/Ask';
import { LoadError } from '@/components/home/ListCard';
import { MarkLessonDialog, type MarkRequest } from '@/components/home/MarkLessonDialog';
import { useBadgeMoment } from '@/contexts/badgeMoment';
import { useSchoolClock } from '@/hooks/useSchoolClock';
import { useSendOnce } from '@/hooks/useSendOnce';
import { useToast } from '@/hooks/useToast';
import { apiErrorMessage } from '@/utils/apiErrorMessage';
import { count } from '@/utils/paymentWords';
import { formatShortDate, format12Hour } from '@/utils/timeFormat';
import { StatusLabel } from '@/components/common/StatusLabel';

/**
 * Lessons whose end time has passed but are still 'scheduled', grouped by
 * day, most overdue first. Every lesson previously stayed 'scheduled'
 * forever - this is the queue that closes them out.
 *
 * No-show, Cancelled and "Mark all completed" ask first (docs/ARCHITECTURE.md
 * §137): the first two in the window that Home and Lessons ask in, which also
 * says which fee follows.
 */
export const ReviewQueuePage: React.FC = () => {
  const queryClient = useQueryClient();

  const pageRef = useRef<HTMLDivElement>(null);
  const clock = useSchoolClock();
  const { toasts, error: toastError, removeToast } = useToast();
  const [marking, setMarking] = useState<MarkRequest | null>(null);
  const [allOf, setAllOf] = useState<ReviewQueueDay | null>(null);
  const sendOnce = useSendOnce();

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['dashboard', 'review-queue'],
    queryFn: () => dashboardApi.getReviewQueue(),
  });

  const days: ReviewQueueDay[] = data?.data?.days || [];

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['dashboard', 'review-queue'] });
    queryClient.invalidateQueries({ queryKey: ['lessons'] });
    // Their progress and badges.
    queryClient.invalidateQueries({ queryKey: ['students'] });
  };
  const { celebrate } = useBadgeMoment();
  const completed = (answer: Parameters<typeof celebrate>[0]) => {
    invalidate();
    celebrate(answer);
  };

  const completeMutation = useMutation({
    mutationFn: (id: string) => lessonsApi.complete(id),
    onSuccess: completed,
    onError: (err) => {
      // Somebody else may have marked it meanwhile.
      invalidate();
      toastError('The lesson was not marked', apiErrorMessage(err, 'Please try again.'));
    },
  });
  const completeAllMutation = useMutation({
    mutationFn: (date: string) => dashboardApi.completeAllInDay(date),
    onSuccess: (answer) => {
      completed(answer);
      setAllOf(null);
    },
    onError: invalidate,
  });

  const anyActionPending = completeMutation.isPending || completeAllMutation.isPending;
  const ask = ({ studentName, instructorName, ...lesson }: ReviewQueueLesson, action: 'noShow' | 'cancel') =>
    setMarking({ lesson: { ...lesson, student: studentName, instructor: instructorName }, action });

  return (
    <div ref={pageRef} tabIndex={-1} className="space-y-6 focus:outline-none">
      <PageHeader
        back={<BackButton to="/" />}
        title="Review Queue"
        subtitle="Past lessons that still need a status - mark each Completed, No-show, or Cancelled."
      />

      {isError && !data && <LoadError what="The lessons to review" onRetry={() => void refetch()} />}
      {isLoading && (
        <div className="flex justify-center py-12">
          <LoadingSpinner />
        </div>
      )}

      {data && days.length === 0 && (
        <EmptyState
          icon={<ClipboardCheck className="h-10 w-10" />}
          title="Nothing to review"
          description="Every past lesson has been marked completed, no-show, or cancelled."
        />
      )}

      {data && days.length > 0 && (
        <div className="space-y-5">
          {days.map(day => (
            <ReviewQueueDayGroup
              key={day.date}
              day={day}
              disabled={anyActionPending}
              onComplete={id => completeMutation.mutate(id)}
              onNoShow={lesson => ask(lesson, 'noShow')}
              onCancel={lesson => ask(lesson, 'cancel')}
              onCompleteAll={() => {
                completeAllMutation.reset();
                setAllOf(day);
              }}
            />
          ))}
        </div>
      )}

      {marking && (
        <MarkLessonDialog {...marking} clock={clock} fallbackRef={pageRef} onClose={() => setMarking(null)} onMarked={() => { invalidate(); setMarking(null); }} />
      )}
      {allOf && (
        <Ask
          question={`Mark ${count(allOf.lessons.length, 'lesson')} completed?`}
          no="Not now"
          yes={`Mark ${allOf.lessons.length} completed`}
          mild
          loading={completeAllMutation.isPending}
          problem={completeAllMutation.isError ? apiErrorMessage(completeAllMutation.error, 'That didn\'t save. Check the list and try again.') : null}
          onNo={() => setAllOf(null)}
          onYes={() => void sendOnce(() => completeAllMutation.mutateAsync(allOf.date))}
          fallbackRef={pageRef}
        >
          <p className="font-semibold text-tx-primary">{formatShortDate(allOf.date)}</p>
          <ul className="mt-1">
            {allOf.lessons.map((lesson) => <li key={lesson.id}>{format12Hour(lesson.startTime)}, {lesson.studentName}</li>)}
          </ul>
          <p className="mt-2">Their hours count for the students. No fee is added.</p>
        </Ask>
      )}
      <ToastContainer toasts={toasts} onClose={removeToast} />
    </div>
  );
};

interface ReviewQueueDayGroupProps {
  day: ReviewQueueDay;
  disabled: boolean;
  onComplete: (id: string) => void;
  onNoShow: (lesson: ReviewQueueLesson) => void;
  onCancel: (lesson: ReviewQueueLesson) => void;
  onCompleteAll: () => void;
}

const ReviewQueueDayGroup: React.FC<ReviewQueueDayGroupProps> = ({
  day,
  disabled,
  onComplete,
  onNoShow,
  onCancel,
  onCompleteAll,
}) => {
  return (
    <div
      className={`page-card overflow-hidden ${
        day.overdue ? 'border-status-warning-border bg-status-warning-bg' : ''
      }`}
    >
      <div className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 border-b border-edge">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-tx-primary">{formatShortDate(day.date)}</h2>
          {day.overdue && (
            <StatusLabel tone="warning">
              Overdue &gt;24h
            </StatusLabel>
          )}
          <span className="text-sm text-tx-muted">
            {day.lessons.length} lesson{day.lessons.length === 1 ? '' : 's'}
          </span>
        </div>
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={onCompleteAll}
        >
          Mark all completed
        </Button>
      </div>

      <div className="divide-y divide-edge">
        {day.lessons.map(lesson => (
          <ReviewQueueRow
            key={lesson.id}
            lesson={lesson}
            disabled={disabled}
            onComplete={() => onComplete(lesson.id)}
            onNoShow={() => onNoShow(lesson)}
            onCancel={() => onCancel(lesson)}
          />
        ))}
      </div>
    </div>
  );
};

interface ReviewQueueRowProps {
  lesson: ReviewQueueLesson;
  disabled: boolean;
  onComplete: () => void;
  onNoShow: () => void;
  onCancel: () => void;
}

const ReviewQueueRow: React.FC<ReviewQueueRowProps> = ({ lesson, disabled, onComplete, onNoShow, onCancel }) => {
  return (
    <div className="px-5 py-3 flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-tx-primary truncate">{lesson.studentName}</p>
        <p className="text-sm text-tx-muted truncate">
          {lesson.instructorName} - {format12Hour(lesson.startTime)}&ndash;{format12Hour(lesson.endTime)}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
        <Button variant="secondary" size="sm" disabled={disabled} onClick={onComplete}>
          <CheckCircle2 className="h-3.5 w-3.5" />
          Completed
        </Button>
        <Button variant="secondary" size="sm" disabled={disabled} onClick={onNoShow}>
          <UserX className="h-3.5 w-3.5" />
          No-show
        </Button>
        <Button variant="secondary" size="sm" disabled={disabled} onClick={onCancel}>
          <XCircle className="h-3.5 w-3.5" />
          Cancelled
        </Button>
      </div>
    </div>
  );
};
