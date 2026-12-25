import React from 'react';
import type { ReviewQueueLesson } from '@/api/dashboard';
import { Button } from '@/components/common/Button';
import type { MarkAction } from '@/hooks/useLessonStatusActions';
import { format12Hour, formatShortDate, toDateOnlyString } from '@/utils/timeFormat';

interface ToMarkProps {
  /** The review queue's own lessons, in its own order: oldest first. */
  lessons: ReviewQueueLesson[];
  today: string;
  /** At most this many; the page has the way to the rest. */
  shown: number;
  canMark: boolean;
  onMark: (lesson: ReviewQueueLesson, action: MarkAction) => void;
  /** Under the list; absent where it stands beside the heading. */
  onSeeAll?: () => void;
}

const ACTIONS: { action: MarkAction; label: string }[] = [
  { action: 'complete', label: 'Completed' },
  { action: 'noShow', label: 'No-show' },
  { action: 'cancel', label: 'Cancel' },
];

/** Every lesson that ended and was never marked (docs/ARCHITECTURE.md §104). */
export const ToMark: React.FC<ToMarkProps> = ({ lessons, today, shown, canMark, onMark, onSeeAll }) => (
  <div className="page-card divide-y divide-edge">
    <ul aria-label="Lessons to mark" className="divide-y divide-edge">
      {lessons.slice(0, shown).map((lesson) => {
        const date = toDateOnlyString(lesson.date);
        return (
          <li key={lesson.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-[18px] py-2 lg:py-1.5">
            <div className="min-w-0 flex-1 basis-[150px]">
              <p className="truncate text-[15px] font-semibold text-tx-primary" title={lesson.studentName}>{lesson.studentName}</p>
              <p className="text-[13px] leading-snug text-tx-secondary">
                {date !== today && `${formatShortDate(date)}, `}
                {format12Hour(lesson.startTime)}, {lesson.instructorName}
              </p>
            </div>
            {canMark && (
              <div className="flex gap-1.5">
                {ACTIONS.map(({ action, label }) => (
                  <Button
                    key={action}
                    variant={action === 'complete' ? 'soft' : 'secondary'}
                    aria-label={`${label}: ${lesson.studentName}`}
                    onClick={() => onMark(lesson, action)}
                    className="!px-3.5"
                  >
                    {label}
                  </Button>
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
    {onSeeAll && lessons.length > shown && (
      <div className="px-2 py-1">
        <Button variant="ghost" onClick={onSeeAll} className="!text-primary">
          See all {lessons.length}
        </Button>
      </div>
    )}
  </div>
);
