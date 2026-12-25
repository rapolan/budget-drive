import type { Lesson, TenantSettings } from '@/types';
import type { MarkAction } from '@/hooks/useLessonStatusActions';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import { formatMoney } from './moneyFormat';
import { toDateOnlyString } from './timeFormat';

/**
 * Home's day, worked out from school wall-clock strings only (docs/ARCHITECTURE.md
 * §104): no Date object, so no browser zone or daylight-saving change can move
 * a lesson.
 */

const DAY_MINUTES = 24 * 60;
/** Never drawn narrower than this, so a 15-minute lesson can still be read and pressed. */
const MIN_DRAWN_MINUTES = 60;
const FIRST_HOUR = 8;
const LAST_HOUR = 17;

/** "HH:MM" or "HH:MM:SS" to minutes since midnight. */
export function toMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function span(lesson: Pick<Lesson, 'startTime' | 'endTime'>) {
  const start = toMinutes(lesson.startTime);
  const end = toMinutes(lesson.endTime);
  // 00:00 as an end is midnight at the end of the day.
  return { start, end: end > start ? end : DAY_MINUTES };
}

export type LessonState = 'done' | 'mark' | 'now' | 'upcoming' | 'cancelled' | 'no_show';

export const STATE_WORDS: Record<LessonState, string> = {
  done: 'Done',
  mark: 'Mark this',
  now: 'Now',
  upcoming: 'Upcoming',
  cancelled: 'Cancelled',
  no_show: 'No-show',
};

/** "Mark this" is an instruction, and a viewer can't follow it. */
export const stateWord = (state: LessonState, canMark: boolean): string =>
  state === 'mark' && !canMark ? 'To mark' : STATE_WORDS[state];

/**
 * One of today's lessons at a school time. "Done" is only ever the recorded
 * status, never the clock: a lesson that ended without being marked is "mark".
 */
export function lessonState(lesson: Pick<Lesson, 'status' | 'startTime' | 'endTime'>, time: string): LessonState {
  if (lesson.status === 'completed') return 'done';
  if (lesson.status !== 'scheduled') return lesson.status;
  const { start, end } = span(lesson);
  const now = toMinutes(time);
  if (end <= now) return 'mark';
  return start <= now ? 'now' : 'upcoming';
}

/** One lesson as Home shows it, names and state filled in. */
export interface HomeLesson {
  lesson: Lesson;
  student: string;
  instructor: string;
  state: LessonState;
}

interface Placed {
  row: number;
  lane: number;
  start: number;
  end: number;
  /** Where it is drawn: the real times, widened when the lesson is short. */
  drawStart: number;
  drawEnd: number;
}

export type GridBlock = HomeLesson & Placed;

/** A time that can still be booked, school wall-clock HH:MM. */
export interface OpenBlock {
  instructorId: string;
  start: string;
  end: string;
}
export type GridOpen = { open: OpenBlock; instructor: string } & Placed;

export interface DayLayout {
  fromHour: number;
  toHour: number;
  rows: { instructorId: string; name: string; lanes: number }[];
  /** In time order, for the keyboard and screen readers. */
  blocks: GridBlock[];
  /** Times to book, in time order. Only where the page asks for them (§105). */
  openings: GridOpen[];
}

const isClosed = (state: LessonState) => state === 'cancelled' || state === 'no_show';

export const byTime = (a: HomeLesson, b: HomeLesson) =>
  a.lesson.startTime.localeCompare(b.lesson.startTime) ||
  a.instructor.localeCompare(b.instructor) ||
  a.student.localeCompare(b.student);

export interface DayGroups {
  now: HomeLesson[];
  /** Every lesson that starts first of those still to come. */
  next: HomeLesson[];
  later: HomeLesson[];
  /** Done, not marked, no-show or cancelled, whatever the hour. */
  earlier: HomeLesson[];
}

/** Home on a phone: each lesson of today in exactly one group, in time order. */
export function groupDay(lessons: HomeLesson[]): DayGroups {
  const groups: DayGroups = { now: [], next: [], later: [], earlier: [] };
  for (const item of [...lessons].sort(byTime)) {
    const first = groups.next[0];
    if (item.state === 'now') groups.now.push(item);
    else if (item.state !== 'upcoming') groups.earlier.push(item);
    else if (!first || span(first.lesson).start === span(item.lesson).start) groups.next.push(item);
    else groups.later.push(item);
  }
  return groups;
}

/** How much of the time has passed, 0 to 1, for lessons that all end at the same minute; else null. */
export function sharedProgress(lessons: HomeLesson[], time: string): number | null {
  const spans = lessons.map((l) => span(l.lesson));
  if (spans.length === 0 || spans.some(({ end }) => end !== spans[0].end)) return null;
  const start = Math.min(...spans.map((s) => s.start));
  return Math.min(1, Math.max(0, (toMinutes(time) - start) / (spans[0].end - start)));
}

/**
 * One row per instructor; lessons that would touch go on separate lanes of it.
 * `instructors` get a row even without a lesson; `open` times go where there is room.
 */
export function layoutDay(
  lessons: HomeLesson[],
  { instructors = [], open = [] }: { instructors?: { id: string; name: string }[]; open?: OpenBlock[] } = {}
): DayLayout {
  const names = new Map([
    ...instructors.map(({ id, name }) => [id, name] as const),
    ...lessons.map((l) => [l.lesson.instructorId, l.instructor] as const),
  ]);
  const rows = [...names]
    .map(([instructorId, name]) => ({ instructorId, name, lanes: 0 }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.instructorId.localeCompare(b.instructorId));

  const blocks: GridBlock[] = [];
  const openings: GridOpen[] = [];
  const place = (row: number, times: Pick<Lesson, 'startTime' | 'endTime'>): Placed => {
    const { start, end } = span(times);
    const drawStart = Math.min(start, DAY_MINUTES - MIN_DRAWN_MINUTES);
    const drawEnd = Math.max(end, drawStart + MIN_DRAWN_MINUTES);
    const taken = (lane: number) =>
      [...blocks, ...openings].some((b) => b.row === row && b.lane === lane && b.drawStart < drawEnd && drawStart < b.drawEnd);
    let lane = 0;
    while (taken(lane)) lane += 1;
    rows[row].lanes = Math.max(rows[row].lanes, lane + 1);
    return { row, lane, start, end, drawStart, drawEnd };
  };
  rows.forEach((row, rowIndex) => {
    lessons
      .filter((l) => l.lesson.instructorId === row.instructorId)
      // Cancelled and no-show lessons take the lanes that are left, so the
      // lesson booked in their place keeps the first one.
      .sort((a, b) => Number(isClosed(a.state)) - Number(isClosed(b.state)) || byTime(a, b))
      .forEach((l) => blocks.push({ ...l, ...place(rowIndex, l.lesson) }));
    open
      .filter((o) => o.instructorId === row.instructorId)
      .forEach((o) => openings.push({ open: o, instructor: row.name, ...place(rowIndex, { startTime: o.start, endTime: o.end }) }));
    row.lanes = Math.max(row.lanes, 1);
  });
  const all = [...blocks, ...openings];

  return {
    fromHour: Math.min(FIRST_HOUR, ...all.map((b) => Math.floor(b.drawStart / 60))),
    toHour: Math.max(LAST_HOUR, ...all.map((b) => Math.ceil(b.drawEnd / 60))),
    rows,
    blocks: blocks.sort(byTime),
    openings: openings.sort((a, b) => a.start - b.start || a.row - b.row),
  };
}

/** "8 AM", "12 PM". */
export const hourLabel = (hour: number): string => `${hour % 12 || 12} ${hour % 24 < 12 ? 'AM' : 'PM'}`;

/** "8:00", for use under an hour heading that already says AM or PM. */
export const shortTime = (time: string): string => {
  const [h, m] = time.split(':');
  return `${Number(h) % 12 || 12}:${m}`;
};

/** What marking a lesson can cost the student - lessonService's own rules (§71, §91). */
export function feeNote(
  action: MarkAction,
  lesson: { date: Date | string; startTime: string },
  clock: SchoolClock,
  settings: Pick<TenantSettings, 'cancellationFeeAmount' | 'cancellationFeeWindowHours'> | null | undefined
): string | null {
  const amount = Number(settings?.cancellationFeeAmount ?? 0);
  if (!(amount > 0)) return null;
  if (action === 'noShow') return `This adds a ${formatMoney(amount)} no-show fee for the student.`;
  if (action !== 'cancel' || !clock.today) return null;

  // Only a lesson that has not started can be cancelled late.
  const hours = Number(settings?.cancellationFeeWindowHours ?? 0);
  const date = toDateOnlyString(lesson.date);
  const ahead = date > clock.today || (date === clock.today && toMinutes(lesson.startTime) >= toMinutes(clock.time));
  if (!ahead || !(hours > 0)) return null;
  return `If the lesson starts within ${hours === 1 ? '1 hour' : `${hours} hours`}, this adds a ${formatMoney(amount)} late-cancellation fee for the student.`;
}
