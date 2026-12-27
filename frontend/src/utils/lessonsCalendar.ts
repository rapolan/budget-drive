import type { InstructorTimeOff, Lesson, TimeSlot } from '@/types';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import { addCalendarDays, daysBetween, format12Hour, getMonthBoundaries, parseLocalDate, toDateOnlyString } from './timeFormat';
import { lessonState, span, toMinutes, type LessonState } from './homeDay';

/**
 * The Lessons calendar's dates and rules (docs/ARCHITECTURE.md §105). Dates are
 * YYYY-MM-DD strings that began as the school's own today, never the browser's.
 */

export type CalendarView = 'day' | 'week' | 'month' | 'list';

const VIEWS: Record<string, CalendarView> = {
  day: 'day',
  week: 'week',
  month: 'month',
  list: 'list',
  // What this page saved before §105.
  table: 'list',
  cards: 'list',
  calendar: 'month',
  weekly: 'week',
};
export const savedView = (saved: string): CalendarView => VIEWS[saved] ?? 'week';

export interface DateRange {
  start: string;
  end: string;
}
export const covers = (outer: DateRange, inner: DateRange) => outer.start <= inner.start && outer.end >= inner.end;

const A_SUNDAY = '2023-01-01';
/** 0 is Sunday. */
export const weekday = (date: string): number => ((daysBetween(A_SUNDAY, date) % 7) + 7) % 7;

/**
 * The one week rule: Sunday to Saturday, for any day of it. For today it is
 * tenantNow.weekStart to weekEnd, which the server works out by the same rule.
 */
export function weekOf(date: string): DateRange {
  const start = addCalendarDays(date, -weekday(date));
  return { start, end: addCalendarDays(start, 6) };
}
export const monthOf = (date: string): DateRange => getMonthBoundaries(date, 0);
/** The whole weeks a month is on: 4 to 6, from a Sunday to a Saturday. */
export function monthSheet(date: string): DateRange {
  const { start, end } = monthOf(date);
  return { start: weekOf(start).start, end: weekOf(end).end };
}
export const datesOf = ({ start, end }: DateRange): string[] =>
  Array.from({ length: daysBetween(start, end) + 1 }, (_, i) => addCalendarDays(start, i));

const words = (date: string, options: Intl.DateTimeFormatOptions) => parseLocalDate(date).toLocaleDateString('en-US', options);
export const dayNumber = (date: string) => Number(date.slice(8));
export const shortWeekday = (date: string) => words(date, { weekday: 'short' });
/** "Thursday, January 14" */
export const longDay = (date: string) => words(date, { weekday: 'long', month: 'long', day: 'numeric' });
/** "Sunday, Jan 17" */
export const weekdayAndDay = (date: string) => words(date, { weekday: 'long', month: 'short', day: 'numeric' });
/** "Feb 1" */
export const monthDay = (date: string) => words(date, { month: 'short', day: 'numeric' });
export const monthName = (date: string) => words(date, { month: 'long', year: 'numeric' });

/** The year only when it isn't this one. */
const yearUnlessNow = (date: string, today: string) => (date.slice(0, 4) === today.slice(0, 4) ? '' : `, ${date.slice(0, 4)}`);
export const dayTitle = (date: string, today: string) =>
  words(date, { weekday: 'short', month: 'short', day: 'numeric' }) + yearUnlessNow(date, today);
export function weekTitle(first: string, last: string, today: string): string {
  const end = first.slice(0, 7) === last.slice(0, 7) ? String(dayNumber(last)) : monthDay(last);
  return `${monthDay(first)} to ${end}${yearUnlessNow(last, today)}`;
}

/** lessonState is about today; any other day is over, or still to come. */
export function stateOn(lesson: Pick<Lesson, 'status' | 'date' | 'startTime' | 'endTime'>, { today, time }: SchoolClock): LessonState {
  const date = toDateOnlyString(lesson.date);
  if (!today || date === today || lesson.status !== 'scheduled') return lessonState(lesson, time);
  return date < today ? 'mark' : 'upcoming';
}

/** Counts as a lesson of its day: cancelled and no-show ones don't. */
export const takesPlace = ({ status }: Pick<Lesson, 'status'>) => status === 'scheduled' || status === 'completed';

/** Scheduled, and not started yet at the school. */
export function canReschedule(lesson: Pick<Lesson, 'status' | 'date' | 'startTime'>, { today, time }: SchoolClock): boolean {
  if (lesson.status !== 'scheduled' || !today) return false;
  const date = toDateOnlyString(lesson.date);
  return date > today || (date === today && toMinutes(lesson.startTime) > toMinutes(time));
}

/** "Ava M." */
export function shortName(name: string): string {
  const parts = name.trim().split(/\s+/);
  return parts.length > 1 ? `${parts[0]} ${parts[parts.length - 1][0]}.` : parts[0];
}

const STREET = /\b(st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|cir|circle|way|pl|place|ter|terrace|pkwy|parkway|hwy|highway|apt|unit|suite|ste)\.?$/i;

/**
 * The city of "512 Third Ave, Chula Vista, CA 91910" or "..., Chula Vista, CA,
 * 91910". null whenever that isn't clear: no city is better than a wrong one.
 */
export function pickupCity(address: string | null | undefined): string | null {
  const parts = (address ?? '').split(',').map((p) => p.trim()).filter(Boolean);
  if (/^(usa?|united states)$/i.test(parts[parts.length - 1] ?? '')) parts.pop();
  if (/^\d{5}(-\d{4})?$/.test(parts[parts.length - 1] ?? '')) parts.pop();
  if (!/^([A-Z]{2}|California)(\s+\d{5}(-\d{4})?)?$/i.test(parts.pop() ?? '')) return null;
  const city = parts.pop() ?? '';
  return /^[\p{L}][\p{L} .'-]{1,39}$/u.test(city) && !STREET.test(city) ? city : null;
}

export interface OpenTime {
  instructorId: string;
  date: string;
  /** School wall-clock, HH:MM. */
  start: string;
  end: string;
}

/**
 * What find-slots answers, less the times nobody should be offered. The server
 * leaves these out itself (§106); this is a second guard, for example for a
 * time that starts while the page is open.
 */
export function bookableTimes(
  slots: Pick<TimeSlot, 'instructorId' | 'date' | 'startTimeLocal' | 'endTimeLocal'>[],
  { lessons, timeOff, buffer, range, clock }: {
    lessons: Pick<Lesson, 'instructorId' | 'date' | 'startTime' | 'endTime' | 'status'>[];
    timeOff: Pick<InstructorTimeOff, 'instructorId' | 'startDate' | 'endDate' | 'startTime' | 'endTime' | 'isApproved'>[];
    buffer: number;
    range: DateRange;
    clock: SchoolClock;
  }
): OpenTime[] {
  const { today, time } = clock;
  if (!today) return [];
  return slots
    .map((s) => ({ instructorId: s.instructorId, date: s.date, start: s.startTimeLocal, end: s.endTimeLocal }))
    .filter(({ instructorId, date, start, end }) => {
      if (date < range.start || date > range.end || date < today) return false;
      const { start: from, end: to } = span({ startTime: start, endTime: end });
      if (date === today && from <= toMinutes(time)) return false;
      const tooClose = lessons.some(
        (l) =>
          l.instructorId === instructorId &&
          toDateOnlyString(l.date) === date &&
          (l.status === 'scheduled' || l.status === 'completed') &&
          from < span(l).end + buffer &&
          to + buffer > span(l).start
      );
      const away = timeOff.some(
        (t) =>
          t.isApproved &&
          t.instructorId === instructorId &&
          toDateOnlyString(t.startDate) <= date &&
          toDateOnlyString(t.endDate) >= date &&
          (!t.startTime || !t.endTime || (from < toMinutes(t.endTime) && to > toMinutes(t.startTime)))
      );
      return !tooClose && !away;
    })
    .sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
}

export interface Fullness {
  level: 'open' | 'nearly' | 'full';
  /** Of the day's times, how many are taken: 0 to 1. */
  filled: number;
}

/**
 * How full a day is (docs/ARCHITECTURE.md §105), or null when there is nothing
 * certain to say. `open`: null when it isn't known, or the day is over.
 * `works`: someone shown has weekly hours that day.
 */
export function dayFullness({ taken, open, works }: { taken: number; open: number | null; works: boolean }): Fullness | null {
  if (open === null) return null;
  if (open > 0) return { level: open * 4 <= taken + open ? 'nearly' : 'open', filled: taken / (taken + open) };
  return taken > 0 && works ? { level: 'full', filled: 1 } : null;
}

/** "9:05 AM and 3:00 PM" */
export const timesInWords = (times: OpenTime[]) =>
  times.map((t) => format12Hour(t.start)).join(', ').replace(/, ([^,]*)$/, ' and $1');
