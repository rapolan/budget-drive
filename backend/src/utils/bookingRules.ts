/**
 * The rules that both the search for open times and the booking check use
 * (docs/ARCHITECTURE.md §106). Each rule is written once, here, so a time is
 * never offered that the check would refuse. Pure functions, no database.
 */

import { formatInTenantZone } from './tenantTime';

/** The most lessons one student can be booked at once (docs/ARCHITECTURE.md §128). */
export const MOST_LESSONS_AT_ONCE = 10;

/** SQL: a lesson that holds its time. */
export const HOLDS_ITS_TIME_SQL = `status NOT IN ('cancelled', 'no_show')`;

/** The same rule for a lesson already read. */
export const holdsItsTime = (status: string): boolean => status !== 'cancelled' && status !== 'no_show';

/** "09:30" or "09:30:00" to minutes since midnight. */
export const timeToMinutes = (time: string): number => {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
};

/** A proposed lesson on the school's clock. Times are HH:MM:SS, as Postgres prints them. */
export interface BookingWindow {
  start: string;
  end: string;
  /** Another lesson may not end after this and up to `start`. */
  bufferStart: string;
  /** Another lesson may not start from `end` and before this. */
  bufferEnd: string;
}

export function bookingWindow(start: Date, end: Date, bufferMinutes: number, timezone: string): BookingWindow {
  const clock = (instant: number) => formatInTenantZone(new Date(instant), timezone, 'HH:mm:ss');
  const buffer = bufferMinutes * 60_000;
  return {
    start: clock(start.getTime()),
    end: clock(end.getTime()),
    bufferStart: clock(start.getTime() - buffer),
    bufferEnd: clock(end.getTime() + buffer),
  };
}

/** A real instant against the real clock, so no timezone can be wrong. */
export const hasStarted = (start: Date): boolean => start.getTime() <= Date.now();

interface TimeSpan {
  start_time: string;
  end_time: string;
}

/** The first of these approved time-offs (all on the lesson's day) that covers the lesson. */
export function blockingTimeOff<T extends { start_time: string | null; end_time: string | null }>(
  timeOffToday: T[],
  window: BookingWindow
): T | undefined {
  const [start, end] = [timeToMinutes(window.start), timeToMinutes(window.end)];
  return timeOffToday.find(
    (t) => !t.start_time || !t.end_time || (start < timeToMinutes(t.end_time) && end > timeToMinutes(t.start_time))
  );
}

/** The first of the instructor's lessons that day that is closer than the school's buffer. */
export function lessonInsideBuffer<T extends TimeSpan>(
  instructorLessonsToday: T[],
  window: BookingWindow,
  allowBackToBackLessons: boolean
): T | undefined {
  if (allowBackToBackLessons) return undefined;
  return instructorLessonsToday.find(
    (l) =>
      (l.end_time > window.bufferStart && l.end_time <= window.start) ||
      (l.start_time >= window.end && l.start_time < window.bufferEnd)
  );
}

/**
 * The instructor's most lessons that day: from the hours block that contains
 * the lesson (the tightest, if blocks overlap), else the school's default.
 */
export function dailyMaximum<T extends TimeSpan & { max_students?: number | null }>(
  blocksAroundLesson: T[],
  schoolDefault: number
): number {
  // Latest start first, then earliest end.
  const isTighter = (a: T, b: T) =>
    a.start_time > b.start_time || (a.start_time === b.start_time && a.end_time < b.end_time);
  const tightest = blocksAroundLesson.reduce<T | null>((best, block) => (!best || isTighter(block, best) ? block : best), null);
  return tightest?.max_students ?? schoolDefault;
}

/** Whether a lesson of this instructor on that day (YYYY-MM-DD) and time would get a car. */
export type HasCar = (instructorId: string, date: string, window: BookingWindow) => boolean;

/** A car that is in use (status 'active'). */
export interface Car {
  id: string;
  ownership_type: string;
  owner_instructor_id: string | null;
}

/**
 * The cars a lesson of this instructor may get, the first free one wins (§118):
 * their own if they have one, else the school's. `keep` is the car of a lesson
 * that is moved and stays with its instructor: it comes first while it is in
 * use. None at all means the lesson goes without a car.
 */
export function carsFor(activeCars: Car[], instructorId: string, keep?: string | null): string[] {
  const own = activeCars.filter((car) => car.ownership_type === 'instructor_owned' && car.owner_instructor_id === instructorId);
  const usual = own.length > 0 ? own : activeCars.filter((car) => car.ownership_type === 'school_owned');
  const kept = activeCars.filter((car) => car.id === keep);
  return [...new Set([...kept, ...usual].map((car) => car.id))];
}

/** Whether this lesson has its car out during the proposed one. End to start is fine. */
export const carIsOut = (lesson: TimeSpan, { start, end }: BookingWindow): boolean =>
  (lesson.start_time <= start && lesson.end_time > start) ||
  (lesson.start_time < end && lesson.end_time >= end) ||
  (lesson.start_time >= start && lesson.end_time <= end);
