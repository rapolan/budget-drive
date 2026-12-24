import React, { useEffect, useRef, useState } from 'react';
import type { InstructorAvailability } from '@/types';
import type { HomeLesson } from '@/utils/homeDay';
import { datesOf, dayNumber, longDay, monthName, monthOf, weekday } from '@/utils/lessonsCalendar';
import { formatShortDate, toDateOnlyString } from '@/utils/timeFormat';

interface MonthViewProps {
  /** Any day of the month to show. */
  date: string;
  today: string;
  lessons: HomeLesson[];
  /** Whose names can be shown; the filter has already been applied. */
  instructors: { id: string; name: string }[];
  /** Weekly hours, so a day also names who works then. None for a viewer. */
  hours: InstructorAvailability[];
  onOpenDay: (date: string) => void;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const STATUSES = [
  ['scheduled', 'scheduled', 'bg-status-info-bg text-status-info-text'],
  ['completed', 'completed', 'bg-status-success-bg text-status-success-text'],
  ['cancelled', 'cancelled', 'bg-status-danger-bg text-status-danger-text'],
  ['no_show', 'no-show', 'bg-status-warning-bg text-status-warning-text'],
] as const;
const NAMES_SHOWN = 2;
const firstName = (name: string) => name.split(' ')[0];

/**
 * A month: how many lessons each day has and who is teaching (docs/ARCHITECTURE.md
 * §105). It has no count of open places: that was a guess, and Day and Week
 * show the real ones.
 */
export const MonthView: React.FC<MonthViewProps> = ({ date, today, lessons, instructors, hours, onOpenDay }) => {
  const dates = datesOf(monthOf(date));
  const cells: (string | null)[] = [...Array<null>(weekday(dates[0])).fill(null), ...dates];
  while (cells.length % 7) cells.push(null);
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));

  const factsOf = (day: string) => {
    const mine = lessons.filter((l) => toDateOnlyString(l.lesson.date) === day);
    const teaching = new Map(mine.map((l) => [l.lesson.instructorId, l.instructor]));
    for (const { id, name } of instructors) {
      if (hours.some((h) => h.instructorId === id && h.dayOfWeek === weekday(day) && h.isActive !== false)) teaching.set(id, name);
    }
    return {
      count: mine.filter((l) => l.state !== 'cancelled').length,
      statuses: STATUSES.map(([status, word, look]) => ({ n: mine.filter((l) => l.lesson.status === status).length, word, look })).filter((s) => s.n > 0),
      names: [...teaching.values()].sort((a, b) => a.localeCompare(b)),
    };
  };

  const [hovered, setHovered] = useState<{ day: string; rect: DOMRect } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const leave = () => {
    clearTimeout(timer.current);
    setHovered(null);
  };

  return (
    <div className="page-card p-1.5 lg:p-4">
      <table aria-label={monthName(date)} className="w-full table-fixed border-separate border-spacing-px lg:border-spacing-1">
        <thead>
          <tr>
            {DAYS.map((name) => (
              <th key={name} scope="col" className="pb-1.5 text-center text-[13px] font-medium text-tx-secondary">
                <span aria-hidden="true">{name.slice(0, 3)}</span>
                <span className="sr-only">{name}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week.find(Boolean)}>
              {week.map((day, i) => {
                if (!day) return <td key={i} />;
                const { count, statuses, names } = factsOf(day);
                const isToday = day === today;
                const lessonWords = `${count} ${count === 1 ? 'lesson' : 'lessons'}`;
                const detail = statuses.length > 0 ? `: ${statuses.map((s) => `${s.n} ${s.word}`).join(', ')}` : '';
                return (
                  <td key={i} className="p-0">
                    <button
                      type="button"
                      onClick={() => onOpenDay(day)}
                      onMouseEnter={(e) => {
                        const rect = e.currentTarget.getBoundingClientRect();
                        clearTimeout(timer.current);
                        if (statuses.length > 0) timer.current = setTimeout(() => setHovered({ day, rect }), 200);
                      }}
                      onMouseLeave={leave}
                      aria-current={isToday ? 'date' : undefined}
                      aria-label={`${longDay(day)}, ${lessonWords}${detail}.${names.length > 0 ? ` With ${names.join(', ')}.` : ''} Open this day`}
                      className={`flex h-14 w-full flex-col items-center gap-0.5 rounded-2xl px-1 pt-1.5 text-left transition-colors lg:h-[98px] lg:items-stretch lg:px-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                        isToday ? 'bg-accent-soft hover:brightness-95' : count > 0 ? 'bg-surface2 hover:bg-surface3' : 'hover:bg-surface2'
                      }`}
                    >
                      <span className="flex items-baseline justify-between gap-1 max-lg:flex-col max-lg:items-center max-lg:gap-0">
                        <span className={`text-sm font-semibold ${isToday ? 'text-primary' : 'text-tx-primary'}`}>
                          {dayNumber(day)}
                          {isToday && <span className="font-normal max-lg:hidden"> today</span>}
                        </span>
                        {count > 0 && (
                          <span className="text-[13px] text-tx-secondary">
                            {count}
                            <span className="max-lg:hidden">{count === 1 ? ' lesson' : ' lessons'}</span>
                          </span>
                        )}
                      </span>
                      <span className="block text-[13px] leading-[18px] text-tx-secondary max-lg:hidden">
                        {names.slice(0, NAMES_SHOWN).map((name) => <span key={name} className="block truncate">{firstName(name)}</span>)}
                        {names.length > NAMES_SHOWN && <span className="block">+{names.length - NAMES_SHOWN} more</span>}
                      </span>
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      {lessons.length === 0 && <p className="px-1 pt-2 text-sm text-tx-secondary">No lessons this month</p>}

      {hovered && (() => {
        const { statuses, names } = factsOf(hovered.day);
        const width = 220;
        const left = Math.max(8, Math.min(hovered.rect.left + hovered.rect.width / 2 - width / 2, window.innerWidth - width - 8));
        const above = window.innerHeight - hovered.rect.bottom < 160;
        return (
          // The button's own label says all of this.
          <div
            aria-hidden="true"
            className="pointer-events-none fixed z-40 rounded-2xl border border-edge bg-surface p-3.5 shadow-xl"
            style={{ left, width, ...(above ? { bottom: window.innerHeight - hovered.rect.top + 8 } : { top: hovered.rect.bottom + 8 }) }}
          >
            <p className="text-sm font-semibold text-tx-primary">{formatShortDate(hovered.day)}</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {statuses.map((s) => <span key={s.word} className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.look}`}>{s.n} {s.word}</span>)}
            </div>
            {names.length > 0 && <p className="mt-2 text-[13px] text-tx-secondary">{names.map(firstName).join(', ')}</p>}
          </div>
        );
      })()}
    </div>
  );
};
