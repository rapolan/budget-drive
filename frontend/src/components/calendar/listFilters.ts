import type { Lesson } from '@/types';
import { monthOf, weekOf, type DateRange } from '@/utils/lessonsCalendar';

export type DateChoice = 'any' | 'today' | 'week' | 'month' | 'custom';
export type StatusChoice = 'any' | Lesson['status'];

/** What Custom's two dates and the search box hold; '' is empty. */
export interface Typed {
  search: string;
  from: string;
  to: string;
}
export interface ListFilters {
  /** In the boxes now. */
  typed: Typed;
  /** What the list is searched with: the same, once the typing stops. */
  settled: Typed;
  dates: DateChoice;
  status: StatusChoice;
  page: number;
}

const NOTHING: Typed = { search: '', from: '', to: '' };
export const NO_FILTERS: ListFilters = { typed: NOTHING, settled: NOTHING, dates: 'any', status: 'any', page: 1 };

export const DATE_CHOICES: [DateChoice, string][] = [
  ['any', 'Any date'], ['today', 'Today'], ['week', 'This week'], ['month', 'This month'], ['custom', 'Custom'],
];
export const STATUS_CHOICES: [StatusChoice, string][] = [
  ['any', 'Any status'], ['scheduled', 'Scheduled'], ['completed', 'Completed'], ['cancelled', 'Cancelled'], ['no_show', 'No-show'],
];

/** The days a choice means on the school's `today`; '' is no limit. */
export function daysOf({ dates, settled }: ListFilters, today: string): DateRange {
  if (dates === 'today') return { start: today, end: today };
  if (dates === 'week') return weekOf(today);
  if (dates === 'month') return monthOf(today);
  return dates === 'custom' ? { start: settled.from, end: settled.to } : { start: '', end: '' };
}

/** A browser gives "0002-01-01" after the first digit of a year. */
const halfTyped = (date: string) => date !== '' && date < '1900-01-01';
export const wrongWayRound = ({ from, to }: Typed) => Boolean(from && to && !halfTyped(from) && !halfTyped(to) && from > to);

/** What the boxes ask for, or null while that can't be searched. */
export function readyToSearch(typed: Typed): Typed | null {
  if (halfTyped(typed.from) || halfTyped(typed.to) || wrongWayRound(typed)) return null;
  return { ...typed, search: typed.search.trim().replace(/\s+/g, ' ') };
}
export const sameTyped = (a: Typed, b: Typed) => a.search === b.search && a.from === b.from && a.to === b.to;
