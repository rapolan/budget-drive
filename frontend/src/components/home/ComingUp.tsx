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

/** Laptop: seven days from today, with how many lessons each has. */
export const WeekLine: React.FC<{ lessons: Lesson[]; today: string; onOpenDay: (date: string) => void }> = ({ lessons, today, onOpenDay }) => (
  <ul className="page-card grid grid-cols-7 p-1.5">
    {Array.from({ length: 7 }, (_, i) => addCalendarDays(today, i)).map((date) => {
      // The page title's own rule, so today says the same number twice.
      const booked = lessons.filter((l) => (l.status === 'scheduled' || l.status === 'completed') && toDateOnlyString(l.date) === date).length;
      const label = `${date === today ? 'Today, ' : ''}${monthDay(date)}, ${booked} ${booked === 1 ? 'lesson' : 'lessons'}`;
      return (
        <li key={date}>
          <button
            type="button"
            onClick={() => onOpenDay(date)}
            aria-label={`${weekday(date)}, ${label}`}
            aria-current={date === today ? 'date' : undefined}
            className={`flex min-h-[44px] w-full items-center justify-center gap-x-2 min-[1600px]:flex-col rounded-2xl px-1 py-1 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              date === today ? 'bg-accent-soft font-semibold text-primary' : 'text-tx-secondary hover:bg-surface2'
            }`}
          >
            <span>{weekday(date)} {Number(date.slice(8))}</span>
            <span className={booked > 0 && date !== today ? 'font-semibold text-tx-primary' : ''}>{booked}</span>
          </button>
        </li>
      );
    })}
  </ul>
);
