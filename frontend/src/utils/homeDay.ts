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

function span(lesson: Pick<Lesson, 'startTime' | 'endTime'>) {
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

export interface GridBlock extends HomeLesson {
  row: number;
  lane: number;
  start: number;
  end: number;
  /** Where it is drawn: the real times, widened when the lesson is short. */
  drawStart: number;
  drawEnd: number;
}

export interface DayLayout {
  fromHour: number;
  toHour: number;
  rows: { instructorId: string; name: string; lanes: number }[];
  /** In time order, for the keyboard and screen readers. */
  blocks: GridBlock[];
}

const isClosed = (state: LessonState) => state === 'cancelled' || state === 'no_show';

export const byTime = (a: HomeLesson, b: HomeLesson) =>
  a.lesson.startTime.localeCompare(b.lesson.startTime) ||
  a.instructor.localeCompare(b.instructor) ||
  a.student.localeCompare(b.student);

/** One row per instructor; lessons that would touch go on separate lanes of it. */
export function layoutDay(lessons: HomeLesson[]): DayLayout {
  const names = new Map(lessons.map((l) => [l.lesson.instructorId, l.instructor]));
  const rows = [...names]
    .map(([instructorId, name]) => ({ instructorId, name, lanes: 0 }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.instructorId.localeCompare(b.instructorId));

  const blocks: GridBlock[] = [];
  rows.forEach((row, rowIndex) => {
    lessons
      .filter((l) => l.lesson.instructorId === row.instructorId)
      // Cancelled and no-show lessons take the lanes that are left, so the
      // lesson booked in their place keeps the first one.
      .sort((a, b) => Number(isClosed(a.state)) - Number(isClosed(b.state)) || byTime(a, b))
      .forEach((l) => {
        const { start, end } = span(l.lesson);
        const drawStart = Math.min(start, DAY_MINUTES - MIN_DRAWN_MINUTES);
        const drawEnd = Math.max(end, drawStart + MIN_DRAWN_MINUTES);
        const taken = (lane: number) =>
          blocks.some((b) => b.row === rowIndex && b.lane === lane && b.drawStart < drawEnd && drawStart < b.drawEnd);
        let lane = 0;
        while (taken(lane)) lane += 1;
        row.lanes = Math.max(row.lanes, lane + 1);
        blocks.push({ ...l, row: rowIndex, lane, start, end, drawStart, drawEnd });
      });
  });

  return {
    fromHour: Math.min(FIRST_HOUR, ...blocks.map((b) => Math.floor(b.drawStart / 60))),
    toHour: Math.max(LAST_HOUR, ...blocks.map((b) => Math.ceil(b.drawEnd / 60))),
    rows,
    blocks: blocks.sort(byTime),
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
