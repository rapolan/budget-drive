import React from 'react';
import { addCalendarDays, format12Hour, parseLocalDate, toDateOnlyString } from '@/utils/timeFormat';
import type { Lesson } from '@/types';
import { CardMessage } from './ListCard';

const SHOWN = 5;

const weekday = (date: string) => parseLocalDate(date).toLocaleDateString('en-US', { weekday: 'short' });
const monthDay = (date: string) => parseLocalDate(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** Phone: the next booked lessons after today. */
export const NextLessons: React.FC<{ lessons: Lesson[]; today: string; nameOf: (lesson: Lesson) => string }> = ({ lessons, today, nameOf }) => {
  const next = lessons
    .filter((l) => l.status === 'scheduled' && toDateOnlyString(l.date) > today)
    .sort((a, b) => toDateOnlyString(a.date).localeCompare(toDateOnlyString(b.date)) || a.startTime.localeCompare(b.startTime))
    .slice(0, SHOWN);
  if (next.length === 0) return <CardMessage>No lessons booked after today</CardMessage>;
  const thisWeek = addCalendarDays(today, 6);
  return (
    <ul className="page-card divide-y divide-edge">
      {next.map((lesson) => {
        const date = toDateOnlyString(lesson.date);
        return (
          <li key={lesson.id} className="flex min-h-[46px] items-center gap-3 px-4 py-2">
            {/* A weekday alone would be ambiguous a week or more away. */}
            <span className="w-[46px] shrink-0 text-sm text-tx-secondary">{date <= thisWeek ? weekday(date) : monthDay(date)}</span>
            <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-tx-primary">{nameOf(lesson)}</span>
            <span className="shrink-0 text-sm text-tx-secondary">{format12Hour(lesson.startTime)}</span>
          </li>
        );
      })}
    </ul>
  );
};
