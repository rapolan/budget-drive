/**
 * The words for a student whose required driving hours are counted
 * (docs/ARCHITECTURE.md §122, §123). The server works out what is done and what is
 * left; this only says it, the same way everywhere.
 */
import type { Student, StudentProgress } from '@/types';
import { calculateAge } from './age';
import { formatHours } from './formatHours';

/** "1 hour", "1.5 hours". */
export const hoursWords = (hours: number | undefined): string => {
  const n = formatHours(hours);
  return `${n} ${n === '1' ? 'hour' : 'hours'}`;
};
export const lessonsWords = (lessons: number): string => `${lessons} ${lessons === 1 ? 'lesson' : 'lessons'}`;
/** With hours from another school: "1 lesson done here", so the lessons don't have to add up to all the hours. */
export const lessonsDone = (done: number, hoursElsewhere = 0): string => {
  const here = hoursElsewhere > 0 ? ' here' : '';
  return done === 0 ? `No lessons${here} yet` : `${lessonsWords(done)} done${here}`;
};

/** Every required hour is done. Without required hours: never. */
export const hoursReached = (progress: StudentProgress): boolean => progress.track === 'hours' && progress.percentComplete >= 100;

/** "4/6", past the goal only "7". Without required hours there is nothing to be "of". */
export const hoursCount = (progress: StudentProgress, of = '/'): string => {
  const { hoursCompleted = 0, hoursRequired = 0 } = progress;
  return hoursRequired > 0 && hoursCompleted <= hoursRequired ? `${formatHours(hoursCompleted)}${of}${formatHours(hoursRequired)}` : formatHours(hoursCompleted);
};
const unit = (count: string) => (count === '1' || count.endsWith(' 1') ? 'hour' : 'hours');
/** "4 of 6 hours", "4 of 6 driving hours", "7 hours". */
export const hoursLine = (progress: StudentProgress, kind = ''): string => {
  const count = hoursCount(progress, ' of ');
  return `${count} ${kind}${unit(count)}`;
};

/** "2 lessons done, 1 to go"; the last words stay together when the line breaks. */
export const lessonsLine = (progress: StudentProgress): string => {
  const done = lessonsDone(progress.lessonsCompleted ?? 0, progress.hoursElsewhere);
  if (!progress.hoursRequired) return `${done}, required hours not set`;
  return hoursReached(progress) ? done : `${done}, ${progress.lessonsToDo ?? 0}\u00a0to\u00a0go`;
};

/**
 * What `more` hours from another school would lead to, before they are saved:
 * "4 of 6 hours", also past the goal. Less than 0: what is left without an entry.
 */
export const hoursWith = (progress: StudentProgress, more: number): string => {
  const after = formatHours((progress.hoursCompleted ?? 0) + more);
  const count = progress.hoursRequired ? `${after} of ${formatHours(progress.hoursRequired)}` : after;
  return `${count} ${unit(count)}`;
};
/** The line in the form: "4 of 6 hours after this. 2 more to do." */
export const afterThisWords = (progress: StudentProgress, more: number): string => {
  const said = `${hoursWith(progress, more)} after this.`;
  if (!progress.hoursRequired) return said;
  const left = (progress.hoursToDo ?? 0) - more;
  return left > 0 ? `${said} ${formatHours(left)} more to do.` : `${said} All hours done.`;
};

/** For the booking form: "1 lesson left, 2 hours", or that there is nothing to book. null: nothing to say. */
export const toBookWords = (progress: StudentProgress | undefined, left = 'left', withHours = true): string | null => {
  if (progress?.track !== 'hours' || !progress.hoursRequired) return null;
  if (progress.hoursToBook) return `${lessonsWords(progress.lessonsToBook ?? 0)} ${left}${withHours ? `, ${hoursWords(progress.hoursToBook)}` : ''}`;
  if (hoursReached(progress)) return 'All hours done';
  const all = hoursWords(progress.hoursRequired);
  return `All ${all} ${all === '1 hour' ? 'is' : 'are'} booked`;
};

/**
 * How many lessons of the chosen length are left to book, as the server says it
 * (§128); until it has, in lessons of the standard length. null when it has no
 * such number: an adult, or every hour is booked or done.
 */
export const lessonsLeft = (progress: StudentProgress | undefined): number | null =>
  progress?.track === 'hours' && progress.hoursRequired && progress.hoursToBook ? (progress.lessonsToBookOfLength ?? progress.lessonsToBook ?? null) : null;

/** What to say before a program is completed with too few hours, and on its button. */
export interface ShortHours {
  words: string[];
  button: string;
}
/** null: the hours are reached, or this program doesn't count hours. Never a refusal. */
export function shortHours(progress: StudentProgress | undefined, student: Pick<Student, 'firstName' | 'fullName' | 'dateOfBirth'>, today: string | null | undefined): ShortHours | null {
  if (progress?.track !== 'hours' || hoursReached(progress)) return null;
  const age = calculateAge(student.dateOfBirth, today);
  const words = [`${student.firstName || student.fullName} has ${hoursLine(progress, 'driving ')}.`];
  if (!progress.hoursRequired) words.push("The required hours aren't set.");
  if (!student.dateOfBirth) words.push('The date of birth is missing.');
  else if (progress.hoursRequired && age !== null && age < 18) words.push(`A minor can't get the DMV certificate before ${hoursWords(progress.hoursRequired)}.`);
  return { words, button: `Complete with ${hoursLine(progress)}` };
}
