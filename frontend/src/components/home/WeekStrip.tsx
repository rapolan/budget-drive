import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/common/Button';
import { dayNumber, longDay, shortWeekday } from '@/utils/lessonsCalendar';

interface WeekStripProps {
  /** Sunday to Saturday. */
  dates: string[];
  /** The day in the card. */
  shown: string;
  today: string;
  /** Lessons on a day; null while nobody knows. */
  countOf: (date: string) => number | null;
  onPick: (date: string) => void;
  onStep: (by: -1 | 1) => void;
}

const ARROW = '!w-11 !px-0 shrink-0 !text-tx-primary';

/** The week over Home's day: its days, how busy they are, and the way to them (docs/ARCHITECTURE.md §104). */
export const WeekStrip: React.FC<WeekStripProps> = ({ dates, shown, today, countOf, onPick, onStep }) => (
  <div role="group" aria-label="Days of the week" className="flex shrink-0 items-center gap-1 px-2 pt-2.5">
    <Button variant="ghost" className={ARROW} aria-label="Previous week" onClick={() => onStep(-1)}>
      <ChevronLeft className="h-5 w-5" aria-hidden="true" />
    </Button>
    <div className="grid min-w-0 flex-1 grid-cols-7 gap-1">
      {dates.map((date) => {
        const count = countOf(date);
        const isToday = date === today;
        return (
          <button
            key={date}
            type="button"
            onClick={() => onPick(date)}
            aria-pressed={date === shown}
            aria-current={isToday ? 'date' : undefined}
            aria-label={[longDay(date), isToday && 'today', count !== null && `${count} ${count === 1 ? 'lesson' : 'lessons'}`].filter(Boolean).join(', ')}
            className={`flex min-h-[44px] items-center justify-center gap-2 whitespace-nowrap rounded-full border px-1 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              date === shown
                ? 'border-transparent bg-accent-soft text-primary'
                : isToday
                  ? 'border-primary text-primary hover:bg-surface2'
                  : 'border-transparent text-tx-primary hover:bg-surface2'
            }`}
          >
            <span>{shortWeekday(date)} {dayNumber(date)}</span>
            {count !== null && <span className={`font-normal ${date === shown || isToday ? '' : 'text-tx-secondary'}`}>{count}</span>}
          </button>
        );
      })}
    </div>
    <Button variant="ghost" className={ARROW} aria-label="Next week" onClick={() => onStep(1)}>
      <ChevronRight className="h-5 w-5" aria-hidden="true" />
    </Button>
  </div>
);
