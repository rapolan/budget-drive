import React, { useState } from 'react';
import { Skeleton } from '@/components/common/Skeleton';
import { HeadingButton, LoadError } from '@/components/home/ListCard';
import { Heading } from '@/components/students/page/PartView';
import type { Lesson } from '@/types';
import { hoursWords } from '@/utils/drivingHours';
import { dayOf } from '@/utils/instructorDay';
import { dayWords } from '@/utils/studentCards';
import { format12Hour } from '@/utils/timeFormat';

const FIRST = 5;

interface LessonsWithYouProps {
  /** Newest first. undefined: still loading, or it failed. */
  lessons: Lesson[] | undefined;
  /** Set when they didn't load. */
  onRetry?: () => void;
  today: string;
}

/** What this instructor taught the student: the day, the time and the hours, the latest five and then all of them. */
export const LessonsWithYou: React.FC<LessonsWithYouProps> = ({ lessons, onRetry, today }) => {
  const [all, setAll] = useState(false);
  if (lessons?.length === 0) return null;
  return (
    <section aria-label="Lessons with you" className="page-card min-w-0 px-[18px] pb-2 pt-[15px]">
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
        <Heading level={2} className="text-lg font-semibold tracking-[-0.01em] text-tx-primary">Lessons with you</Heading>
        {lessons && lessons.length > FIRST && <HeadingButton onClick={() => setAll(!all)}>{all ? 'Fewer lessons' : 'All lessons'}</HeadingButton>}
      </div>
      {lessons ? (
        <ul className="divide-y divide-edge">
          {(all ? lessons : lessons.slice(0, FIRST)).map((lesson) => (
            <li key={lesson.id} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2.5">
              <span className="break-words text-base font-semibold leading-[1.375rem] text-tx-primary">{dayWords(dayOf(lesson), today)}, {format12Hour(lesson.startTime)}</span>
              <span className="text-sm leading-5 text-tx-secondary">{hoursWords(Number(lesson.duration) / 60)}</span>
            </li>
          ))}
        </ul>
      ) : onRetry ? (
        <LoadError inCard what="Your lessons" onRetry={onRetry} />
      ) : (
        <div role="status" aria-label="Loading your lessons" className="py-2.5"><Skeleton height="1.375rem" /></div>
      )}
    </section>
  );
};
