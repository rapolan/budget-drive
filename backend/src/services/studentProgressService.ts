/**
 * Student Progress Service
 *
 * Single source of truth for student progress. Every read path that
 * reports progress must go through computeStudentProgress - no display
 * surface may recompute this independently. Operates on an enrollment's
 * program fields (hoursRequired, completed, completedAt, completionReason,
 * trackOverride, all from enrollments) plus the person's dateOfBirth (from
 * students) - Constraint B/C: the calculation itself is unchanged, only its
 * source moved from student columns to an enrollment.
 *
 * Track selection: minors (under 18, derived live from date_of_birth,
 * never stored) progress against a configurable hours_required total, and are
 * done when those hours are done, whatever the number of lessons
 * (docs/ARCHITECTURE.md §122). Adults (18+) have no mandated hours and progress against lessons
 * actually booked. A completed enrollment short-circuits both.
 *
 * Only lessons that count as driving are counted, in hours and in lessons, on
 * both tracks (utils/drivingLessons.ts, docs/ARCHITECTURE.md §121). Hours from
 * another school (§123) count as hours done and never as lessons.
 */

import { Student, Enrollment, Lesson, StudentProgress } from '../types';
import { DEFAULT_TENANT_TIMEZONE, tenantToday, parseTenantDateOnly } from '../utils/tenantTime';
import { countsAsDriving } from '../utils/drivingLessons';

export type { ProgressTrack, StudentProgress } from '../types';

// dateOfBirth is person-level (Constraint C/B) - passed alongside an
// enrollment's program fields, not read from the enrollment itself.
type ProgressStudentInput = Pick<Student, 'dateOfBirth'> &
  Pick<Enrollment, 'hoursRequired' | 'completed' | 'completedAt' | 'completionReason' | 'trackOverride'>;

/** The minutes driven at another school that count (§123). Required: a caller that doesn't load them doesn't compile. */
interface ElsewhereInput {
  minutesElsewhere: number;
}

// The kind is required: a caller that doesn't read it doesn't compile.
type ProgressLessonInput = Pick<Lesson, 'status' | 'duration' | 'lessonType'>;

/**
 * Calculate age in whole years from a date of birth, live against "today"
 * in the tenant's timezone (never server-local - a birthday at 11pm
 * Eastern on the 14th is still the 14th there even when the server's UTC
 * clock has already rolled to the 15th). `timezone` defaults to the
 * documented fallback so any not-yet-updated caller keeps compiling and
 * behaving as before; every real call site passes the tenant's actual zone.
 * `reference` defaults to now, letting a caller ask "how old was this
 * person AS OF a past instant" (e.g. certificate-worklist eligibility,
 * which is gated by age at the enrollment's completion date, not today's
 * date - a student who has since turned 18 must still surface if they were
 * a minor when they completed the program).
 * Mirrors frontend/src/utils/age.ts's calculateAge - same algorithm,
 * written once per side since there's no shared module across the
 * language boundary (the frontend's version remains server-local, per the
 * documented frontend-follow-up).
 */
export function calculateAge(
  dob: Date | string | null,
  timezone: string = DEFAULT_TENANT_TIMEZONE,
  reference: Date = new Date()
): number | null {
  if (!dob) return null;
  const birthDate = new Date(dob);
  const today = parseTenantDateOnly(tenantToday(timezone, reference));
  let age = today.getUTCFullYear() - birthDate.getUTCFullYear();
  const monthDiff = today.getUTCMonth() - birthDate.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && today.getUTCDate() < birthDate.getUTCDate())) {
    age--;
  }
  return age;
}

/** Hours as whole minutes: what is compared, so no rounding of hours can decide. */
const minutesOf = (hours: number): number => Math.round(hours * 60);

/** How many of the school's standard lessons it takes to drive this many minutes. */
const lessonsFor = (minutes: number, standardLessonLengthMinutes: number): number => Math.ceil(minutes / standardLessonLengthMinutes);

/**
 * The number of standard lessons a whole program takes here, without what was
 * driven at another school: for the lesson invite, which has no progress to go by.
 */
export const lessonsForHours = (hours: number, standardLessonLengthMinutes: number, minutesElsewhere = 0): number =>
  lessonsFor(Math.max(0, minutesOf(hours) - minutesElsewhere), standardLessonLengthMinutes);

/**
 * With what is still to book in lessons of this length too (§128): the booking
 * form offers no more than that. Nothing is added without such a number.
 */
export const withLessonsOfLength = (progress: StudentProgress, lessonMinutes: number): StudentProgress =>
  progress.hoursToBook === undefined ? progress : { ...progress, lessonsToBookOfLength: lessonsForHours(progress.hoursToBook, lessonMinutes) };

/**
 * The minutes of the driving lessons with this status, down to the whole minute.
 * lessons.duration is a Postgres numeric and can arrive as a string: coerced, or
 * `+` would put the texts together instead of adding.
 */
export const minutesIn = (drives: ProgressLessonInput[], status: Lesson['status']): number =>
  Math.floor(drives.filter(l => l.status === status).reduce((sum, l) => sum + Number(l.duration), 0));

/**
 * What a program that isn't completed is counted in. A persisted track override
 * pins it regardless of age. Otherwise it comes live from the age; a missing
 * date of birth means hours.
 */
export function progressTrackOf(
  student: Pick<Student, 'dateOfBirth'> & Pick<Enrollment, 'trackOverride'>,
  timezone: string = DEFAULT_TENANT_TIMEZONE
): 'hours' | 'lessons' {
  if (student.trackOverride === 'hours' || student.trackOverride === 'lessons') return student.trackOverride;
  const age = calculateAge(student.dateOfBirth, timezone);
  return age === null || age < 18 ? 'hours' : 'lessons';
}

export function computeStudentProgress(
  student: ProgressStudentInput & ElsewhereInput,
  allLessons: ProgressLessonInput[],
  standardLessonLengthMinutes: number = 120,
  timezone: string = DEFAULT_TENANT_TIMEZONE
): StudentProgress {
  const needsDateOfBirth = !student.dateOfBirth;

  // 1. Completed program is the sole source of truth - overrides all track math.
  if (student.completed) {
    return {
      track: 'completed',
      completedAt: student.completedAt ? new Date(student.completedAt).toISOString() : null,
      completionReason: student.completionReason ?? null,
      displayLabel: 'Completed',
      percentComplete: 100,
      needsDateOfBirth: false,
    };
  }

  const lessons = allLessons.filter(l => countsAsDriving(l.lessonType));

  if (progressTrackOf(student, timezone) === 'hours') {
    // Every hour that counts as done is added up here, and only here: our own
    // lessons, and what was driven at another school.
    const done = minutesIn(lessons, 'completed') + student.minutesElsewhere;
    const scheduled = minutesIn(lessons, 'scheduled');
    // A numeric column too. Missing or 0: nothing to reach, so never done by itself.
    const hoursRequired = Number(student.hoursRequired) || 0;
    const required = minutesOf(hoursRequired);
    const toDo = Math.max(0, required - done);
    const toBook = Math.max(0, toDo - scheduled);
    const hoursCompleted = round2(done / 60);

    return {
      track: 'hours',
      hoursCompleted,
      hoursElsewhere: round2(student.minutesElsewhere / 60),
      hoursRequired,
      hoursScheduled: round2(scheduled / 60),
      hoursToDo: round2(toDo / 60),
      hoursToBook: round2(toBook / 60),
      lessonsCompleted: lessons.filter(l => l.status === 'completed').length,
      lessonsToDo: lessonsFor(toDo, standardLessonLengthMinutes),
      lessonsToBook: lessonsFor(toBook, standardLessonLengthMinutes),
      displayLabel: hoursRequired > 0 ? `${hoursCompleted} / ${hoursRequired} hrs` : `${hoursCompleted} hrs`,
      // 100 only when nothing is left to do: 99.6 is still 99.
      percentComplete: required === 0 ? 0 : toDo === 0 ? 100 : Math.min(99, Math.round((done / required) * 100)),
      needsDateOfBirth,
    };
  }

  // LESSONS track
  const lessonsCompleted = lessons.filter(l => l.status === 'completed').length;
  const lessonsBooked = lessons.filter(l => l.status !== 'cancelled').length;

  if (lessonsBooked === 0) {
    return {
      track: 'lessons',
      lessonsCompleted: 0,
      lessonsBooked: 0,
      lessonsRequired: 0,
      displayLabel: 'No lessons booked',
      percentComplete: 0,
      needsDateOfBirth,
    };
  }

  const lessonsPercent = Math.round((lessonsCompleted / lessonsBooked) * 100);

  return {
    track: 'lessons',
    lessonsCompleted,
    lessonsBooked,
    lessonsRequired: lessonsBooked,
    lessonsPercent,
    displayLabel: `${lessonsCompleted} of ${lessonsBooked} lessons (${lessonsPercent}%)`,
    percentComplete: lessonsPercent,
    needsDateOfBirth,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
