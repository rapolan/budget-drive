import React, { useLayoutEffect, useRef, useState } from 'react';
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
  /** Everyone who works today still has a lesson to teach: nothing open is then full, not over. */
  busyToday: boolean;
  /** Off for a viewer: lesson counts only. */
  canMark: boolean;
  /** From 1024px. Below that a day is its number, its lessons, a dot and a bar: no words. */
  wide: boolean;
  onOpenDay: (date: string) => void;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary';

/**
 * The least height of a week with a day's three lines and the bar, line under it
 * included: on a narrow laptop also when the last line wraps, so nothing moves
 * when the open times arrive. In px at 100% text.
 */
const threeLines = () => (window.matchMedia('(min-width: 1280px)').matches ? 91 : 99);
/** The least width of a day with "Feb 1" and "10 open" beside each other. Narrower, as with large text, it keeps three lines and the page scrolls. */
const BESIDE = 100;

/**
 * Whether the weeks are too low for three lines, so that every day is drawn in
 * two (docs/ARCHITECTURE.md §131). The rows share the height the page leaves
 * them; when that is less than they need, <main> scrolls by the difference. So
 * the room there really is = the rows as they are, less what <main> scrolls. That
 * is the same number in both forms, and it doesn't depend on what is in a day.
 */
function useLowRows(weeks: number, wide: boolean) {
  const rows = useRef<HTMLTableSectionElement>(null);
  const [low, setLow] = useState(false);
  useLayoutEffect(() => {
    const body = rows.current;
    const main = body?.closest('main');
    if (!wide || !body || !main) return;
    const measure = () => {
      if (body.offsetHeight === 0) return;
      const room = Math.floor(body.getBoundingClientRect().height) - (main.scrollHeight - main.clientHeight);
      const text = parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1;
      setLow(room < weeks * threeLines() * text && body.offsetWidth / 7 >= BESIDE * text);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const watch = new ResizeObserver(measure);
    watch.observe(main);
    watch.observe(body);
    return () => watch.disconnect();
  }, [weeks, wide]);
  return { rows, low: wide && low };
}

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
export const MonthView: React.FC<MonthViewProps> = ({ date, today, lessons, open, hasHours, busyToday, canMark, wide, onOpenDay }) => {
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
      const full = dayFullness({ taken, open: free, works: hasHours(day) });
      // Today's times that are over don't make it full: that is said without a color.
      const noneLeft = day === today && full?.level === 'full' && !busyToday;
      return [
        day,
        { count, cancelled, done: of('done'), noShow: of('no_show'), toMark: canMark ? of('mark') : 0, free, noneLeft, fullness: noneLeft ? null : full },
      ] as const;
    })
  );
  const all = [...facts.values()];
  const anyBar = all.some((d) => d.fullness);
  const anyToMark = all.some((d) => d.toMark > 0);
  const empty = [...facts].every(([day, { count }]) => day.slice(0, 7) !== month || count === 0);

  const { rows, low } = useLowRows(weeks.length, wide);
  // From 1024px the weeks share the height by a grid. A table that isn't drawn
  // as one is no table to a screen reader without its roles.
  const line = wide ? 'grid grid-cols-7' : '';

  return (
    <>
      <div className={`page-card px-[5px] pb-1 lg:px-[13px] ${wide ? 'flex flex-[1_0_auto] flex-col lg:pb-2' : ''}`}>
        <table role="table" aria-label={monthName(date)} className={wide ? 'flex flex-[1_0_auto] flex-col' : 'w-full table-fixed border-separate border-spacing-0'}>
          <thead role="rowgroup" className={wide ? 'block' : ''}>
            <tr role="row" className={line}>
              {DAYS.map((name) => (
                <th key={name} role="columnheader" scope="col" className={`border-b border-edge p-0 font-semibold text-tx-primary ${wide ? 'flex min-h-[41px] items-center pl-3 pt-1.5 text-left text-sm' : 'h-[38px] text-center text-[13px]'}`}>
                  <span aria-hidden="true">{name.slice(0, wide ? 3 : 1)}</span>
                  <span className="sr-only">{name}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={rows} role="rowgroup" data-form={wide ? (low ? 'two-lines' : 'three-lines') : undefined} className={wide ? 'grid flex-[1_0_auto] auto-rows-fr' : ''}>
            {weeks.map((week, row) => (
              <tr key={week[0]} role="row" className={line}>
                {week.map((day) => {
                  const { count, cancelled, done, noShow, toMark, free, noneLeft, fullness } = facts.get(day)!;
                  const isToday = day === today;
                  const quiet = day < today || day.slice(0, 7) !== month;
                  const color = quiet ? 'text-tx-secondary' : 'text-tx-primary';
                  const words = `${count || 'No'} ${count === 1 ? 'lesson' : 'lessons'}`;
                  const ended = [done && `${done} completed`, noShow && `${noShow} no-show`].filter(Boolean).join(', ');
                  const label = [
                    `${longDay(day)}, ${day.slice(0, 4)}, ${words.toLowerCase()}${ended && `: ${ended}`}`,
                    cancelled && `${cancelled} cancelled, not counted`,
                    toMark && `${toMark} to mark`,
                    free ? `${fullness?.level === 'nearly' ? 'Nearly full, ' : ''}${free} open ${free === 1 ? 'time' : 'times'}` : noneLeft ? 'No open times left today' : fullness && 'Full, no open times',
                    'Open this day',
                  ].filter(Boolean).join('. ');
                  const number = wide && day > dates[7] && dayNumber(day) === 1 ? monthDay(day) : dayNumber(day);
                  return (
                    <td key={day} role="cell" className={`p-0 align-top ${wide ? 'flex min-w-0' : ''} ${row < weeks.length - 1 ? 'border-b border-edge' : ''} ${isToday ? 'bg-accent-soft/40' : ''}`}>
                      <button
                        type="button"
                        onClick={() => onOpenDay(day)}
                        aria-current={isToday ? 'date' : undefined}
                        aria-label={label}
                        className={`w-full transition-colors hover:bg-surface2 ${FOCUS} ${
                          low
                            ? 'grid grid-cols-[auto_minmax(0,1fr)] content-start items-start gap-x-1.5 pb-px pl-3 pr-3 pt-px text-left'
                            : wide
                              ? 'flex min-h-[6.125rem] flex-col items-start pb-px pl-3 pt-[3px] text-left xl:min-h-[5.625rem] xl:pt-[7px]'
                              : 'flex min-h-[63px] flex-col items-center py-[5px]'
                        }`}
                      >
                        <span data-line className={`flex h-7 shrink-0 items-center font-semibold ${wide ? 'text-sm' : 'text-[15px]'} ${isToday ? '' : color}`}>
                          {isToday ? (
                            // text-surface, not white: in dark mode the school color is light.
                            <span className={`flex items-center justify-center rounded-full bg-primary text-surface ${wide ? '-ml-1.5 h-7 w-7' : 'h-[28px] w-[28px]'}`}>{number}</span>
                          ) : number}
                        </span>
                        {wide ? (
                          <>
                            <span data-line className={`shrink-0 leading-5 ${low ? 'order-1 col-span-2' : 'xl:leading-6'} ${count === 0 ? 'text-sm text-tx-secondary' : `text-[15px] ${color} ${quiet ? '' : 'font-medium'}`}`}>{words}</span>
                            {/* Low: beside the number. Only today can have both, one above the other when they don't fit
                                in one line; its room is there before the open times are, so nothing moves. */}
                            <span
                              className={`flex min-w-0 items-center gap-x-2 text-[13px] leading-[18px] ${
                                low ? `flex-wrap-reverse justify-end ${isToday && toMark > 0 ? 'min-h-[36px] content-start' : 'min-h-7'}` : 'min-h-[18px] flex-wrap'
                              }`}
                            >
                              {toMark > 0 && <span data-line className={`rounded-full bg-status-warning-bg px-2 font-medium text-status-warning-text ${low ? '' : 'py-px'}`}>{toMark} to mark</span>}
                              {noneLeft && <span data-line className="text-tx-secondary">None left</span>}
                              {fullness && <span data-line className={`font-semibold ${LEVELS[fullness.level].text}`}>{free ? `${free} open` : 'Full'}</span>}
                            </span>
                          </>
                        ) : (
                          <span data-line className="flex h-[18px] items-center gap-1 text-[13px] text-tx-secondary">
                            {count > 0 && count}
                            {toMark > 0 && <Dot />}
                          </span>
                        )}
                        <span className={`h-[5px] shrink-0 ${low ? 'order-1 col-span-2 mt-0.5' : wide ? 'mr-3 mt-[3px] self-stretch' : 'mt-0.5 w-[30px]'}`}>{fullness && <Bar {...fullness} />}</span>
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
