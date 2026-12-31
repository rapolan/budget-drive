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

import { Student, Enrollment, Lesson, StudentProgress, StudentBadge } from '../types';
import { DEFAULT_TENANT_TIMEZONE, tenantToday, parseTenantDateOnly, zonedWallClockToUtc } from '../utils/tenantTime';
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
 * date of birth means hours. `reference`: as of then, for a program that is over.
 */
export function progressTrackOf(
  student: Pick<Student, 'dateOfBirth'> & Pick<Enrollment, 'trackOverride'>,
  timezone: string = DEFAULT_TENANT_TIMEZONE,
  reference?: Date
): 'hours' | 'lessons' {
  if (student.trackOverride === 'hours' || student.trackOverride === 'lessons') return student.trackOverride;
  const age = calculateAge(student.dateOfBirth, timezone, reference);
  return age === null || age < 18 ? 'hours' : 'lessons';
}

/**
 * Every minute that counts as done is added up here, and only here: our own
 * lessons, and what was driven at another school.
 */
const minutesDone = (drives: ProgressLessonInput[], minutesElsewhere: number): number => minutesIn(drives, 'completed') + minutesElsewhere;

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
    const done = minutesDone(lessons, student.minutesElsewhere);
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

type BadgeLessonInput = ProgressLessonInput & {
  /** The school's own day, YYYY-MM-DD, and its time on that day. */
  date: string;
  startTime: string;
};

type BadgeStudentInput = ProgressStudentInput & {
  /** The hours from another school that count (§123), with the date on their proof. */
  elsewhere: { minutes: number; provedOn: string }[];
  /** The program is over: completed, dropped or archived. */
  ended: boolean;
  /** The school's day of that, when it is known. */
  endedOn: string | null;
};

/**
 * THE rule for the three badges (docs/ARCHITECTURE.md §122). Nothing is stored:
 * they follow the records. What counts as done is what progress counts, and so
 * is whether a program is counted in hours or in lessons; for one that is over
 * as it was on that day, so a birthday later on takes nothing back.
 *
 * `earnedOn` is null when it can't be known, never a guess.
 */
export function computeStudentBadges(
  student: BadgeStudentInput,
  allLessons: BadgeLessonInput[],
  standardLessonLengthMinutes: number = 120,
  timezone: string = DEFAULT_TENANT_TIMEZONE
): StudentBadge[] {
  const drives = allLessons
    .filter(l => countsAsDriving(l.lessonType) && l.status === 'completed')
    .sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
  const asOf = student.ended && student.endedOn ? zonedWallClockToUtc(student.endedOn, '12:00', timezone) : undefined;
  const inHours = progressTrackOf(student, timezone, asOf) === 'hours';
  const required = inHours ? minutesOf(Number(student.hoursRequired) || 0) : 0;
  const elsewhere = student.elsewhere.reduce((sum, e) => sum + e.minutes, 0);
  const done = minutesDone(drives, elsewhere);

  /** The first day on which the lessons up to then, with these hours from elsewhere, come to `minutes`. */
  const dayOf = (minutes: number, elsewhereOn: (day: string) => number): string | null =>
    drives.find((drive, i) => minutesDone(drives.slice(0, i + 1), elsewhereOn(drive.date)) >= minutes)?.date ?? null;

  /** The day a lesson brought it to `minutes`; null while it isn't there. */
  const byHours = (minutes: number): { on: string | null } | null => {
    if (required === 0 || done < minutes) return null;
    // Hours from elsewhere were driven by the date on their proof; when before
    // that, nobody knows. So the day is known only if it is the same with all of
    // them from the start and with each from its proof. Reached by them alone: no
    // lesson of ours earned it.
    const earliest = elsewhere >= minutes ? null : dayOf(minutes, () => elsewhere);
    const latest = dayOf(minutes, day => student.elsewhere.reduce((sum, e) => sum + (e.provedOn <= day ? e.minutes : 0), 0));
    return { on: earliest === latest ? earliest : null };
  };
  const byLessons = (n: number): { on: string | null } | null => (drives.length >= n ? { on: drives[n - 1].date } : null);

  const reached: Record<StudentBadge['badge'], { on: string | null } | null> = {
    mile_one: byLessons(1),
    cali_cruiser: inHours ? byHours(required / 2) : byLessons(2),
    golden_ticket: byHours(required),
  };
  const lessonsToGo = (minutes: number): number => lessonsFor(Math.max(0, minutes - done), standardLessonLengthMinutes);
  const allDriven = required > 0 && done >= required;
  /** What the next one still needs. */
  const missing: Record<StudentBadge['badge'], StudentBadge['toGo']> = {
    // With all the hours done elsewhere there is no lesson to come.
    mile_one: allDriven ? 'later' : 1,
    cali_cruiser: !inHours ? 2 - drives.length : required > 0 ? lessonsToGo(required / 2) : 'completion',
    golden_ticket: required > 0 ? lessonsToGo(required) : 'completion',
  };

  const names: StudentBadge['badge'][] = ['mile_one', 'cali_cruiser', 'golden_ticket'];
  const next = names.find(name => !reached[name]);
  return names.map((badge): StudentBadge => {
    const when = reached[badge];
    if (student.completed) {
      // Completing gives what the lessons hadn't yet; a lesson after it changes no date.
      const after = when?.on && student.endedOn && when.on > student.endedOn;
      return { badge, earned: true, earnedOn: when && !after ? when.on : student.endedOn, toGo: null };
    }
    if (when) return { badge, earned: true, earnedOn: when.on, toGo: null };
    const toGo = student.ended ? null : badge === next || missing[badge] === 'completion' ? missing[badge] : 'later';
    return { badge, earned: false, earnedOn: null, toGo };
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
