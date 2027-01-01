import { describe, it, expect } from 'vitest';
import { studentNeedsFollowup, getFollowupReason, computeStudentStatus, getCloseOutLabel, getNeedsAttentionReasons } from './studentStatus';
import type { Student, Lesson, ActiveEnrollmentSummary } from '@/types';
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
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00')).toBe(true);
  });

  it('does NOT flag a student with a cancelled lesson 3 days ago once a future lesson is booked', () => {
    const lessons = [
      lesson({ id: 'l1', date: daysAgo(3), status: 'cancelled' }),
      lesson({ id: 'l2', date: daysFromNow(5), status: 'scheduled' }),
    ];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00')).toBe(false);
  });

  it('flags a student with a no-show lesson 3 days ago and no upcoming lesson', () => {
    const lessons = [lesson({ id: 'l1', date: daysAgo(3), status: 'no_show' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00')).toBe(true);
  });

  it('does NOT flag a student with a no-show lesson 3 days ago once a future lesson is booked', () => {
    const lessons = [
      lesson({ id: 'l1', date: daysAgo(3), status: 'no_show' }),
      lesson({ id: 'l2', date: daysFromNow(5), status: 'scheduled' }),
    ];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00')).toBe(false);
  });

  it('still flags a student whose cancellation is within 14 days even with an unrelated past completed lesson', () => {
    const lessons = [
      lesson({ id: 'l1', date: daysAgo(20), status: 'completed' }),
      lesson({ id: 'l2', date: daysAgo(10), status: 'cancelled' }),
    ];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00')).toBe(true);
  });

  it('does not flag once the cancellation is older than 14 days (falls through to the gap-check clause instead)', () => {
    const lessons = [lesson({ id: 'l1', date: daysAgo(20), status: 'cancelled' })];
    // No completed lesson exists, so the 14-60 day gap clause has nothing
    // to compare against either - overall result is "not flagged" via this path.
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00')).toBe(false);
  });
});

describe('studentNeedsFollowup - other branches (baseline coverage)', () => {
  it('never flags a student with no active enrollment', () => {
    const lessons = [lesson({ date: daysAgo(3), status: 'cancelled' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, null, '00:00')).toBe(false);
  });

  it('never flags a completed enrollment regardless of lesson history', () => {
    const completedEnrollment = { ...BASE_ENROLLMENT, completed: true };
    const lessons = [lesson({ date: daysAgo(3), status: 'cancelled' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, completedEnrollment, '00:00')).toBe(false);
  });

  it('never flags a withdrawn, inactive, or suspended enrollment regardless of lesson history', () => {
    const lessons = [lesson({ date: daysAgo(3), status: 'cancelled' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, { ...BASE_ENROLLMENT, status: 'withdrawn' }, '00:00')).toBe(false);
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, { ...BASE_ENROLLMENT, status: 'inactive' }, '00:00')).toBe(false);
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, { ...BASE_ENROLLMENT, status: 'suspended' }, '00:00')).toBe(false);
  });

  it('flags a student whose learner permit has expired, unconditionally', () => {
    const expiredStudent = { ...BASE_STUDENT, learnerPermitExpiration: daysAgo(1) };
    expect(studentNeedsFollowup(expiredStudent, [], NOW, BASE_ENROLLMENT, '00:00')).toBe(true);
  });

  it('does not flag a student contacted within the last 7 days, even with a recent cancellation', () => {
    const contactedStudent = { ...BASE_STUDENT, lastContactedAt: daysAgo(2) };
    const lessons = [lesson({ date: daysAgo(3), status: 'cancelled' })];
    expect(studentNeedsFollowup(contactedStudent, lessons, NOW, BASE_ENROLLMENT, '00:00')).toBe(false);
  });

  it('flags a new student with zero lessons enrolled more than 7 days ago', () => {
    const newEnrollment = { ...BASE_ENROLLMENT, enrollmentDate: daysAgo(10) };
    expect(studentNeedsFollowup(BASE_STUDENT, [], NOW, newEnrollment, '00:00')).toBe(true);
  });

  it('does not flag a new student with zero lessons enrolled within the last 7 days', () => {
    const newEnrollment = { ...BASE_ENROLLMENT, enrollmentDate: daysAgo(2) };
    expect(studentNeedsFollowup(BASE_STUDENT, [], NOW, newEnrollment, '00:00')).toBe(false);
  });

  it('flags a student with a 14-60 day gap since their last completed lesson and no upcoming lesson', () => {
    const lessons = [lesson({ date: daysAgo(30), status: 'completed' })];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00')).toBe(true);
  });

  it('does not flag a student with a 14-60 day gap if a future lesson is already booked', () => {
    const lessons = [
      lesson({ id: 'l1', date: daysAgo(30), status: 'completed' }),
      lesson({ id: 'l2', date: daysFromNow(5), status: 'scheduled' }),
    ];
    expect(studentNeedsFollowup(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00')).toBe(false);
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
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00');
    expect(info.status).not.toBe('needs_attention');
  });

  it('a student with a recent cancellation and no replacement is still "needs_attention"', () => {
    const lessons = [lesson({ id: 'l1', date: daysAgo(3), status: 'cancelled' })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00');
    expect(info.status).toBe('needs_attention');
  });

  it('a student with no active enrollment (prior one completed, no new one started) resolves to inactive, not a crash', () => {
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, null, '00:00');
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('No Active Enrollment');
  });

  it('a student whose active enrollment is completed resolves to "completed", surfacing the completion reason', () => {
    const completedEnrollment = { ...BASE_ENROLLMENT, completed: true, completionReason: 'Passed road test' };
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, completedEnrollment, '00:00');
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
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, withdrawnEnrollment, '00:00');
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Dropped');
    expect(info.reason).toBe('Moved out of state');
  });

  it('a student whose enrollment is withdrawn with no recorded reason falls back to a generic "Student withdrew" reason', () => {
    const withdrawnEnrollment = { ...BASE_ENROLLMENT, status: 'withdrawn' as const, withdrawnReason: null };
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, withdrawnEnrollment, '00:00');
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Dropped');
    expect(info.reason).toBe('Student withdrew');
  });

  it('a student whose enrollment is suspended resolves to "Suspended"', () => {
    const suspendedEnrollment = { ...BASE_ENROLLMENT, status: 'suspended' as const };
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, suspendedEnrollment, '00:00');
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Suspended');
  });

  it('a student whose enrollment is inactive resolves to a neutral "Inactive" - not the withdrawal language', () => {
    const inactiveEnrollment = { ...BASE_ENROLLMENT, status: 'inactive' as const };
    const info = computeStudentStatus(BASE_STUDENT, [], NOW, inactiveEnrollment, '00:00');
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
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00');
    expect(info.status).toBe('scheduled');
    expect(info.displayStatus).toBe('Scheduled (2)');
    expect(info.upcomingLessonCount).toBe(2);
  });

  it('"Ready to Book" never carries actionRequired - it is the calm between-lessons state, not a flag', () => {
    // A completed lesson recent enough to be past the 14-60 day
    // needs_attention gap window, with no upcoming lesson - the plain
    // "ready to book, needs scheduling" state, not an urgent flag.
    const lessons = [lesson({ status: 'completed', date: daysAgo(3) })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00');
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
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, completedEnrollment, '00:00');
    expect(info.status).toBe('completed');
    expect(info.displayStatus).toBe('Completed');
  });

  it('a withdrawn enrollment quiet for 60+ days still shows "Dropped", not "Inactive"', () => {
    const withdrawnEnrollment = { ...BASE_ENROLLMENT, status: 'withdrawn' as const, withdrawnReason: 'Moved out of state' };
    const lessons = [lesson({ status: 'completed', date: daysAgo(70) })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, withdrawnEnrollment, '00:00');
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Dropped');
  });

  it('a suspended enrollment quiet for 60+ days still shows "Suspended", not the generic "Inactive"', () => {
    const suspendedEnrollment = { ...BASE_ENROLLMENT, status: 'suspended' as const };
    const lessons = [lesson({ status: 'completed', date: daysAgo(70) })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, suspendedEnrollment, '00:00');
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Suspended');
  });

  it('an ACTIVE, not-completed enrollment quiet for 60+ days still correctly raises "Inactive" - the check is scoped, not removed', () => {
    const lessons = [lesson({ status: 'completed', date: daysAgo(70) })];
    const info = computeStudentStatus(BASE_STUDENT, lessons, NOW, BASE_ENROLLMENT, '00:00');
    expect(info.status).toBe('inactive');
    expect(info.displayStatus).toBe('Inactive');
    expect(info.reason).toMatch(/no activity for 70 days/i);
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
    expect(getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, NO_SHOW_IDS, '00:00')).toEqual([]);
  });

  it('returns exactly one reason ("Follow up") for a student flagged only by studentNeedsFollowup', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: false };
    const lessons = [lesson({ id: 'l1', date: daysAgo(3), status: 'cancelled' })];
    const reasons = getNeedsAttentionReasons(student, lessons, NOW, NO_SHOW_IDS, '00:00');
    expect(reasons.map(r => r.label)).toEqual(['Follow up']);
  });

  it('returns exactly one reason ("Needs guardian") for a minor with no linked guardian and no other issue', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: true, hasOutstandingFee: false };
    const reasons = getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, NO_SHOW_IDS, '00:00');
    expect(reasons.map(r => r.label)).toEqual(['Needs guardian']);
  });

  it('returns exactly one reason ("Fee due") for a student with only an outstanding fee, including the amount in its title', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: true, outstandingFeeAmount: 50 };
    const reasons = getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, NO_SHOW_IDS, '00:00');
    expect(reasons).toEqual([{ label: 'Fee due', title: 'Outstanding fee: $50.00' }]);
  });

  it('returns exactly one reason ("No-show follow-up") for a student only present in the no-show alert set', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: false };
    const reasons = getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, new Set([student.id]), '00:00');
    expect(reasons.map(r => r.label)).toEqual(['No-show follow-up']);
  });

  // student-dob-optional (rule 5): a student with no date of birth on
  // file gets a "Birth date missing" flag, same mechanism as every other
  // reason here - shown in both the Students list and StudentModal's
  // detail view since both already share this one function.
  it('returns exactly one reason ("Birth date missing") for a student with no date of birth on file and no other issue', () => {
    const student = { ...BASE_STUDENT, dateOfBirth: undefined, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: false };
    const reasons = getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, NO_SHOW_IDS, '00:00');
    expect(reasons.map(r => r.label)).toEqual(['Birth date missing']);
  });

  it('returns no "Birth date missing" reason once a date of birth is on file', () => {
    const student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, needsGuardian: false, hasOutstandingFee: false };
    const reasons = getNeedsAttentionReasons(student, CLEAN_LESSONS, NOW, NO_SHOW_IDS, '00:00');
    expect(reasons.map(r => r.label)).not.toContain('Birth date missing');
  });

  it('returns ALL applicable reasons at once, not just the first, for a student flagged by every check', () => {
    const student = { ...BASE_STUDENT, dateOfBirth: undefined, activeEnrollment: BASE_ENROLLMENT, needsGuardian: true, hasOutstandingFee: true, outstandingFeeAmount: 50 };
    const lessons = [lesson({ id: 'l1', date: daysAgo(3), status: 'no_show' })];
    const reasons = getNeedsAttentionReasons(student, lessons, NOW, new Set([student.id]), '00:00');
    expect(reasons.map(r => r.label)).toEqual(['Follow up', 'Needs guardian', 'Birth date missing', 'Fee due', 'No-show follow-up']);
  });
});

// Finish stays until the program is marked complete (docs/ARCHITECTURE.md §108).
// Every single situation is in backend/src/__tests__/fixtures/nextStepCases.json.
describe('all hours done and nothing on the calendar', () => {
  const progress = (percentComplete: number, track = 'hours') => ({ track, percentComplete, lessonsCompleted: 3 }) as unknown as Student['progress'];
  const allDone: Student = { ...BASE_STUDENT, activeEnrollment: BASE_ENROLLMENT, progress: progress(100), learnerPermitExpiration: daysAgo(30) };
  const ended = (days: number, more: Lesson[] = []) => [lesson({ id: 'l1', date: daysAgo(days), status: 'completed' }), ...more];
  const FINISH = { status: 'ready_to_book', displayStatus: 'All hours done', reason: 'Mark the program complete' };

  it.each([0, 13, 14, 60, 61, 200])('%i days after the last lesson, with an expired permit: nothing to call about, never inactive', (days) => {
    const lessons = ended(days, [lesson({ id: 'l2', date: daysAgo(Math.min(days, 3)), status: 'no_show' })]);
    expect(computeStudentStatus(allDone, lessons, NOW, BASE_ENROLLMENT, '00:00')).toEqual(FINISH);
    expect(studentNeedsFollowup(allDone, lessons, NOW, BASE_ENROLLMENT, '00:00')).toBe(false);
    expect(getFollowupReason(allDone, lessons, NOW, BASE_ENROLLMENT)).toBe('Mark the program complete');
    expect(getNeedsAttentionReasons(allDone, lessons, NOW, new Set(), '00:00')).toEqual([]);
  });

  it('a lesson of somebody else does not count, one of their own does', () => {
    const theirs = lesson({ id: 'l3', studentId: 'student-2', date: daysFromNow(2), status: 'scheduled' });
    expect(computeStudentStatus(allDone, ended(61, [theirs]), NOW, BASE_ENROLLMENT, '00:00')).toEqual(FINISH);
    expect(computeStudentStatus(allDone, ended(61, [{ ...theirs, studentId: 'student-1' }]), NOW, BASE_ENROLLMENT, '00:00').displayStatus).toBe('Needs Attention');
  });

  it.each([['an hour short', progress(99)], ['an adult on the lessons track', progress(100, 'lessons')], ['no progress loaded', undefined]])('%s: as before', (_who, own) => {
    const student = { ...allDone, learnerPermitExpiration: undefined, progress: own };
    expect(computeStudentStatus(student, ended(14), NOW, BASE_ENROLLMENT, '00:00').status).toBe('needs_attention');
    expect(computeStudentStatus(student, ended(61), NOW, BASE_ENROLLMENT, '00:00')).toMatchObject({ status: 'inactive', displayStatus: 'Inactive' });
  });

  it.each(['suspended', 'inactive', 'withdrawn'] as const)('a %s program: as before', (status) => {
    expect(computeStudentStatus(allDone, ended(61), NOW, { ...BASE_ENROLLMENT, status }, '00:00').status).toBe('inactive');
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
    const info = computeStudentStatus(student, [], NOW, null, '00:00');
    expect(info.displayStatus).toBe('Dropped');
    expect(info.reason).toBe('Dropped - owes $150');
  });
});

