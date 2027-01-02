import type { SchoolClock } from '@/hooks/useSchoolClock';
import type { InstructorStudent, Lesson } from '@/types';
import { lessonsDone, lessonsLine, lessonsWords } from './drivingHours';
import { dayOf, hoursOf, inOrder, stateNow } from './instructorDay';
import { EXTRA_LESSON, notCounted } from './lessonKind';
import { COMPLETED, dayWords, fullDayWords, lessonPanelRing, lessonWords, type Ring } from './studentCards';
import { addCalendarDays, format12Hour, formatCalendarDate } from './timeFormat';

/**
 * The words of an instructor's own Students pages (docs/ARCHITECTURE.md §28).
 * Only what their list has from the server, and their own lessons.
 */

/** Who may be called, in the shape callsFor and callItems take: the same rule as on Today. */
export const contactOf = ({ fullName, phone, isMinor, primaryGuardian }: InstructorStudent): Pick<Lesson, 'contact' | 'studentName'> => ({
  studentName: fullName,
  // Without a date of birth a student counts as under 18, as everywhere else.
  contact: { studentPhone: phone, guardian: isMinor === false ? null : primaryGuardian },
});

/** Each student's lesson that is on now, or else the first one to come. Of this instructor only: the server tells them of no other. */
export function nextLessons(lessons: Lesson[], clock: SchoolClock): Map<string, Lesson> {
  const next = new Map<string, Lesson>();
  for (const lesson of [...lessons].sort(inOrder)) {
    const state = stateNow(lesson, clock);
    if ((state === 'now' || state === 'upcoming') && !next.has(lesson.studentId)) next.set(lesson.studentId, lesson);
  }
  return next;
}

/** "Today, 7:00 PM"; with `long` "Next: today, 7:00 to 9:00 PM"; while it is on "Now, until 9:00 PM". */
export function nextWords(lesson: Lesson, clock: SchoolClock & { today: string }, long = false): string {
  const { today } = clock;
  if (stateNow(lesson, clock) === 'now') return `Now, until ${format12Hour(lesson.endTime)}`;
  const date = dayOf(lesson);
  if (!long) return lessonWords({ date, startTime: lesson.startTime }, today);
  const day = date === today ? 'today' : date === addCalendarDays(today, 1) ? 'tomorrow' : fullDayWords(date, today);
  return `Next: ${day}, ${hoursOf(lesson)}`;
}

export const NO_LESSON = 'No lesson with you booked';

/** Of a past student: "Last lesson with you Dec 12". The day never breaks over two lines. */
export const lastWithYou = ({ lastLessonWithYou }: InstructorStudent, today: string): string | null =>
  lastLessonWithYou ? `Last lesson with you ${dayWords(lastLessonWithYou, today).replace(/ /g, '\u00a0')}` : null;

/** The driving lessons this instructor taught the student, newest first. */
export const taughtLessons = (lessons: Lesson[], studentId: string): Lesson[] =>
  lessons.filter((lesson) => lesson.studentId === studentId && lesson.status === 'completed' && !notCounted(lesson)).sort((a, b) => inOrder(b, a));

/** The ring, and beside it what is done and to go. Of a past student nothing is "to go" with this instructor. */
export function progressWords({ progress, extraLessons }: Pick<InstructorStudent, 'progress' | 'extraLessons'>, past = false): { ring: Ring; line: string } {
  // They finished, so there is no progress to show (§135).
  if (extraLessons && !past) return { ring: COMPLETED, line: EXTRA_LESSON };
  if (!progress) return { ring: { text: '–', spoken: 'No program', filled: 0, done: false }, line: 'No active enrollment' };
  if (progress.track === 'completed') return { ring: COMPLETED, line: 'Completed' };
  const ring = lessonPanelRing(progress);
  if (!ring) return { ring: { text: '0', unit: 'done', spoken: 'No lessons done', filled: 0, done: false }, line: 'No lessons booked' };
  if (progress.track === 'hours') return { ring, line: past ? lessonsDone(progress.lessonsCompleted ?? 0, progress.hoursElsewhere) : lessonsLine(progress) };
  // An adult has no number of lessons to reach (§122): what counts here is what was booked, a no-show too, so nothing is "to go".
  return { ring, line: `${progress.lessonsCompleted ?? 0} of ${lessonsWords(progress.lessonsRequired ?? 0)} done` };
}

export function permitWords({ permitStatus, permitExpiration }: InstructorStudent): { words: string; color: string } {
  const until = permitExpiration ? formatCalendarDate(permitExpiration) : '';
  switch (permitStatus) {
    case 'valid': return { words: `Valid until ${until}`, color: 'text-tx-primary' };
    case 'expiring': return { words: `Expires ${until}`, color: 'text-status-warning-text' };
    case 'expired': return { words: `Expired ${until}`, color: 'text-status-danger-text' };
    default: return { words: 'Not on file', color: 'text-tx-primary' };
  }
}

export const pickupOf = ({ pickupAddress }: InstructorStudent): string | null =>
  pickupAddress
    ? [pickupAddress.line1, pickupAddress.line2, pickupAddress.city, pickupAddress.state, pickupAddress.zipCode].filter(Boolean).join(', ') || null
    : null;

const PROGRAMS: Record<string, string> = { driver_training: 'Behind the wheel', driver_education: 'Driver education' };

/** Nothing for an active behind-the-wheel program: that is what this page is about. */
export function programLine({ activeEnrollment }: InstructorStudent): string | null {
  if (!activeEnrollment) return null;
  const { programType, status } = activeEnrollment;
  if (programType === 'driver_training' && status === 'active') return null;
  const program = PROGRAMS[programType] ?? programType.replace(/_/g, ' ');
  return status === 'active' ? program : `${program}, ${status.replace(/_/g, ' ')}`;
}
