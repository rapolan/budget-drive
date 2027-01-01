/**
 * THE next step of an active student (docs/ARCHITECTURE.md §108): at most
 * one, the first that fits. Pure, no I/O: studentOverviewService loads the
 * facts, this decides. It returns a code and its numbers, never words.
 *
 * The follow-up rules (call) and the quiet rules are the ones
 * frontend/src/utils/studentStatus.ts (computeStudentStatus,
 * studentNeedsFollowup) applies on Home and on the student's record. One
 * table of cases, __tests__/fixtures/nextStepCases.json, runs against both:
 * a change to one of them alone fails CI.
 */

import type { StudentGroup, StudentNextStep, StudentNextStepReason } from '../types';
import { daysBetweenTenantDates } from './tenantTime';

const CONTACT_GRACE_DAYS = 7;
const NEW_STUDENT_DAYS = 7;
const RECENT_MISSED_DAYS = 14;
const GAP_MIN_DAYS = 14;
const QUIET_AFTER_DAYS = 60;

/** A student's lessons in every program, summed up. Days are YYYY-MM-DD. */
export interface LessonFacts {
  total: number;
  /** Still 'scheduled', also one in the past nobody marked. */
  scheduled: number;
  /** Still 'scheduled', today or later. */
  upcoming: number;
  /** The same two, of the lessons that count as driving (§121). */
  drivingScheduled: number;
  drivingUpcoming: number;
  /** Latest completed, cancelled or missed lesson. */
  lastPast: string | null;
  lastCompleted: string | null;
  /** Latest cancelled or missed lesson of all. */
  lastMissed: { date: string; status: 'cancelled' | 'no_show' } | null;
  /** First lesson completed, or booked for today or earlier and not marked yet. */
  firstTaken: string | null;
  /** The lessons to mark (dashboardService.loadLessonsToMark): how many, and the oldest. */
  toMark: { count: number; date: string; startTime: string } | null;
}

export const NO_LESSONS: LessonFacts = {
  total: 0,
  scheduled: 0,
  upcoming: 0,
  drivingScheduled: 0,
  drivingUpcoming: 0,
  lastPast: null,
  lastCompleted: null,
  lastMissed: null,
  firstTaken: null,
  toMark: null,
};

export interface NextStepFacts {
  /** The school's today, and the instant that day began. */
  today: string;
  todayStart: Date;
  hasBirthDate: boolean;
  needsGuardian: boolean;
  permitExpiration: string | null;
  lastContactedAt: Date | string | null;
  /** The behind-the-wheel program shown for the student, or null. */
  btw: { status: string; completed: boolean; enrollmentDate: string; hoursDone: boolean } | null;
  de: { status: string; completed: boolean; allDaysAttended: boolean } | null;
  /**
   * Extra lessons after finishing behind the wheel are going on (§135). `btw` is
   * the finished program then, so nothing is left to book or to finish of it, and
   * nobody is called for a gap: only Mark, Call (an open no-show follow-up) and Pay.
   */
  extra: boolean;
  lessons: LessonFacts;
  /** From the shared balance (student.balance), never worked out here. */
  owed: number;
  fee: { amount: number; since: string } | null;
  /** A no-show follow-up nobody dismissed: the day of the lesson. */
  noShowFollowUp: string | null;
}

export interface NextStepResult {
  group: StudentGroup;
  nextStep: StudentNextStep | null;
  attention: boolean;
  reason: StudentNextStepReason | null;
  /** The day the attention started, to put the oldest first. Not sent. */
  since: string | null;
  /** Which filters the student is in; more than one can be true. */
  fits: { mark: boolean; call: boolean; pay: boolean; book: boolean; finish: boolean };
  /** Why to call, also where another step comes before it. Not sent. */
  callFor: StudentNextStepReason | null;
}

type Dated = { reason: StudentNextStepReason; since: string };

const isActive = (program: { status: string; completed: boolean } | null) =>
  program !== null && program.status === 'active' && !program.completed;

const isPaused = (program: { status: string; completed: boolean } | null) =>
  program !== null && !program.completed && (program.status === 'suspended' || program.status === 'inactive');

/**
 * Every required hour is done and no lesson is left on the calendar, also not an
 * older one nobody marked (the conditions of isReadyToMarkComplete, hours
 * track). Nothing is left to book for them, so neither the days since a lesson,
 * a cancelled or missed one nor the permit is a reason to call or to go quiet:
 * Finish stays until somebody marks the program complete.
 */
const allHoursDone = ({ btw, lessons }: NextStepFacts): boolean => isActive(btw) && btw!.hoursDone && lessons.scheduled === 0;

function quietReason(facts: NextStepFacts): StudentNextStepReason | null {
  const { btw, de, lessons, today } = facts;
  const paused = isPaused(btw) ? btw : !isActive(btw) && !facts.extra && isPaused(de) ? de : null;
  if (paused) return { code: paused.status === 'suspended' ? 'suspended' : 'inactive' };
  // The days since a lesson mean nothing while another one waits to be marked.
  if (lessons.toMark) return null;
  if (isActive(btw) && !allHoursDone(facts) && lessons.upcoming === 0 && lessons.lastPast) {
    const days = daysBetweenTenantDates(lessons.lastPast, today);
    if (days > QUIET_AFTER_DAYS) return { code: 'quiet', date: lessons.lastPast, days };
  }
  return null;
}

/** Contacted, and at the start of the school's day the 7 days weren't over yet. */
export const contactedLately = ({ lastContactedAt, todayStart }: Pick<NextStepFacts, 'lastContactedAt' | 'todayStart'>): boolean =>
  !!lastContactedAt && todayStart.getTime() - new Date(lastContactedAt).getTime() < CONTACT_GRACE_DAYS * 24 * 60 * 60 * 1000;

/** What studentNeedsFollowup finds, in getFollowupReason's order. */
function followUp(facts: NextStepFacts): Dated | null {
  const { btw, lessons, today, permitExpiration } = facts;
  if (!btw || !isActive(btw) || allHoursDone(facts)) return null;
  if (permitExpiration && permitExpiration < today) {
    return { reason: { code: 'permit_expired', date: permitExpiration }, since: permitExpiration };
  }
  if (contactedLately(facts)) return null;
  // What became of that lesson decides about everything below.
  if (lessons.toMark) return null;
  if (lessons.total === 0) {
    const days = daysBetweenTenantDates(btw.enrollmentDate, today);
    return days > NEW_STUDENT_DAYS
      ? { reason: { code: 'no_lessons', date: btw.enrollmentDate, days }, since: btw.enrollmentDate }
      : null;
  }
  if (lessons.upcoming > 0) return null;
  if (lessons.lastMissed && daysBetweenTenantDates(lessons.lastMissed.date, today) <= RECENT_MISSED_DAYS) {
    const { status, date } = lessons.lastMissed;
    return { reason: { code: status, date }, since: date };
  }
  if (lessons.lastCompleted) {
    const days = daysBetweenTenantDates(lessons.lastCompleted, today);
    if (days >= GAP_MIN_DAYS && days <= QUIET_AFTER_DAYS) {
      return { reason: { code: 'lesson_gap', date: lessons.lastCompleted, days }, since: lessons.lastCompleted };
    }
  }
  return null;
}

function missing(facts: NextStepFacts): StudentNextStepReason | null {
  if (facts.extra && !isActive(facts.de)) return null;
  if (!facts.hasBirthDate) return { code: 'no_birth_date' };
  if (facts.needsGuardian) return { code: 'no_guardian' };
  if (!facts.btw && !facts.de) return { code: 'no_program' };
  return null;
}

/** The step itself. It is also the only one of a student who isn't active: see studentOverviewService. */
export const markFirst = ({ count, date, startTime }: NonNullable<LessonFacts['toMark']>) => ({
  nextStep: 'mark' as const,
  attention: true,
  reason: { code: 'not_marked' as const, date, count },
  since: `${date} ${startTime}`,
});

export function nextStepFor(facts: NextStepFacts): NextStepResult {
  const { btw, de, lessons, owed, fee } = facts;
  const owes = owed > 0 || fee !== null;
  const quiet = quietReason(facts);
  const call: Dated | null = quiet
    ? null
    : (followUp(facts) ??
      (facts.noShowFollowUp ? { reason: { code: 'no_show', date: facts.noShowFollowUp }, since: facts.noShowFollowUp } : null));
  const callFor = call?.reason ?? null;
  // Before everything else, also before quiet: completed, missed or cancelled,
  // the answer can change all that follows (§108).
  if (lessons.toMark) return { ...markFirst(lessons.toMark), group: 'next', fits: { mark: true, call: call !== null, pay: owes, book: false, finish: false }, callFor };
  if (quiet) {
    return {
      group: 'quiet',
      nextStep: null,
      attention: false,
      reason: quiet,
      since: null,
      fits: { mark: false, call: false, pay: owes, book: false, finish: false },
      callFor,
    };
  }

  const classDone = isActive(de) && de!.allDaysAttended;
  // Only a drive brings the hours closer: another kind of lesson on the calendar
  // is not the one to book. It does keep Finish waiting, like any booked lesson.
  const drivingDone = isActive(btw) && btw!.hoursDone && lessons.drivingScheduled === 0;
  const book = isActive(btw) && lessons.drivingUpcoming === 0 && !drivingDone;

  const fits = { mark: false, call: call !== null, pay: owes, book, finish: false };
  const next = (nextStep: StudentNextStep, reason: StudentNextStepReason, attention = false, since: string | null = null) => ({
    group: 'next' as const,
    nextStep,
    attention,
    reason,
    since,
    fits,
    callFor,
  });
  const finish = (reason: StudentNextStepReason) => ({ ...next('finish', reason), group: 'finish' as const, fits: { ...fits, finish: true } });

  if (call) return next('call', call.reason, true, call.since);
  if (owes) {
    const reason: StudentNextStepReason =
      owed > 0
        ? { code: 'owes', amount: owed, ...(fee ? { feeAmount: fee.amount } : {}) }
        : { code: 'fee', feeAmount: fee!.amount };
    const days = [fee?.since, owed > 0 ? lessons.firstTaken : null].filter((d): d is string => !!d).sort();
    if (days.length > 0) return next('pay', reason, true, days[0]);
    if (!book) return next('pay', reason);
  }
  if (book) return next('book', { code: 'no_lesson_booked' });
  const lacks = missing(facts);
  if (lacks) return next('add', lacks);
  if (allHoursDone(facts)) return finish({ code: 'lessons_done' });
  if (classDone) return finish({ code: 'class_done' });
  return { group: 'track', nextStep: null, attention: false, reason: null, since: null, fits, callFor };
}

/** The first later day on which the student is to call again, and why. */
export interface NextCall {
  date: string;
  reason: StudentNextStepReason['code'];
}

/**
 * When does this student come back if nothing else happens (§108)? Asks the
 * rule itself for each of the coming days, so it can't say another day than
 * the page. `dayAfter`: the school's day n days from today, and when it begins.
 * After GAP_MIN_DAYS nothing new can start but an expired permit, which is too
 * far away to speak of.
 */
export function nextCallOf(facts: NextStepFacts, dayAfter: (days: number) => Pick<NextStepFacts, 'today' | 'todayStart'>): NextCall | null {
  for (let days = 1; days <= GAP_MIN_DAYS; days++) {
    const day = dayAfter(days);
    const { callFor } = nextStepFor({ ...facts, ...day });
    if (callFor) return { date: day.today, reason: callFor.code };
  }
  return null;
}
