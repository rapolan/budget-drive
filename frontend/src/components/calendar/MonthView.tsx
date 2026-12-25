import React from 'react';
import type { HomeLesson } from '@/utils/homeDay';
import { datesOf, dayNumber, longDay, monthDay, monthName, monthSheet, type OpenTime } from '@/utils/lessonsCalendar';
import { toDateOnlyString } from '@/utils/timeFormat';

interface MonthViewProps {
  /** Any day of the month to show. */
  date: string;
  today: string;
  /** Lessons of every day on the sheet; the filter has already been applied. */
  lessons: HomeLesson[];
  /** The same days' open times, as Week counts them. null: not known (loading, failed, or not for this person or screen). */
  open: OpenTime[] | null;
  /** Someone the filter shows has weekly hours on that day. */
  hasHours: (date: string) => boolean;
  /** Off for a viewer: lesson counts only. */
  canMark: boolean;
  /** From 1024px. Below that a day is its number, its lessons and a dot. */
  wide: boolean;
  onOpenDay: (date: string) => void;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary';

/**
 * A row's height on a laptop. Six weeks fill a 1366x768 screen without
 * scrolling; a bigger screen or a shorter month grows them. `rest` is all of
 * the page that isn't a row. The least height (--row-min, on the table) has room
 * for every line, on a narrow laptop also when the last one wraps, so nothing
 * moves when the open times arrive.
 */
const rowHeight = (weeks: number, rest: number) => `clamp(var(--row-min), calc((100dvh - ${rest}px) / ${weeks}), 140px)`;

const Dot = () => <span data-testid="to-mark-dot" aria-hidden="true" className="h-[7px] w-[7px] shrink-0 rounded-full bg-status-warning-solid" />;

/**
 * A month in whole weeks (docs/ARCHITECTURE.md §105): how busy each day is,
 * whether something is still to mark, and whether there is room to book.
 */
export const MonthView: React.FC<MonthViewProps> = ({ date, today, lessons, open, hasHours, canMark, wide, onOpenDay }) => {
  const month = date.slice(0, 7);
  const dates = datesOf(monthSheet(date));
  const weeks = Array.from({ length: dates.length / 7 }, (_, i) => dates.slice(i * 7, i * 7 + 7));

  const byDay = new Map<string, HomeLesson[]>();
  for (const item of lessons) {
    const day = toDateOnlyString(item.lesson.date);
    byDay.set(day, [...(byDay.get(day) ?? []), item]);
  }
  const facts = new Map(
    dates.map((day) => {
      const mine = byDay.get(day) ?? [];
      const of = (state: HomeLesson['state']) => mine.filter((l) => l.state === state).length;
      const cancelled = of('cancelled');
      const count = mine.length - cancelled;
      const free = day >= today && open ? open.filter((t) => t.date === day).length : null;
      return [
        day,
        { count, cancelled, done: of('done'), noShow: of('no_show'), toMark: canMark ? of('mark') : 0, free, full: free === 0 && count > 0 && hasHours(day) },
      ] as const;
    })
  );
  const all = [...facts.values()];
  const empty = [...facts].every(([day, { count }]) => day.slice(0, 7) !== month || count === 0);

  return (
    <>
      <div className="page-card px-[5px] pb-1 lg:px-[13px] lg:pb-3">
        <table aria-label={monthName(date)} className="w-full table-fixed border-separate border-spacing-0 [--row-min:98px] xl:[--row-min:80px]">
          <thead>
            <tr>
              {DAYS.map((name) => (
                <th key={name} scope="col" className="h-[38px] border-b border-edge p-0 text-center text-[13px] font-semibold text-tx-primary lg:h-[41px] lg:pl-3 lg:pt-1.5 lg:text-left lg:text-sm">
                  <span aria-hidden="true">{name.slice(0, wide ? 3 : 1)}</span>
                  <span className="sr-only">{name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {weeks.map((week, row) => (
              <tr key={week[0]}>
                {week.map((day) => {
                  const { count, cancelled, done, noShow, toMark, free, full } = facts.get(day)!;
                  const isToday = day === today;
                  const quiet = day < today || day.slice(0, 7) !== month;
                  const color = quiet ? 'text-tx-secondary' : 'text-tx-primary';
                  const words = `${count || 'No'} ${count === 1 ? 'lesson' : 'lessons'}`;
                  const ended = [done && `${done} completed`, noShow && `${noShow} no-show`].filter(Boolean).join(', ');
                  const label = [
                    `${longDay(day)}, ${day.slice(0, 4)}, ${words.toLowerCase()}${ended && `: ${ended}`}`,
                    cancelled && `${cancelled} cancelled, not counted`,
                    toMark && `${toMark} to mark`,
                    free ? `${free} open ${free === 1 ? 'time' : 'times'}` : full && 'Full, no open times',
                    'Open this day',
                  ].filter(Boolean).join('. ');
                  const number = wide && day > dates[7] && dayNumber(day) === 1 ? monthDay(day) : dayNumber(day);
                  return (
                    <td key={day} className={`p-0 ${row < weeks.length - 1 ? 'border-b border-edge' : ''} ${isToday ? 'bg-accent-soft/40' : ''}`}>
                      <button
                        type="button"
                        onClick={() => onOpenDay(day)}
                        aria-current={isToday ? 'date' : undefined}
                        aria-label={label}
                        style={wide ? { height: rowHeight(weeks.length, empty ? 206 : 178) } : undefined}
                        className={`flex w-full flex-col transition-colors hover:bg-surface2 ${FOCUS} ${wide ? 'items-start pl-3 pt-[7px] text-left' : 'h-[59px] items-center pt-[5px]'}`}
                      >
                        <span data-line className={`flex h-7 shrink-0 items-center font-semibold ${wide ? 'text-sm' : 'text-[15px]'} ${isToday ? '' : color}`}>
                          {isToday ? (
                            // text-surface, not white: in dark mode the school color is light.
                            <span className={`flex h-7 w-7 items-center justify-center rounded-full bg-primary text-surface ${wide ? '-ml-1.5' : ''}`}>{number}</span>
                          ) : number}
                        </span>
                        {wide ? (
                          <>
                            <span data-line className={`shrink-0 leading-6 ${count === 0 ? 'text-sm text-tx-secondary' : `text-[15px] ${color} ${quiet ? '' : 'font-medium'}`}`}>{words}</span>
                            {(toMark > 0 || free !== null) && (
                              <span className="flex flex-wrap items-center gap-x-2 text-[13px] leading-[18px]">
                                {toMark > 0 && <span data-line className="rounded-full bg-status-warning-bg px-2 py-px font-medium text-status-warning-text">{toMark} to mark</span>}
                                {free ? <span data-line className="font-semibold text-primary">{free} open</span> : full && <span data-line className="text-tx-secondary">Full</span>}
                              </span>
                            )}
                          </>
                        ) : (
                          <span data-line className="flex h-[18px] items-center gap-1 text-[13px] text-tx-secondary">
                            {count > 0 && count}
                            {toMark > 0 && <Dot />}
                          </span>
                        )}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!wide && all.some((d) => d.toMark > 0) && (
        <p className="flex items-center gap-2 px-1 pt-5 text-sm text-tx-secondary"><Dot />Has lessons to mark</p>
      )}
      {empty && <p className="px-1 pt-2 text-sm text-tx-secondary">No lessons this month</p>}
    </>
  );
};
