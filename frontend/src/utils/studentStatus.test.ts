import { describe, it, expect } from 'vitest';
import { studentNeedsFollowup, getFollowupReason, computeStudentStatus, getCloseOutLabel, computeDeStatus, getDisplayStatus, classifyDeCard, getNeedsAttentionReasons } from './studentStatus';
import type { Student, Lesson, ActiveEnrollmentSummary, DeEnrollmentSummary } from '@/types';
import { addCalendarDays, parseLocalDate } from './timeFormat';

// studentStatus.ts's `now` parameter is required, never defaulted. Fixtures
// mirror what real callers pass and what the API sends (fix/date-decisions,
// docs/ARCHITECTURE.md section 61):
//   - NOW is the school's today at local midnight, exactly what Students.tsx
//     and Dashboard.tsx pass (parseLocalDate(tenantNow.today));
//   - a lesson/enrollment DATE is that calendar day at UTC midnight, the
//     instant the API's "YYYY-MM-DDT00:00:00.000Z" value represents.
// These used to be built from the browser clock (`new Date()` minus N x 24h,
// keeping the current time of day), which gave time-of-day-dependent day
// counts once day counts became calendar-day arithmetic.
const TODAY = '2026-08-27';
const NOW = parseLocalDate(TODAY);

function dayValue(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

function daysAgo(n: number): Date {
  return dayValue(addCalendarDays(TODAY, -n));
}

function daysFromNow(n: number): Date {
  return dayValue(addCalendarDays(TODAY, n));
}

const BASE_STUDENT: Student = {
  id: 'student-1',
  tenantId: 'tenant-1',
  fullName: 'Test Student',
  dateOfBirth: new Date('2000-01-01'),
  createdAt: daysAgo(90),
  updatedAt: daysAgo(90),
} as Student;

// status/completed/completionReason/enrollmentDate moved from students to
// enrollments per the person/enrollment refactor - this fixture is what
// studentStatus.ts's functions now take as an explicit parameter instead of
// reading off the student.
const BASE_ENROLLMENT: ActiveEnrollmentSummary = {
  id: 'enrollment-1',
  programType: 'driver_training',
  status: 'active',
  enrollmentDate: daysAgo(90),
  completed: false,
  completionReason: null,
  withdrawnReason: null,
};

function lesson(overrides: Partial<Lesson>): Lesson {
  return {
    id: 'lesson-1',
    tenantId: 'tenant-1',
    studentId: 'student-1',
    instructorId: 'instructor-1',
    vehicleId: null,
    date: daysAgo(1),
    startTime: '10:00',
    endTime: '12:00',
    duration: 120,
    lessonType: 'behind_wheel',
    status: 'completed',
    cost: 50,
    completionVerified: true,
    createdAt: daysAgo(1),
    updatedAt: daysAgo(1),
    ...overrides,
  } as Lesson;
}

describe('studentNeedsFollowup - cancelled/no-show clause clears once a replacement lesson is booked', () => {
  it('flags a student with a cancelled lesson 3 days ago and no upcoming lesson', () => {
    const lessons = [lesson({ id: 'l1', date: daysAgo(3), status: 'cancelled' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT)).toBe(true);
  });

  it('does NOT flag a student with a cancelled lesson 3 days ago once a future lesson is booked', () => {
    const lessons = [
      lesson({ id: 'l1', date: daysAgo(3), status: 'cancelled' }),
      lesson({ id: 'l2', date: daysFromNow(5), status: 'scheduled' }),
    ];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT)).toBe(false);
  });

  it('flags a student with a no-show lesson 3 days ago and no upcoming lesson', () => {
    const lessons = [lesson({ id: 'l1', date: daysAgo(3), status: 'no_show' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT)).toBe(true);
  });

  it('does NOT flag a student with a no-show lesson 3 days ago once a future lesson is booked', () => {
    const lessons = [
      lesson({ id: 'l1', date: daysAgo(3), status: 'no_show' }),
      lesson({ id: 'l2', date: daysFromNow(5), status: 'scheduled' }),
    ];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT)).toBe(false);
  });

  it('still flags a student whose cancellation is within 14 days even with an unrelated past completed lesson', () => {
    const lessons = [
      lesson({ id: 'l1', date: daysAgo(20), status: 'completed' }),
      lesson({ id: 'l2', date: daysAgo(10), status: 'cancelled' }),
    ];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT)).toBe(true);
  });

  it('does not flag once the cancellation is older than 14 days (falls through to the gap-check clause instead)', () => {
    const lessons = [lesson({ id: 'l1', date: daysAgo(20), status: 'cancelled' })];
    // No completed lesson exists, so the 14-60 day gap clause has nothing
    // to compare against either - overall result is "not flagged" via this path.
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT)).toBe(false);
  });
});

describe('studentNeedsFollowup - other branches (baseline coverage)', () => {
  it('never flags a student with no active enrollment', () => {
    const lessons = [lesson({ date: daysAgo(3), status: 'cancelled' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, null)).toBe(false);
  });

  it('never flags a completed enrollment regardless of lesson history', () => {
    const completedEnrollment = { ...BASE_ENROLLMENT, completed: true };
    const lessons = [lesson({ date: daysAgo(3), status: 'cancelled' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, completedEnrollment)).toBe(false);
  });

  it('never flags a withdrawn, inactive, or suspended enrollment regardless of lesson history', () => {
    const lessons = [lesson({ date: daysAgo(3), status: 'cancelled' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, { ...BASE_ENROLLMENT, status: 'withdrawn' })).toBe(false);
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, { ...BASE_ENROLLMENT, status: 'inactive' })).toBe(false);
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, { ...BASE_ENROLLMENT, status: 'suspended' })).toBe(false);
  });

  it('flags a student whose learner permit has expired, unconditionally', () => {
    const expiredStudent = { ...BASE_STUDENT, learnerPermitExpiration: daysAgo(1) };
    expect(studentNeedsFollowup(expiredStudent, [], NOW, BASE_ENROLLMENT)).toBe(true);
  });

  it('does not flag a student contacted within the last 7 days, even with a recent cancellation', () => {
    const contactedStudent = { ...BASE_STUDENT, lastContactedAt: daysAgo(2) };
    const lessons = [lesson({ date: daysAgo(3), status: 'cancelled' })];
    expect(studentNeedsFollowup(contactedStudent, lessons, NOW, BASE_ENROLLMENT)).toBe(false);
  });

  it('flags a new student with zero lessons enrolled more than 7 days ago', () => {
    const newEnrollment = { ...BASE_ENROLLMENT, enrollmentDate: daysAgo(10) };
    expect(studentNeedsFollowup(BASE_STUDENT, [], NOW, newEnrollment)).toBe(true);
  });

  it('does not flag a new student with zero lessons enrolled within the last 7 days', () => {
    const newEnrollment = { ...BASE_ENROLLMENT, enrollmentDate: daysAgo(2) };
    expect(studentNeedsFollowup(BASE_STUDENT, [], NOW, newEnrollment)).toBe(false);
  });

  it('flags a student with a 14-60 day gap since their last completed lesson and no upcoming lesson', () => {
    const lessons = [lesson({ date: daysAgo(30), status: 'completed' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT)).toBe(true);
  });

  it('does not flag a student with a 14-60 day gap if a future lesson is already booked', () => {
    const lessons = [
      lesson({ id: 'l1', date: daysAgo(30), status: 'completed' }),
      lesson({ id: 'l2', date: daysFromNow(5), status: 'scheduled' }),
    ];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT)).toBe(false);
  });
});

describe('getFollowupReason - mirrors studentNeedsFollowup for the cancelled/no-show clause', () => {
  it('reports the cancellation reason when no future lesson is booked', () => {
    const lessons = [lesson({ id: 'l1', date: daysAgo(3), status: 'cancelled' })];
    expect(getFollowupReason(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT)).toBe('Cancelled lesson 3 days ago');
  });

  it('does not report a stale cancellation reason once a future lesson is booked (falls through to a different reason)', () => {
    const lessons = [
      lesson({ id: 'l1', date: daysAgo(3), status: 'cancelled' }),
      lesson({ id: 'l2', date: daysFromNow(5), status: 'scheduled' }),
    ];
    expect(getFollowupReason(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT)).not.toBe('Cancelled lesson 3 days ago');
  });
});

describe('computeStudentStatus - end-to-end regression guard for the fix', () => {
  it('a student with a recent cancellation and a booked replacement lesson is no longer "needs_attention"', () => {
    const lessons = [
      lesson({ id: 'l1', date: daysAgo(3), status: 'cancelled' }),
      lesson({ id: 'l2', date: daysFromNow(5), status: 'scheduled' }),
    ];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT);
    expect(info.status).not.toBe('needs_attention');
  });

  it('a student with a recent cancellation and no replacement is still "needs_attention"', () => {
    const lessons = [lesson({ id: 'l1', date: daysAgo(3), status: 'cancelled' })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT);
    expect(info.status).toBe('needs_attention');
  });

  it('a student with no active enrollment (prior one completed, no new one started) resolves to inactive, not a crash', () => {
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, null);
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('No Active Enrollment');
  });

  it('a student whose active enrollment is completed resolves to "completed", surfacing the completion reason', () => {
    const completedEnrollment = { ...BASE_ENROLLMENT, completed: true, completionReason: 'Passed road test' };
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, completedEnrollment);
    expect(info.status).toBe('completed');
    expect(info.reason).toBe('Passed road test');
  });

  // Follow-up regression coverage: withdrawn/inactive/suspended had the
  // identical bug as completed did (see the data-layer fix in
  // enrollmentService.getDisplayDriverTrainingEnrollmentsBatch) - these
  // branches existed in computeStudentStatus already, but activeEnrollment
  // could never actually carry one of these statuses before that fix, so
  // they were unreachable in practice. This suite exercises the display
  // mapping itself, independent of the data layer.
  it('a student whose enrollment is withdrawn resolves to "Dropped", surfacing the withdrawal reason', () => {
    const withdrawnEnrollment = { ...BASE_ENROLLMENT, status: 'withdrawn' as const, withdrawnReason: 'Moved out of state' };
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, withdrawnEnrollment);
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Dropped');
    expect(info.reason).toBe('Moved out of state');
  });

  it('a student whose enrollment is withdrawn with no recorded reason falls back to a generic "Student withdrew" reason', () => {
    const withdrawnEnrollment = { ...BASE_ENROLLMENT, status: 'withdrawn' as const, withdrawnReason: null };
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, withdrawnEnrollment);
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Dropped');
    expect(info.reason).toBe('Student withdrew');
  });

  it('a student whose enrollment is suspended resolves to "Suspended"', () => {
    const suspendedEnrollment = { ...BASE_ENROLLMENT, status: 'suspended' as const };
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, suspendedEnrollment);
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Suspended');
  });

  it('a student whose enrollment is inactive resolves to a neutral "Inactive" - not the withdrawal language', () => {
    const inactiveEnrollment = { ...BASE_ENROLLMENT, status: 'inactive' as const };
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, inactiveEnrollment);
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Inactive');
    expect(info.reason).not.toMatch(/withdrew/i);
  });
});

describe('computeStudentStatus - status column colors/sizing/flags', () => {
  it('appends the non-cancelled upcoming-lesson count to the "Scheduled" label', () => {
    const lessons = [
      lesson({ status: 'scheduled', date: daysFromNow(1) }),
      lesson({ status: 'scheduled', date: daysFromNow(3) }),
      lesson({ status: 'cancelled', date: daysFromNow(2) }),
    ];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT);
    expect(info.status).toBe('scheduled');
    expect(info.displayStatus).toBe('Scheduled (2)');
    expect(info.upcomingLessonCount).toBe(2);
  });

  it('"Ready to Book" never carries actionRequired - it is the calm between-lessons state, not a flag', () => {
    // A completed lesson recent enough to be past the 14-60 day
    // needs_attention gap window, with no upcoming lesson - the plain
    // "ready to book, needs scheduling" state, not an urgent flag.
    const lessons = [lesson({ status: 'completed', date: daysAgo(3) })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT);
    expect(info.status).toBe('ready_to_book');
    expect(info.displayStatus).toBe('Ready to Book');
    expect(info.actionRequired).toBeUndefined();
  });
});

// Regression: a terminal enrollment state must always win over the
// transient 60+-day-inactivity check - found live against seed student
// Naomi Frasier (completed Aug 3, last lesson Jun 14 - over 60 days
// before "today"), whose completed enrollment was showing "Inactive"
// because the 60-day check ran BEFORE the completed check. Terminal
// states (withdrawn/suspended/inactive/completed) are now all resolved
// first; the 60-day check is only reachable for an enrollment that is
// still active and not completed.
describe('computeStudentStatus - terminal states always win over the 60+-day-inactivity check', () => {
  it('a completed enrollment whose last lesson was 60+ days ago still shows "Completed", not "Inactive"', () => {
    const completedEnrollment = { ...BASE_ENROLLMENT, completed: true, completionReason: 'Finished all lessons' };
    const lessons = [lesson({ status: 'completed', date: daysAgo(70) })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, completedEnrollment);
    expect(info.status).toBe('completed');
    expect(info.displayStatus).toBe('Completed');
  });

  it('a withdrawn enrollment quiet for 60+ days still shows "Dropped", not "Inactive"', () => {
    const withdrawnEnrollment = { ...BASE_ENROLLMENT, status: 'withdrawn' as const, withdrawnReason: 'Moved out of state' };
    const lessons = [lesson({ status: 'completed', date: daysAgo(70) })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, withdrawnEnrollment);
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Dropped');
  });

  it('a suspended enrollment quiet for 60+ days still shows "Suspended", not the generic "Inactive"', () => {
    const suspendedEnrollment = { ...BASE_ENROLLMENT, status: 'suspended' as const };
    const lessons = [lesson({ status: 'completed', date: daysAgo(70) })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, suspendedEnrollment);
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Suspended');
  });

  it('an ACTIVE, not-completed enrollment quiet for 60+ days still correctly raises "Inactive" - the check is scoped, not removed', () => {
    const lessons = [lesson({ status: 'completed', date: daysAgo(70) })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT);
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Inactive');
    expect(info.reason).toMatch(/no activity for 70 days/i);
  });
});

describe('computeDeStatus', () => {
  it('returns no_enrollment for a student with no DE enrollment (null)', () => {
    const info = computeDeStatus(null);
    expect(info.status).toBe('no_enrollment');
    expect(info.displayStatus).toBe('No DE Enrollment');
  });

  it('returns no_enrollment for undefined the same as null', () => {
    const info = computeDeStatus(undefined);
    expect(info.status).toBe('no_enrollment');
  });

  it('a classroom enrollment with partial attendance shows "X/4 days attended", not completed', () => {
    const de: DeEnrollmentSummary = {
      id: 'de-1',
      status: 'active',
      completed: false,
      deDeliveryMode: 'classroom',
      manualCompletedHours: null,
      classroomAttendance: { attendedCurriculumDays: [1, 3], isComplete: false },
      cohortName: 'Fall Weekend Class',
      awaitingCertificate: false,
    };
    const info = computeDeStatus(de);
    expect(info.status).toBe('enrolled');
    expect(info.displayStatus).toBe('2/4 days attended');
    expect(info.reason).toMatch(/Fall Weekend Class/);
  });

  it('a classroom enrollment assigned but with zero attendance yet is "unassigned", not "enrolled"', () => {
    const de: DeEnrollmentSummary = {
      id: 'de-1',
      status: 'active',
      completed: false,
      deDeliveryMode: 'classroom',
      manualCompletedHours: null,
      classroomAttendance: { attendedCurriculumDays: [], isComplete: false },
      cohortName: null,
      awaitingCertificate: false,
    };
    const info = computeDeStatus(de);
    expect(info.status).toBe('unassigned');
    expect(info.displayStatus).toBe('0/4 days attended');
    expect(info.reason).toMatch(/not yet assigned/i);
  });

  it('a completed classroom enrollment shows "DE Completed" with the attendance count in the reason', () => {
    const de: DeEnrollmentSummary = {
      id: 'de-1',
      status: 'completed',
      completed: true,
      deDeliveryMode: 'classroom',
      manualCompletedHours: null,
      classroomAttendance: { attendedCurriculumDays: [1, 2, 3, 4], isComplete: true },
      cohortName: 'Fall Weekend Class',
      awaitingCertificate: false,
    };
    const info = computeDeStatus(de);
    expect(info.status).toBe('completed');
    expect(info.displayStatus).toBe('DE Completed');
    expect(info.reason).toBe('Completed - 4/4 days attended');
  });

  it('an online enrollment with hours logged shows "X hours logged", not completed', () => {
    const de: DeEnrollmentSummary = {
      id: 'de-1',
      status: 'active',
      completed: false,
      deDeliveryMode: 'online',
      manualCompletedHours: 12,
      cohortName: null,
      awaitingCertificate: false,
    };
    const info = computeDeStatus(de);
    expect(info.status).toBe('enrolled');
    expect(info.displayStatus).toBe('12 hours logged');
  });

  it('a completed online enrollment shows "DE Completed" with hours in the reason', () => {
    const de: DeEnrollmentSummary = {
      id: 'de-1',
      status: 'completed',
      completed: true,
      deDeliveryMode: 'online',
      manualCompletedHours: 30,
      cohortName: null,
      awaitingCertificate: false,
    };
    const info = computeDeStatus(de);
    expect(info.status).toBe('completed');
    expect(info.reason).toBe('Completed - 30 hours');
    // fix/phase1-polish (section 91): the API's numeric string shows the same.
    expect(computeDeStatus({ ...de, manualCompletedHours: '30.00' as unknown as number }).reason).toBe('Completed - 30 hours');
    expect(
      computeDeStatus({ ...de, completed: false, status: 'active', manualCompletedHours: '12.50' as unknown as number }).displayStatus
    ).toBe('12.5 hours logged');
  });
});

describe('getDisplayStatus', () => {
  const btwInfo = computeStudentStatus(BASE_STUDENT, [], NOW, BASE_ENROLLMENT);
  const completeDe: DeEnrollmentSummary = {
    id: 'de-1',
    status: 'completed',
    completed: true,
    deDeliveryMode: 'online',
    manualCompletedHours: 30,
    cohortName: null,
    awaitingCertificate: false,
  };
  const deInfo = computeDeStatus(completeDe);

  it('programFilter "de" always returns DE status, regardless of BTW enrollment presence', () => {
    const withBtw = { activeEnrollment: BASE_ENROLLMENT };
    const result = getDisplayStatus(withBtw, 'de', btwInfo, deInfo);
    expect(result.kind).toBe('de');
  });

  it('programFilter "btw" always returns BTW status, regardless of DE enrollment presence', () => {
    const noBtw = { activeEnrollment: null };
    const result = getDisplayStatus(noBtw, 'btw', btwInfo, deInfo);
    expect(result.kind).toBe('btw');
  });

  it('programFilter "all" resolves to BTW status when the student has a BTW enrollment - furthest-along wins', () => {
    const withBtw = { activeEnrollment: BASE_ENROLLMENT };
    const result = getDisplayStatus(withBtw, 'all', btwInfo, deInfo);
    expect(result.kind).toBe('btw');
  });

  it('programFilter "all" resolves to DE status when the student has no BTW enrollment', () => {
    const noBtw = { activeEnrollment: null };
    const result = getDisplayStatus(noBtw, 'all', btwInfo, deInfo);
    expect(result.kind).toBe('de');
  });

  it('programFilter "all" resolves to DE status when activeEnrollment is undefined (not just null)', () => {
    const undefinedBtw = { activeEnrollment: undefined };
    const result = getDisplayStatus(undefinedBtw, 'all', btwInfo, deInfo);
    expect(result.kind).toBe('de');
  });
});

describe('classifyDeCard', () => {
  function deEnrollment(overrides: Partial<DeEnrollmentSummary> = {}): DeEnrollmentSummary {
    return {
      id: 'de-1',
      status: 'active',
      completed: false,
      deDeliveryMode: 'classroom',
      manualCompletedHours: null,
      cohortName: null,
      awaitingCertificate: false,
      ...overrides,
    };
  }

  it('classifies null/undefined as no_enrollment', () => {
    expect(classifyDeCard(null)).toBe('no_enrollment');
    expect(classifyDeCard(undefined)).toBe('no_enrollment');
  });

  it('classifies a completed enrollment with no awaiting-certificate flag as completed', () => {
    expect(classifyDeCard(deEnrollment({ completed: true, awaitingCertificate: false }))).toBe('completed');
  });

  it('classifies a completed classroom enrollment with awaitingCertificate=true as awaiting_cert, not completed', () => {
    expect(classifyDeCard(deEnrollment({ completed: true, deDeliveryMode: 'classroom', awaitingCertificate: true }))).toBe('awaiting_cert');
  });

  it('classifies a completed online enrollment with awaitingCertificate=true as awaiting_cert too - not classroom-only', () => {
    expect(classifyDeCard(deEnrollment({ completed: true, deDeliveryMode: 'online', awaitingCertificate: true }))).toBe('awaiting_cert');
  });

  it('classifies a not-completed classroom enrollment with a cohort as in_class', () => {
    expect(classifyDeCard(deEnrollment({ completed: false, deDeliveryMode: 'classroom', cohortName: 'Fall Class' }))).toBe('in_class');
  });

  it('classifies a not-completed classroom enrollment with no cohort as unassigned', () => {
    expect(classifyDeCard(deEnrollment({ completed: false, deDeliveryMode: 'classroom', cohortName: null }))).toBe('unassigned');
  });

  it('classifies a not-completed online enrollment as online_in_progress', () => {
    expect(classifyDeCard(deEnrollment({ completed: false, deDeliveryMode: 'online' }))).toBe('online_in_progress');
  });

  it('falls back to online_in_progress for a not-completed enrollment with no delivery mode resolved yet', () => {
    expect(classifyDeCard(deEnrollment({ completed: false, deDeliveryMode: null }))).toBe('online_in_progress');
  });
});

// getNeedsAttentionReasons is the single shared computation behind BOTH the
// Students list row's amber flag tooltip and StudentModal's detail-view
// summary - these tests exist so a future change to this function is
// caught for both surfaces at once, and so the two can never silently
// drift apart (verified live in this feature's own e2e-screenshots spec).
describe('getNeedsAttentionReasons', () => {
  const NO_SHOW_IDS = new Set<string>();
  // A completed lesson recent enough (5 days) that studentNeedsFollowup's
  // own gap clause (14-60 days since last completed lesson) does NOT fire -
  // keeps these fixtures clean of an unintended extra "Follow up" reason
  // in the tests that isolate a single OTHER reason.
  const CLEAN_LESSONS = [lesson({ id: 'l0', date: daysAgo(5), status: 'completed' })];

  it('returns no reasons for an ordinary active student with nothing flagged', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: false };
    expect(getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, NO_SHOW_IDS)).toEqual([]);
  });

  it('returns exactly one reason ("Follow up") for a student flagged only by studentNeedsFollowup', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: false };
    const lessons = [lesson({ id: 'l1', date: daysAgo(3), status: 'cancelled' })];
    const reasons = getNeedsAttentionReasons(student, lessons, NOW, NO_SHOW_IDS);
    expect(reasons.map(r => r.label)).toEqual(['Follow up']);
  });

  it('returns exactly one reason ("Needs guardian") for a minor with no linked guardian and no other issue', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: true, hasOutstandingFee: false };
    const reasons = getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, NO_SHOW_IDS);
    expect(reasons.map(r => r.label)).toEqual(['Needs guardian']);
  });

  it('returns exactly one reason ("Fee due") for a student with only an outstanding fee, including the amount in its title', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: true, outstandingFeeAmount: 50 };
    const reasons = getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, NO_SHOW_IDS);
    expect(reasons).toEqual([{ label: 'Fee due', title: 'Outstanding fee: $50.00' }]);
  });

  it('returns exactly one reason ("No-show follow-up") for a student only present in the no-show alert set', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: false };
    const reasons = getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, new Set([student.id]));
    expect(reasons.map(r => r.label)).toEqual(['No-show follow-up']);
  });

  // student-dob-optional (rule 5): a student with no date of birth on
  // file gets a "Birth date missing" flag, same mechanism as every other
  // reason here - shown in both the Students list and StudentModal's
  // detail view since both already share this one function.
  it('returns exactly one reason ("Birth date missing") for a student with no date of birth on file and no other issue', () => {
    const student = { ...BASE_STUDENT, dateOfBirth: undefined, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: false };
    const reasons = getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, NO_SHOW_IDS);
    expect(reasons.map(r => r.label)).toEqual(['Birth date missing']);
  });

  it('returns no "Birth date missing" reason once a date of birth is on file', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: false };
    const reasons = getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, NO_SHOW_IDS);
    expect(reasons.map(r => r.label)).not.toContain('Birth date missing');
  });

  it('returns ALL applicable reasons at once, not just the first, for a student flagged by every check', () => {
    const student = { ...BASE_STUDENT, dateOfBirth: undefined, activeEnrollment: BASE_ENROLLMENT, needsGuardian: true, hasOutstandingFee: true, outstandingFeeAmount: 50 };
    const lessons = [lesson({ id: 'l1', date: daysAgo(3), status: 'no_show' })];
    const reasons = getNeedsAttentionReasons(student, lessons, NOW, new Set([student.id]));
    expect(reasons.map(r => r.label)).toEqual(['Follow up', 'Needs guardian', 'Birth date missing', 'Fee due', 'No-show follow-up']);
  });
});

describe('getCloseOutLabel - Drop student (docs/ARCHITECTURE.md section 67)', () => {
  const closeOut = {
    id: 'co-1',
    reasonCode: 'moved_away',
    note: null,
    closedOnDate: '2026-12-03',
    closedByName: 'Devon Ashby',
    lessonsCancelled: 2,
    amountWrittenOff: 0,
    amountKeptOwed: 150,
    archived: false,
  };

  it('is null for a student who was never closed out', () => {
    expect(getCloseOutLabel({ closeOut: null, paymentSummary: undefined })).toBeNull();
  });

  it('shows what is still owed while a balance remains (string numerics coerced, ".00" trimmed)', () => {
    const paymentSummary = { outstandingBalance: '150.00' as unknown as number } as Student['paymentSummary'];
    expect(getCloseOutLabel({ closeOut, paymentSummary })).toBe('Dropped - owes $150');
    expect(
      getCloseOutLabel({ closeOut, paymentSummary: { outstandingBalance: 42.5 } as Student['paymentSummary'] })
    ).toBe('Dropped - owes $42.50');
  });

  it('prefers the Balance box figures when present, and names a credit to refund', () => {
    const paymentSummary = { outstandingBalance: 0 } as Student['paymentSummary'];
    expect(
      getCloseOutLabel({ closeOut, paymentSummary, balance: { owed: 0, credit: 200, unknown: false, hasMoneyHistory: true } })
    ).toBe('Dropped - $200 credit to refund');
    expect(
      getCloseOutLabel({ closeOut, paymentSummary, balance: { owed: 75, credit: 0, unknown: false, hasMoneyHistory: true } })
    ).toBe('Dropped - owes $75');
  });

  it('shows the reason once nothing is owed', () => {
    expect(
      getCloseOutLabel({ closeOut, paymentSummary: { outstandingBalance: 0 } as Student['paymentSummary'] })
    ).toBe('Dropped - Moved away');
  });

  it('computeStudentStatus reports "Dropped" with the label as the reason', () => {
    const student = {
      ...BASE_STUDENT,
      closeOut,
      paymentSummary: { outstandingBalance: 150 },
    } as unknown as Student;
    const info = computeStudentStatus(student, [], NOW, null);
    expect(info.displayStatus).toBe('Dropped');
    expect(info.reason).toBe('Dropped - owes $150');
  });
});

describe('computeDeStatus - a withdrawn DE enrollment is over, not "in progress"', () => {
  const base = {
    id: 'de-1',
    completed: false,
    deDeliveryMode: 'online' as const,
    manualCompletedHours: 12,
    cohortName: null,
    awaitingCertificate: false,
  };

  it('shows "Withdrawn" instead of "12 hours logged"', () => {
    expect(computeDeStatus({ ...base, status: 'withdrawn' })).toMatchObject({ status: 'withdrawn', displayStatus: 'Withdrawn' });
  });

  it('an active one still shows its hours', () => {
    expect(computeDeStatus({ ...base, status: 'active' }).displayStatus).toBe('12 hours logged');
  });
});

