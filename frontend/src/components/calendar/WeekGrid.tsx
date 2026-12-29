import React, { useEffect, useRef } from 'react';
import { AlertCircle, Check, Clock } from 'lucide-react';
import { MoreBelow, useMoreBelow } from '@/components/common/MoreBelow';
import { LOOK } from '@/components/home/lessonLook';
import { byTime, shortTime, stateWord, type HomeLesson, type LessonState } from '@/utils/homeDay';
import { dayNumber, longDay, shortName, shortWeekday, timesInWords, type OpenTime } from '@/utils/lessonsCalendar';
import { format12Hour, toDateOnlyString } from '@/utils/timeFormat';

interface WeekGridProps {
  /** What the table is called: "Lessons, Jan 10 to 16". */
  label: string;
  dates: string[];
  today: string;
  rows: { id: string; name: string }[];
  lessons: HomeLesson[];
  open: OpenTime[];
  canMark: boolean;
  onOpen: (lesson: HomeLesson) => void;
  onOpenDay: (date: string) => void;
  onBook: (time: OpenTime) => void;
}

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 focus-visible:ring-offset-surface';

/** What stands at the end of the line. Nothing means upcoming, as on Home's grid without color. */
const End: React.FC<{ state: LessonState; word: string }> = ({ state, word }) => {
  if (state === 'done') return <Check aria-hidden="true" className="ml-auto h-3.5 w-3.5 shrink-0" />;
  if (state === 'upcoming') return null;
  // A narrow column has room for the name or the word, so a sign stands in.
  const Sign = state === 'mark' ? AlertCircle : state === 'now' ? Clock : null;
  return (
    <>
      {Sign && <Sign aria-hidden="true" className="ml-auto h-3.5 w-3.5 shrink-0 xl:hidden" />}
      <span className={`ml-auto shrink-0 pl-1 text-xs ${Sign ? 'max-xl:hidden' : ''}`}>{state === 'mark' ? 'Mark' : word}</span>
    </>
  );
};

/**
 * A week, one row per instructor and one column per day (docs/ARCHITECTURE.md
 * §105). A real table, so a screen reader can say whose day a lesson is in. The
 * card goes to the bottom of the page and scrolls inside itself: that keeps the
 * headings and names in view (§131).
 */
export const WeekGrid: React.FC<WeekGridProps> = ({ label, dates, today, rows, lessons, open, canMark, onOpen, onOpenDay, onBook }) => {
  const todayRef = useRef<HTMLTableCellElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const more = useMoreBelow(scrollRef);
  const firstDate = dates[0];
  useEffect(() => {
    todayRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [firstDate]);

  const on = (date: string) => lessons.filter((l) => toDateOnlyString(l.lesson.date) === date);
  const tint = (date: string) => (date === today ? 'bg-accent-soft/40' : '');

  return (
    <div className="page-card flex flex-1 flex-col overflow-hidden pb-2.5 pl-3.5 pr-3.5">
      <div className="relative flex min-h-[320px] flex-[1_1_0px] flex-col">
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto overscroll-x-contain [scroll-padding:40px_0_0_116px]">
          <table aria-label={label} className="h-full w-full table-fixed border-separate border-spacing-0" style={{ minWidth: 116 + dates.length * 118 }}>
            <thead>
              <tr>
                <th scope="col" className="sticky left-0 top-0 z-20 w-[114px] border-b border-edge bg-surface">
                  <span className="sr-only">Instructor</span>
                </th>
                {dates.map((date) => {
                  const isToday = date === today;
                  const count = on(date).filter((l) => l.state !== 'cancelled').length;
                  const name = `${shortWeekday(date)} ${dayNumber(date)}`;
                  return (
                    <th key={date} ref={isToday ? todayRef : undefined} scope="col" aria-current={isToday ? 'date' : undefined} className="sticky top-0 z-10 border-b border-edge bg-surface p-0 text-left font-normal">
                      <button
                        type="button"
                        onClick={() => onOpenDay(date)}
                        aria-label={`${name}${isToday ? ', today' : ''}, ${count} ${count === 1 ? 'lesson' : 'lessons'} shown, not counting cancelled. Open this day`}
                        title="Lessons shown, not counting cancelled"
                        className={`flex h-11 w-full items-center justify-between rounded-t-xl px-1.5 text-sm hover:underline ${FOCUS} focus-visible:ring-inset ${tint(date)}`}
                      >
                        <span className={isToday ? 'text-primary' : 'text-tx-primary'}>
                          <span className="font-semibold">{name}</span>
                          {isToday && ' today'}
                        </span>
                        <span className="text-tx-secondary">{count}</span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => {
                const line = i < rows.length - 1 ? 'border-b border-edge' : '';
                return (
                  <tr key={row.id}>
                    <th scope="row" className={`sticky left-0 z-10 bg-surface pl-1 pr-2 pt-2.5 text-left align-top text-sm font-semibold leading-tight text-tx-primary ${line}`}>
                      <span className="break-words">{row.name}</span>
                    </th>
                    {dates.map((date) => {
                      const mine = on(date).filter((l) => l.lesson.instructorId === row.id).sort(byTime);
                      const free = open.filter((o) => o.instructorId === row.id && o.date === date);
                      const day = longDay(date);
                      return (
                        <td key={date} className={`h-[60px] px-1 py-1 align-top ${line} ${tint(date)}`}>
                          {mine.length > 0 && (
                            <ul className="space-y-0.5">
                              {mine.map((item) => {
                                const { lesson, student, instructor, state } = item;
                                const word = stateWord(state, canMark);
                                return (
                                  <li key={lesson.id}>
                                    <button
                                      type="button"
                                      onClick={() => onOpen(item)}
                                      data-state={state}
                                      data-lesson={lesson.id}
                                      title={student}
                                      aria-label={`${student}, ${format12Hour(lesson.startTime)} to ${format12Hour(lesson.endTime)}, ${day}, with ${instructor}, ${word.toLowerCase()}`}
                                      className={`flex h-[26px] w-full items-center rounded-lg border px-1.5 text-left text-[13px] xl:px-2 transition hover:brightness-95 ${FOCUS} ${LOOK[state]} ${state === 'done' ? '!text-tx-secondary' : ''}`}
                                    >
                                      <span className="w-[41px] shrink-0 font-semibold max-xl:w-[38px] max-xl:tracking-tight">{shortTime(lesson.startTime)}</span>
                                      <span className="min-w-0 truncate">{shortName(student)}</span>
                                      <End state={state} word={word} />
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                          {free.length > 0 && (
                            <button
                              type="button"
                              onClick={() => (free.length === 1 ? onBook(free[0]) : onOpenDay(date))}
                              aria-label={`${free.length} open ${free.length === 1 ? 'time' : 'times'} for ${row.name} on ${day}: ${timesInWords(free)}. ${free.length === 1 ? 'Book it' : 'Open this day'}`}
                              className={`flex h-[26px] w-full items-center rounded-lg border border-dashed border-primary/60 px-2 text-[13px] font-semibold text-primary hover:bg-accent-soft ${mine.length > 0 ? 'mt-0.5' : ''} ${FOCUS}`}
                            >
                              <span aria-hidden="true" className="mr-1">+</span>
                              <span>{free.length} open</span>
                            </button>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {more && <MoreBelow />}
      </div>
      {lessons.length === 0 && <p className="shrink-0 border-t border-edge px-1 pb-1 pt-3 text-sm text-tx-secondary">No lessons this week</p>}
    </div>
  );
};
