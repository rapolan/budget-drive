import type { Lesson, RankedTimeSlot } from '@/types';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import { olderKind } from './lessonKind';
import { addCalendarDays, toDateOnlyString } from './timeFormat';
import { monthDay, weekOf, type DateRange } from './lessonsCalendar';

/**
 * The rules of the booking form (docs/ARCHITECTURE.md §117). Dates and times are
 * the school's own, as the server sent them; the browser's clock plays no part.
 */

/** One start time of one day. */
export interface StartTime {
  date: string;
  /** HH:MM */
  start: string;
  /** Everyone who is free then, in the server's order: the first is the closest. */
  options: RankedTimeSlot[];
}

/** One start time of one instructor: what the server refused (§118). */
export const slotKey = (date: string, start: string, instructorId: string) => `${date} ${start} ${instructorId}`;

/** By day and then by time; each time once, whoever is free. Without what was refused. */
export function startTimes(slots: RankedTimeSlot[], { today, time }: SchoolClock, refused: string[] = []): StartTime[] {
  const found = new Map<string, StartTime>();
  for (const slot of slots) {
    const { date, startTimeLocal: start } = slot;
    if (refused.includes(slotKey(date, start, slot.instructorId))) continue;
    // The server leaves these out; this is for a time that starts while the form is open.
    if (today && (date < today || (date === today && start <= time))) continue;
    const key = `${date} ${start}`;
    const at = found.get(key) ?? { date, start, options: [] };
    if (!at.options.some((o) => o.instructorId === slot.instructorId)) at.options.push(slot);
    found.set(key, at);
  }
  return [...found.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, at]) => at);
}

export const PARTS = ['Morning', 'Afternoon', 'Evening'] as const;
export type PartOfDay = (typeof PARTS)[number];
/** The server's own limits (filterByTimePreference), with nothing left out before 6:00 and from 21:00. */
export const partOfDay = (start: string): PartOfDay => (start < '12:00' ? 'Morning' : start < '17:00' ? 'Afternoon' : 'Evening');

/** The part of a week that can still be booked; null once it is all over. */
export function stillToCome(week: DateRange, today: string): DateRange | null {
  if (week.end < today) return null;
  return { start: week.start < today ? today : week.start, end: week.end };
}

/** Two weeks from a day, up to the end of the last one: whole weeks, so that no day looks empty that wasn't asked for. */
export const firstLook = (from: string, today: string): DateRange => {
  const { start } = weekOf(from);
  return { start: start < today ? today : start, end: weekOf(addCalendarDays(from, 13)).end };
};
/** Eight weeks: far, and still well below the 180 days the server searches at once. */
export const nextLook = (after: string): DateRange => ({ start: addCalendarDays(after, 1), end: addCalendarDays(after, 56) });

const nearness = ({ instructorZip, proximityScore }: RankedTimeSlot): string =>
  !instructorZip ? 'Distance not known' : proximityScore >= 70 ? 'Nearby' : proximityScore >= 50 ? 'A bit further' : 'Far';

/**
 * How far someone comes from, in words, from the server's own score. "Closest"
 * only for a score nobody else has: with two alike, neither is.
 */
export function distanceWords(slot: RankedTimeSlot, options: RankedTimeSlot[]): string {
  const others = options.filter((o) => o !== slot);
  const closest = Boolean(slot.instructorZip) && others.length > 0 && others.every((o) => o.proximityScore < slot.proximityScore);
  const words = closest ? 'Closest' : nearness(slot);
  return slot.outsideServiceArea ? `${words}, outside usual area` : words;
}

/** Nothing for a time clicked on the calendar: nobody has worked out how far that is. */
export const howFar = (slot: RankedTimeSlot, options: RankedTimeSlot[]) => (slot.proximityScore > 0 ? distanceWords(slot, options) : undefined);

/** Plain days: one that expires on the day of the lesson is still good for it. */
export function permitWarning(expires: Date | string | null | undefined, lessonDate: string, today: string, lesson = 'this lesson'): { bold: string; rest: string } | null {
  if (!expires) return null;
  const day = toDateOnlyString(expires);
  if (day >= lessonDate) return null;
  const words = monthDay(day) + (day.slice(0, 4) === today.slice(0, 4) ? '' : `, ${day.slice(0, 4)}`);
  return day < today ? { bold: `Permit expired ${words}`, rest: '' } : { bold: `Permit expires ${words}`, rest: `, before ${lesson}` };
}

export const LENGTHS = [60, 90, 120];
const isHalfHours = (minutes: number) => minutes % 30 === 0;
/** "1 hour", "1.5 hours", "75 minutes" */
export const lengthWords = (minutes: number): string =>
  !isHalfHours(minutes) ? `${minutes} minutes` : minutes === 60 ? '1 hour' : `${minutes / 60} hours`;

/** "2-hour drive"; an older lesson of another kind: "75-minute classroom lesson", "1.5-hour road test prep" */
export function lessonWords(minutes: number, kind: Lesson['lessonType']): string {
  const long = isHalfHours(minutes) ? `${minutes / 60}-hour` : `${minutes}-minute`;
  return `${long} ${kind === 'classroom' ? 'classroom lesson' : olderKind(kind)?.toLowerCase() ?? 'drive'}`;
}

/** "Tue and Thu", "Tue, Wed and Thu" */
export const listed = (words: string[]) => [words.slice(0, -1).join(', '), ...words.slice(-1)].filter(Boolean).join(' and ');

/** "342 Test Ave, National City": enough to know the place by. */
export const shortAddress = (address: string): string => address.replace(/,\s*(?:[A-Z]{2}|California),?\s*\d{5}(?:-\d{4})?\s*$/, '');

/**
 * What to ask the people search for. It looks for the letters as they are saved,
 * and phone numbers are saved as "(619) 555-0100": one typed any other way is
 * written like that first. A whole number is found by its last four, which are
 * together however it was saved; `phone` is then what the answers must have.
 */
export function studentSearch(text: string): { term: string; phone: string | null } {
  const term = text.trim();
  const digits = term.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
  if (/[^\d\s()+.-]/.test(term) || digits.length < 2) return { term, phone: null };
  if (digits.length === 10) return { term: digits.slice(-4), phone: digits };
  if (digits.length <= 4) return { term: digits, phone: null };
  if (digits.length === 7) return { term: `${digits.slice(0, 3)}-${digits.slice(3)}`, phone: null };
  const rest = digits.slice(3, 6) + (digits.length > 6 ? `-${digits.slice(6)}` : '');
  return { term: `(${digits.slice(0, 3)}) ${rest}`, phone: null };
}
