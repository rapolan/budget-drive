import React from 'react';
import type { HomeLesson } from '@/utils/homeDay';
import { datesOf, dayFullness, dayNumber, longDay, monthDay, monthName, monthSheet, takesPlace, type Fullness, type OpenTime } from '@/utils/lessonsCalendar';
import { toDateOnlyString } from '@/utils/timeFormat';

interface MonthViewProps {
  /** Any day of the month to show. */
  date: string;
  today: string;
  /** Lessons of every day on the sheet; the filter has already been applied. */
  lessons: HomeLesson[];
  /** The same days' open times, as Week counts them. null: not known (loading, failed, or not for this person). */
  open: OpenTime[] | null;
  /** Someone the filter shows has weekly hours on that day. */
  hasHours: (date: string) => boolean;
  /** Off for a viewer: lesson counts only. */
  canMark: boolean;
  /** From 1024px. Below that a day is its number, its lessons, a dot and a bar: no words. */
  wide: boolean;
  onOpenDay: (date: string) => void;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary';

/**
 * A row's height on a laptop. Six weeks fill a 1366x768 screen without
 * scrolling; a bigger screen or a shorter month grows them. `rest` is all of
 * the page that isn't a row. The least height (--row-min, on the table) has room
 * for every line and the bar, on a narrow laptop also when the last line wraps, so
 * nothing moves when the open times arrive. Bigger text makes a row grow.
 */
const rowHeight = (weeks: number, rest: number) => `clamp(var(--row-min), calc((100dvh - ${rest}px) / ${weeks}), 140px)`;

const Dot = () => <span data-testid="to-mark-dot" aria-hidden="true" className="h-[7px] w-[7px] shrink-0 rounded-full bg-status-warning-solid" />;

/**
 * Only how full a day is; the school's color stays on today and the buttons.
 * Shades that reach 3:1 on a card and on today's tint, whatever the school's
 * color, and keep nearly full apart from full: tokens.test.ts.
 */
const LEVELS: Record<Fullness['level'], { word: string; fill: string; text: string }> = {
  open: { word: 'Open', fill: 'bg-status-success-bar', text: 'text-status-success-text' },
  nearly: { word: 'Nearly full', fill: 'bg-status-warning-bar', text: 'text-status-warning-text' },
  full: { word: 'Full', fill: 'bg-status-danger-solid dark:bg-status-danger-strong', text: 'text-status-danger-text' },
};
/** The key's own bars. */
const KEY: Fullness[] = [{ level: 'open', filled: 0.4 }, { level: 'nearly', filled: 0.85 }, { level: 'full', filled: 1 }];

/** Some color always shows, and only a full day has no gap at the end. */
const Bar = ({ level, filled }: Fullness) => (
  <span data-level={level} aria-hidden="true" className="block h-full overflow-hidden rounded-full bg-surface3">
    <span
      className={`block h-full rounded-full ${LEVELS[level].fill} ${level === 'full' ? 'w-full' : 'min-w-[5px] max-w-[calc(100%-5px)]'}`}
      style={level === 'full' ? undefined : { width: `${filled * 100}%` }}
    />
  </span>
);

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
      const taken = mine.filter((l) => takesPlace(l.lesson)).length;
      return [
        day,
        { count, cancelled, done: of('done'), noShow: of('no_show'), toMark: canMark ? of('mark') : 0, free, fullness: dayFullness({ taken, open: free, works: hasHours(day) }) },
      ] as const;
    })
  );
  const all = [...facts.values()];
  const anyBar = all.some((d) => d.fullness);
  const anyToMark = all.some((d) => d.toMark > 0);
  const empty = [...facts].every(([day, { count }]) => day.slice(0, 7) !== month || count === 0);

  return (
    <>
      <div className="page-card px-[5px] pb-1 lg:px-[13px] lg:pb-3">
        <table aria-label={monthName(date)} className="w-full table-fixed border-separate border-spacing-0 [--row-min:98px] xl:[--row-min:90px]">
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
                  const { count, cancelled, done, noShow, toMark, free, fullness } = facts.get(day)!;
                  const isToday = day === today;
                  const quiet = day < today || day.slice(0, 7) !== month;
                  const color = quiet ? 'text-tx-secondary' : 'text-tx-primary';
                  const words = `${count || 'No'} ${count === 1 ? 'lesson' : 'lessons'}`;
                  const ended = [done && `${done} completed`, noShow && `${noShow} no-show`].filter(Boolean).join(', ');
                  const label = [
                    `${longDay(day)}, ${day.slice(0, 4)}, ${words.toLowerCase()}${ended && `: ${ended}`}`,
                    cancelled && `${cancelled} cancelled, not counted`,
                    toMark && `${toMark} to mark`,
                    free ? `${fullness?.level === 'nearly' ? 'Nearly full, ' : ''}${free} open ${free === 1 ? 'time' : 'times'}` : fullness && 'Full, no open times',
                    'Open this day',
                  ].filter(Boolean).join('. ');
                  const number = wide && day > dates[7] && dayNumber(day) === 1 ? monthDay(day) : dayNumber(day);
                  return (
                    <td key={day} className={`p-0 align-top ${row < weeks.length - 1 ? 'border-b border-edge' : ''} ${isToday ? 'bg-accent-soft/40' : ''}`}>
                      <button
                        type="button"
                        onClick={() => onOpenDay(day)}
                        aria-current={isToday ? 'date' : undefined}
                        aria-label={label}
                        style={wide ? { minHeight: rowHeight(weeks.length, empty ? 206 : 178) } : undefined}
                        className={`flex w-full flex-col transition-colors hover:bg-surface2 ${FOCUS} ${wide ? 'items-start pb-px pl-3 pt-[3px] text-left xl:pt-[7px]' : 'min-h-[63px] items-center py-[5px]'}`}
                      >
                        <span data-line className={`flex h-7 shrink-0 items-center font-semibold ${wide ? 'text-sm' : 'text-[15px]'} ${isToday ? '' : color}`}>
                          {isToday ? (
                            // text-surface, not white: in dark mode the school color is light.
                            <span className={`flex items-center justify-center rounded-full bg-primary text-surface ${wide ? '-ml-1.5 h-7 w-7' : 'h-[28px] w-[28px]'}`}>{number}</span>
                          ) : number}
                        </span>
                        {wide ? (
                          <>
                            <span data-line className={`shrink-0 leading-5 xl:leading-6 ${count === 0 ? 'text-sm text-tx-secondary' : `text-[15px] ${color} ${quiet ? '' : 'font-medium'}`}`}>{words}</span>
                            <span className="flex min-h-[18px] flex-wrap items-center gap-x-2 text-[13px] leading-[18px]">
                              {toMark > 0 && <span data-line className="rounded-full bg-status-warning-bg px-2 py-px font-medium text-status-warning-text">{toMark} to mark</span>}
                              {fullness && <span data-line className={`font-semibold ${LEVELS[fullness.level].text}`}>{free ? `${free} open` : 'Full'}</span>}
                            </span>
                          </>
                        ) : (
                          <span data-line className="flex h-[18px] items-center gap-1 text-[13px] text-tx-secondary">
                            {count > 0 && count}
                            {toMark > 0 && <Dot />}
                          </span>
                        )}
                        <span className={`h-[5px] shrink-0 ${wide ? 'mr-3 mt-[3px] self-stretch' : 'mt-0.5 w-[30px]'}`}>{fullness && <Bar {...fullness} />}</span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!wide && (anyBar || anyToMark) && (
        <ul data-testid="month-key" className="flex flex-wrap gap-x-[18px] gap-y-1.5 px-1 pt-5 text-sm text-tx-secondary">
          {anyBar && KEY.map((item) => (
            <li key={item.level} className="flex items-center gap-2">
              <span className="h-[5px] w-[30px]"><Bar {...item} /></span>
              {LEVELS[item.level].word}
            </li>
          ))}
          {anyToMark && <li className="flex items-center gap-2"><Dot />To mark</li>}
        </ul>
      )}
      {empty && <p className="px-1 pt-2 text-sm text-tx-secondary">No lessons this month</p>}
    </>
  );
};
