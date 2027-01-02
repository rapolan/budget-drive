import type { InstructorStudent, Lesson } from '@/types';
import type { SchoolClock } from '@/hooks/useSchoolClock';
import { shortTime, toMinutes, type LessonState } from './homeDay';
import { stateOn } from './lessonsCalendar';
import { COMPLETED, lessonPanelRing, type Ring } from './studentCards';
import { addCalendarDays, format12Hour, toDateOnlyString } from './timeFormat';
import { EXTRA_LESSON, notCounted } from './lessonKind';

/**
 * The instructor's Today page (docs/ARCHITECTURE.md §28), worked out from school
 * wall-clock strings only: no Date object, so no browser zone can move a lesson.
 */
export const dayOf = (lesson: Pick<Lesson, 'date'>): string => toDateOnlyString(lesson.date);
const startOf = (lesson: Lesson) => `${dayOf(lesson)} ${lesson.startTime}`;
export const inOrder = (a: Lesson, b: Lesson) => startOf(a).localeCompare(startOf(b)) || a.id.localeCompare(b.id);

/** "7:00 to 9:00 PM", "11:00 AM to 1:00 PM". */
export function hoursOf({ startTime, endTime }: Pick<Lesson, 'startTime' | 'endTime'>): string {
  const end = format12Hour(endTime);
  const start = format12Hour(startTime);
  return `${start.slice(-2) === end.slice(-2) ? shortTime(startTime) : start} to ${end}`;
}

/** An older lesson can end after midnight: it belongs to the day it began, and is still going on early the next day. */
export function stateNow(lesson: Pick<Lesson, 'status' | 'date' | 'startTime' | 'endTime'>, clock: SchoolClock): LessonState {
  if (clock.today && lesson.status === 'scheduled' && dayOf(lesson) === addCalendarDays(clock.today, -1)) {
    const end = toMinutes(lesson.endTime);
    if (end <= toMinutes(lesson.startTime) && toMinutes(clock.time) < end) return 'now';
  }
  return stateOn(lesson, clock);
}

export interface InstructorDay {
  /** Going on now, and otherwise the first one still to come today. One, unless two lessons overlap. */
  main: { lesson: Lesson; now: boolean }[];
  /** Ended and never marked, the oldest first, also from earlier days. */
  toMark: Lesson[];
  later: Lesson[];
  /** Completed today. */
  done: Lesson[];
  /** Completed on an earlier day, the newest first, with a note that can still be edited. */
  recent: Lesson[];
  /** The first one after today, for a day that is empty or over. */
  upcoming: Lesson | null;
}

export function instructorDay(lessons: Lesson[], clock: SchoolClock & { today: string }): InstructorDay {
  const { today } = clock;
  const all = [...lessons].sort(inOrder);
  const by = (state: LessonState) => all.filter((lesson) => stateNow(lesson, clock) === state);
  const now = by('now');
  const coming = by('upcoming');
  const later = coming.filter((lesson) => dayOf(lesson) === today);
  const first = now.length === 0 ? later.shift() : undefined;
  return {
    main: [...now.map((lesson) => ({ lesson, now: true })), ...(first ? [{ lesson: first, now: false }] : [])],
    toMark: by('mark'),
    later,
    done: by('done').filter((lesson) => dayOf(lesson) === today),
    recent: by('done').filter((lesson) => dayOf(lesson) < today && lesson.instructorNoteEditable).reverse(),
    upcoming: coming.find((lesson) => dayOf(lesson) > today) ?? null,
  };
}

/** What a day of the week holds. Cancelled and no-show lessons don't count, as on the office's calendar. */
export const lessonsOn = (lessons: Lesson[], date: string): Lesson[] =>
  lessons.filter((lesson) => dayOf(lesson) === date && (lesson.status === 'scheduled' || lesson.status === 'completed')).sort(inOrder);

/** Each student's next lesson, from today on: "Owes you" stands on that one only (§72). */
export function nextOfEach(lessons: Lesson[], today: string): Set<string> {
  const next = new Map<string, string>();
  for (const lesson of [...lessons].sort(inOrder)) {
    if (lesson.status === 'scheduled' && dayOf(lesson) >= today && !next.has(lesson.studentId)) next.set(lesson.studentId, lesson.id);
  }
  return new Set(next.values());
}

export interface LessonStudent {
  ring: Ring | null;
  /** "Lesson 2 of 3"; "Extra lesson" of who finished (§135). */
  place: string | null;
  lastNote: { date: string; note: string } | null;
}

/**
 * What the instructor's own roster knows of a lesson's student, and for one they
 * only cover for, what the server sends with the lesson (§28).
 */
export function lessonStudent(lesson: Lesson, students: InstructorStudent[]): LessonStudent {
  const student = students.find(({ id }) => id === lesson.studentId);
  const lastNote = (student ?? lesson.training)?.lastLessonNote ?? null;
  // No number and no hours: they finished, and keep their check mark (§135).
  if (lesson.isExtra) return { ring: COMPLETED, place: EXTRA_LESSON, lastNote };
  // Of the program this lesson is in, never of another one they had.
  const own = student?.activeEnrollment?.id === lesson.enrollmentId ? student?.progress : null;
  const progress = (student ? own : lesson.training?.progress) ?? null;
  const number = notCounted(lesson) ? null : lesson.lessonNumber;
  // A minor's hours have no fixed number of lessons (§122): the lessons done and those to go, as every other page counts them.
  const planned = progress?.track === 'hours'
    ? progress.hoursRequired ? (progress.lessonsCompleted ?? 0) + (progress.lessonsToDo ?? 0) : undefined
    : progress?.lessonsRequired;
  // "4 of 3" would read as a mistake.
  const place = number == null ? null : planned && number <= planned ? `Lesson ${number} of ${planned}` : `Lesson ${number}`;
  return { ring: lessonPanelRing(progress), place, lastNote };
}

export interface Call {
  key: 'student' | 'guardian';
  name: string;
  /** "Student", "Guardian": said when there is more than one to choose from. */
  who: string;
  phone: string;
}

/** Who the server lets them call about this lesson. A number that is missing isn't offered. */
export function callsFor({ contact, studentName = '' }: Pick<Lesson, 'contact' | 'studentName'>): Call[] {
  const calls: Call[] = [];
  if (contact?.studentPhone) calls.push({ key: 'student', name: studentName.trim().split(/\s+/)[0] || 'student', who: 'Student', phone: contact.studentPhone });
  const guardian = contact?.guardian;
  if (guardian?.phone) {
    calls.push({ key: 'guardian', name: [guardian.firstName, guardian.lastName].filter(Boolean).join(' ') || 'guardian', who: 'Guardian', phone: guardian.phone });
  }
  return calls;
}

export const mapsLink = (address: string) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
