import React, { useEffect, useRef } from 'react';
import type { Lesson } from '@/types';
import { lessonsOn } from '@/utils/instructorDay';
import { datesOf, dayNumber, longDay, shortWeekday, weekOf } from '@/utils/lessonsCalendar';

/**
 * The seven days of a week, each with its number of lessons. A tap area is as
 * wide as its share of the row, the gaps included: 44px at the least, also on
 * the narrowest phone. With much larger text the row scrolls.
 */
export const DayStrip: React.FC<{ lessons: Lesson[]; today: string; selected: string; onSelect: (date: string) => void }> = ({ lessons, today, selected, onSelect }) => {
  const chosen = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    chosen.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  return (
    <div role="group" aria-label="Days" className="scrollbar-none -mx-3 mb-4 grid grid-cols-[repeat(7,minmax(max(44px,2.6rem),1fr))] overflow-x-auto overscroll-x-contain py-1 min-[360px]:-mx-[3px]">
      {datesOf(weekOf(selected)).map((date) => {
        const count = lessonsOn(lessons, date).length;
        const on = date === selected;
        const words = count === 0 ? 'no lessons' : `${count} ${count === 1 ? 'lesson' : 'lessons'}`;
        return (
          <button
            key={date}
            ref={on ? chosen : undefined}
            type="button"
            aria-pressed={on}
            aria-current={date === today ? 'date' : undefined}
            aria-label={`${date === today ? 'Today, ' : ''}${longDay(date)}, ${words}`}
            onClick={() => onSelect(date)}
            className="group min-h-[44px] px-[2px] focus:outline-none min-[360px]:px-[3px]"
          >
            <span className={`flex flex-col items-center rounded-[18px] px-0.5 py-1.5 transition-colors group-focus-visible:ring-2 group-focus-visible:ring-primary group-focus-visible:ring-inset ${
              on ? 'bg-action text-on-action' : 'page-card !rounded-[18px] text-tx-primary group-hover:bg-surface2'
            }`}>
              <span className={`text-[0.8125rem] leading-[1.125rem] ${on ? '' : date === today ? 'font-semibold text-primary' : 'text-tx-secondary'}`}>{shortWeekday(date)}</span>
              <span className="text-lg font-semibold leading-6 tabular-nums">{dayNumber(date)}</span>
              <span className={`text-[0.8125rem] leading-[1.125rem] tabular-nums ${on ? '' : count ? 'text-primary' : 'text-tx-secondary'}`}>{count || '–'}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
};
