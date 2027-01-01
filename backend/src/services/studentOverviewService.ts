/**
 * The Students page (docs/ARCHITECTURE.md §108): every student of the
 * school with their next step, the whole-school counts, the order and the
 * page. Read-only.
 *
 * The rule is utils/studentNextStep.ts, the row is studentService's own
 * (the fields of GET /students), the money is student.balance from
 * balanceService. This file only loads, filters, sorts and cuts a page.
 * Every query is one per school, never one per student - or, for a student's
 * own page (§111, getOverviewOfStudent), the same query for that one student.
 */

import { query } from '../config/database';
import type {
  FinishingProgram,
  ReadyToFinish,
  Student,
  StudentGroup,
  StudentLifecycleStatus,
  StudentNextLesson,
  StudentOverviewCounts,
  StudentStepFields,
} from '../types';
import { createLogger } from '../utils/logger';
import { addTenantDays, resolveTenantTimezone, tenantLocalDateSql, tenantToday, zonedWallClockToUtc } from '../utils/tenantTime';
import { countsAsDrivingSql } from '../utils/drivingLessons';
import { isUpcomingSql } from '../utils/upcomingLessons';
import { dateOnly } from '../utils/instructorStudentView';
import { contactedLately, LessonFacts, NextCall, markFirst, nextCallOf, NextStepFacts, NextStepResult, nextStepFor, NO_LESSONS } from '../utils/studentNextStep';
import { poolQueryable } from './balanceService';
import { studentLifecycleFor, studentLifecycleSql } from './closeOutRecords';
import { getStudentsWithActiveNoShowAlert, loadLessonsToMark } from './dashboardService';
import { loadDeleteBlockers } from './studentDeleteRule';
import { calculateAge } from './studentProgressService';
import { getStudentsOnList, type InstructorStanding } from './instructorStudents';
import { getStudentsForOverview } from './studentService';
import { getTenantSettings } from './tenantService';

const logger = createLogger('StudentOverviewService');

export const OVERVIEW_STATUSES = ['active', 'dropped', 'completed', 'archived'] as const;
export const OVERVIEW_STEPS = ['mark', 'finish', 'book', 'pay', 'call'] as const;
export const OVERVIEW_PROGRAMS = ['btw', 'de'] as const;
export const OVERVIEW_SORTS = ['next_step', 'name', 'newest', 'oldest', 'last_lesson', 'progress'] as const;
/** The lists other pages link to. */
export const OVERVIEW_ONLY = ['no_show', 'turning_18', 'needs_guardian'] as const;
export const OVERVIEW_GROUPS = ['finish', 'next', 'track', 'quiet'] as const;

export interface OverviewFilters {
  /** Left out: active, or with `only` or step `mark` every student that list is about. */
  status?: StudentLifecycleStatus;
  step?: (typeof OVERVIEW_STEPS)[number];
  program?: (typeof OVERVIEW_PROGRAMS)[number];
  only?: (typeof OVERVIEW_ONLY)[number];
  group?: StudentGroup;
  sort: (typeof OVERVIEW_SORTS)[number];
  page: number;
  limit: number;
}

export interface StudentOverview {
  rows: { student: Student; step: StudentStepFields }[];
  total: number;
  counts: StudentOverviewCounts;
  /** When a lesson of today ends next and this answer is no longer right (HH:MM:SS). Not for an instructor. */
  lessonEndsAt?: string | null;
  /** For an instructor, how each of their students stands with them (§28). */
  standings: ReadonlyMap<string, InstructorStanding>;
}

/** The step, and the day they were contacted while the 7 days run (§108). */
type StepNow = Omit<NextStepResult, 'group'> & { group: StudentGroup | null; contactedOn: string | null };

/** What the sorts need, also for a student not fully loaded yet. */
interface Entry {
  id: string;
  firstName: string | null;
  lastName: string | null;
  fullName: string;
  createdAt: Date;
  lastCompleted: string | null;
  percentComplete: number;
  student?: Student;
  step?: StepNow;
  nextLesson?: StudentNextLesson | null;
}

const PROGRAM_TYPES = { btw: 'driver_training', de: 'driver_education' } as const;

/** For a student's own page: the same query, for that student alone. */
const onlyStudent = (column: string, studentId: string | undefined, params: unknown[]): string =>
  studentId ? `AND ${column} = $${params.push(studentId)}` : '';

/** What SQL can sum up. `toMark` comes from the one rule in dashboardService. extraFirstTaken: firstTaken, of the extra lessons going on (§135). */
type SummedLessons = Omit<LessonFacts, 'toMark'> & { extraFirstTaken: string | null };
async function loadLessonFacts(tenantId: string, today: string, studentId?: string): Promise<Map<string, SummedLessons>> {
  const params: unknown[] = [tenantId, today];
  const { rows } = await query(
    `SELECT e.student_id,
            COUNT(*)::int AS total,
            (COUNT(*) FILTER (WHERE l.status = 'scheduled'))::int AS scheduled,
            (COUNT(*) FILTER (WHERE ${isUpcomingSql('l', 2)}))::int AS upcoming,
            (COUNT(*) FILTER (WHERE l.status = 'scheduled' AND ${countsAsDrivingSql('l')}))::int AS driving_scheduled,
            (COUNT(*) FILTER (WHERE ${isUpcomingSql('l', 2)} AND ${countsAsDrivingSql('l')}))::int AS driving_upcoming,
            (MAX(l.date) FILTER (WHERE l.status IN ('completed', 'cancelled', 'no_show')))::text AS last_past,
            (MAX(l.date) FILTER (WHERE l.status = 'completed'))::text AS last_completed,
            (MAX(l.date) FILTER (WHERE l.status = 'cancelled'))::text AS last_cancelled,
            (MAX(l.date) FILTER (WHERE l.status = 'no_show'))::text AS last_no_show,
            (MIN(l.date) FILTER (WHERE l.status = 'completed'
                                    OR (l.status = 'scheduled' AND l.date <= $2::date)))::text AS first_taken,
            (MIN(l.date) FILTER (WHERE e.is_extra AND e.status = 'active'
                                    AND (l.status = 'completed' OR (l.status = 'scheduled' AND l.date <= $2::date))))::text AS extra_first_taken
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 ${onlyStudent('e.student_id', studentId, params)}
     GROUP BY e.student_id`,
    params
  );
  return new Map(
    rows.map((r) => {
      const missedByStudent = r.last_no_show && (!r.last_cancelled || r.last_no_show >= r.last_cancelled);
      const lastMissed: LessonFacts['lastMissed'] = missedByStudent
        ? { date: r.last_no_show, status: 'no_show' }
        : r.last_cancelled
          ? { date: r.last_cancelled, status: 'cancelled' }
          : null;
      const facts: SummedLessons = {
        total: r.total,
        scheduled: r.scheduled,
        upcoming: r.upcoming,
        drivingScheduled: r.driving_scheduled,
        drivingUpcoming: r.driving_upcoming,
        lastPast: r.last_past,
        lastCompleted: r.last_completed,
        lastMissed,
        firstTaken: r.first_taken,
        extraFirstTaken: r.extra_first_taken,
      };
      return [r.student_id as string, facts];
    })
  );
}

/** `over`: the lessons to mark. One of today that is over is no next lesson any more. */
async function loadNextLessons(tenantId: string, today: string, over: string[], studentId?: string) {
  const params: unknown[] = [tenantId, today, over];
  const { rows } = await query(
    `SELECT DISTINCT ON (e.student_id)
            e.student_id, l.id, l.date::text AS date, l.start_time, l.end_time, l.instructor_id,
            i.full_name AS instructor_name
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
     LEFT JOIN instructors i ON i.id = l.instructor_id AND i.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 AND ${isUpcomingSql('l', 2)} AND l.id <> ALL($3::uuid[]) ${onlyStudent('e.student_id', studentId, params)}
     ORDER BY e.student_id, l.date, l.start_time, l.id`,
    params
  );
  return new Map(
    rows.map((r) => [
      r.student_id as string,
      {
        instructorId: r.instructor_id as string,
        lesson: {
          id: r.id,
          date: r.date,
          startTime: r.start_time,
          endTime: r.end_time,
          instructorName: r.instructor_name,
        } as StudentNextLesson,
      },
    ])
  );
}

/** The day each unpaid fee is from: the oldest per student. */
async function loadFeeDays(tenantId: string, timezone: string, studentId?: string): Promise<Map<string, string>> {
  const params: unknown[] = [tenantId, timezone];
  const { rows } = await query(
    `SELECT student_id, MIN(${tenantLocalDateSql('created_at', 2)}) AS since
     FROM fee_flags
     WHERE tenant_id = $1 AND status = 'outstanding' ${onlyStudent('student_id', studentId, params)}
     GROUP BY student_id`,
    params
  );
  return new Map(rows.map((r) => [r.student_id, r.since]));
}

async function countLifecycles(tenantId: string, program: OverviewFilters['program']) {
  const counts: Record<StudentLifecycleStatus, number> = { active: 0, dropped: 0, completed: 0, archived: 0 };
  const { rows } = await query(
    `SELECT lifecycle, COUNT(*)::int AS n
     FROM (SELECT ${studentLifecycleSql('s')} AS lifecycle
           FROM students s
           WHERE s.tenant_id = $1 ${program ? programSql : ''}) t
     GROUP BY lifecycle`,
    program ? [tenantId, PROGRAM_TYPES[program]] : [tenantId]
  );
  for (const row of rows) counts[row.lifecycle as StudentLifecycleStatus] = row.n;
  return counts;
}

const programSql = `AND EXISTS (SELECT 1 FROM enrollments pe
                                WHERE pe.tenant_id = s.tenant_id AND pe.student_id = s.id AND pe.program_type = $2)`;

/** A dropped, completed or archived list, light: only what the sorts need. */
async function loadLightEntries(
  tenantId: string,
  status: StudentLifecycleStatus,
  program: OverviewFilters['program']
): Promise<Entry[]> {
  const params: unknown[] = [tenantId];
  if (program) params.push(PROGRAM_TYPES[program]);
  params.push(status);
  const { rows } = await query(
    `SELECT s.id, s.first_name, s.last_name, s.full_name, s.created_at, lt.last_completed
     FROM students s
     LEFT JOIN (
       SELECT e.student_id, MAX(l.date)::text AS last_completed
       FROM lessons l
       JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
       WHERE l.tenant_id = $1 AND l.status = 'completed'
       GROUP BY e.student_id
     ) lt ON lt.student_id = s.id
     WHERE s.tenant_id = $1 ${program ? programSql : ''} AND (${studentLifecycleSql('s')}) = $${params.length}`,
    params
  );
  return rows.map((r) => ({
    id: r.id,
    firstName: r.first_name,
    lastName: r.last_name,
    fullName: r.full_name ?? '',
    createdAt: r.created_at,
    lastCompleted: r.last_completed,
    percentComplete: 0,
  }));
}

function percentComplete(student: Student): number {
  if (student.progress) return student.progress.percentComplete ?? 0;
  const de = student.deEnrollment;
  if (de?.completed) return 100;
  return (de?.classroomAttendance?.attendedCurriculumDays.length ?? 0) * 25;
}

/**
 * On the hours track, 18 by now, and not enough hours booked to finish -
 * the rule of frontend/src/utils/turning18.ts, for Home's link.
 */
function isTurning18(student: Student, timezone: string): boolean {
  const p = student.progress;
  if (!p || p.track !== 'hours' || p.needsDateOfBirth) return false;
  const age = calculateAge(student.dateOfBirth, timezone);
  return age !== null && age >= 18 && (p.hoursToBook ?? 0) > 0;
}

const text = (a: string, b: string) => a.localeCompare(b, 'en');
const nameKey = (e: Entry) => (e.lastName ? `${e.lastName}${e.firstName ?? ''}` : e.fullName);
const byName = (a: Entry, b: Entry) => text(nameKey(a), nameKey(b));
/** Earliest first; without one, last. */
const byDay = (a: string | null | undefined, b: string | null | undefined) =>
  a === b || (!a && !b) ? 0 : !a ? 1 : !b ? -1 : a < b ? -1 : 1;

const STEP_ORDER = ['book', 'pay', 'add', 'finish'];

/** The steps that need attention, the oldest first within each. */
const ATTENTION_ORDER = ['mark', 'call', 'pay'];
const ON_TRACK = 7;

/** Where a student stands in the default order; lower comes first. */
function rank({ step }: Entry): number {
  if (!step) return 9;
  if (step.group === 'finish') return -1;
  if (step.group === 'quiet') return 8;
  if (!step.nextStep) return ON_TRACK;
  if (step.attention) return ATTENTION_ORDER.indexOf(step.nextStep);
  return ATTENTION_ORDER.length + STEP_ORDER.indexOf(step.nextStep);
}

const SORTS: Record<OverviewFilters['sort'], (a: Entry, b: Entry) => number> = {
  next_step: (a, b) => {
    const at = rank(a);
    if (at !== rank(b)) return at - rank(b);
    if (at >= 0 && at < ATTENTION_ORDER.length) return byDay(a.step!.since, b.step!.since) || byName(a, b);
    if (at === ON_TRACK) {
      const start = (e: Entry) => e.nextLesson && `${e.nextLesson.date} ${e.nextLesson.startTime}`;
      return byDay(start(a), start(b)) || byName(a, b);
    }
    return byName(a, b);
  },
  name: byName,
  newest: (a, b) => b.createdAt.getTime() - a.createdAt.getTime(),
  oldest: (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  last_lesson: (a, b) => byDay(a.lastCompleted, b.lastCompleted) || byName(a, b),
  progress: (a, b) => b.percentComplete - a.percentComplete || byName(a, b),
};

/**
 * `instructor` set (even without an id inside the object): an instructor
 * asks. They get their own students only, and nothing in the answer comes
 * from money, birth dates or guardians - what §72 hides from them.
 * `mayDelete`: an owner or admin asks, and only they hear who can be deleted.
 * `mayFinish`: the office asks. For anyone else a student ready to finish is one
 * of "Next step", as they always were: no group, no count and no filter of it.
 * `mayMark`: the office asks. A viewer reads that a lesson waits to be marked, but
 * gets no count and no filter of it; an instructor hears nothing of it here (§108).
 */
interface OverviewViewer {
  instructor?: { instructorId: string | undefined };
  mayDelete?: boolean;
  mayFinish?: boolean;
  mayMark?: boolean;
}

/** `canDelete` of these students (§126), or nothing for who may not delete. */
async function loadCanDelete(tenantId: string, { mayDelete }: OverviewViewer, studentIds: string[]) {
  if (!mayDelete) return () => ({});
  const blockers = await loadDeleteBlockers(poolQueryable, tenantId, studentIds);
  return (id: string) => ({ canDelete: !blockers.has(id) });
}

/** What the rule looks at: of the whole school, or of one student. */
async function loadStepFacts(tenantId: string, { instructor, mayFinish }: OverviewViewer, studentId?: string) {
  const settings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(settings?.timezone);
  const today = tenantToday(timezone);
  const todayStart = zonedWallClockToUtc(today, '00:00', timezone);

  const { waiting, nextEnd } = instructor ? { waiting: [], nextEnd: null } : await loadLessonsToMark(tenantId, timezone, { studentId });
  const toMarkOf = new Map<string, StudentNextLesson[]>();
  for (const { lesson } of waiting) {
    const { id, date, startTime, endTime, instructorName } = lesson;
    toMarkOf.set(lesson.studentId, [...(toMarkOf.get(lesson.studentId) ?? []), { id, date, startTime, endTime, instructorName }]);
  }
  const toMarkFacts = (id: string): LessonFacts['toMark'] => {
    const lessons = toMarkOf.get(id);
    return lessons ? { count: lessons.length, date: lessons[0].date, startTime: lessons[0].startTime } : null;
  };

  const [lessonFacts, nextLessons, feeDays, alerts] = await Promise.all([
    loadLessonFacts(tenantId, today, studentId),
    loadNextLessons(tenantId, today, waiting.map(({ lesson }) => lesson.id), studentId),
    loadFeeDays(tenantId, timezone, studentId),
    instructor ? Promise.resolve([]) : getStudentsWithActiveNoShowAlert(tenantId, studentId),
  ]);
  const alertOf = new Map(
    alerts.map((a) => [a.studentId, { notificationId: a.notificationId, date: dateOnly(a.noShowDate)! }])
  );

  const factsOf = (student: Student): NextStepFacts | undefined => {
    if (student.lifecycleStatus !== 'active') return undefined;
    const { activeEnrollment: btw, deEnrollment: de, progress } = student;
    const fee =
      !instructor && student.hasOutstandingFee
        ? { amount: Number(student.outstandingFeeAmount), since: feeDays.get(student.id) ?? today }
        : null;
    const { extraFirstTaken = null, ...summed } = lessonFacts.get(student.id) ?? { ...NO_LESSONS, extraFirstTaken: null };
    const extra = !!student.extraLessons;
    return {
      today,
      todayStart,
      extra,
      hasBirthDate: instructor ? true : !!student.dateOfBirth,
      needsGuardian: instructor ? false : student.needsGuardian === true,
      permitExpiration: dateOnly(student.learnerPermitExpiration),
      lastContactedAt: student.lastContactedAt ?? null,
      btw: btw
        ? {
            status: btw.status,
            completed: btw.completed === true,
            enrollmentDate: dateOnly(btw.enrollmentDate) ?? today,
            hoursDone: progress?.track === 'hours' && progress.percentComplete >= 100,
          }
        : null,
      de: de
        ? {
            status: de.status,
            completed: de.completed === true,
            allDaysAttended: de.deDeliveryMode === 'classroom' && de.classroomAttendance?.isComplete === true,
          }
        : null,
      // What is owed now is for the extra lessons, not for a lesson of a year ago.
      lessons: { ...summed, ...(extra && { firstTaken: extraFirstTaken }), toMark: toMarkFacts(student.id) },
      owed: instructor ? 0 : (student.balance?.owed ?? 0),
      fee,
      noShowFollowUp: alertOf.get(student.id)?.date ?? null,
    };
  };
  /**
   * Dropping, completing and archiving leave a lesson that is over as it is, and
   * Home goes on asking for it. So it is a step for such a student too, the only one.
   */
  const closedStepOf = (id: string): StepNow | undefined => {
    const toMark = toMarkFacts(id);
    return toMark
      ? { ...markFirst(toMark), group: null, fits: { mark: true, call: false, pay: false, book: false, finish: false }, callFor: null, contactedOn: null }
      : undefined;
  };
  const stepOf = (student: Student): StepNow | undefined => {
    const now = factsOf(student);
    if (!now) return closedStepOf(student.id);
    const step = nextStepFor(now);
    const group = step.group === 'finish' && !mayFinish ? 'next' : step.group;
    return { ...step, group, contactedOn: contactedLately(now) ? tenantToday(timezone, new Date(now.lastContactedAt!)) : null };
  };
  /** When they are to call again if nothing else happens (§108). */
  const nextCall = (student: Student): NextCall | null => {
    const now = factsOf(student);
    return now
      ? nextCallOf(now, (days) => {
          const day = addTenantDays(today, days, timezone);
          return { today: day, todayStart: zonedWallClockToUtc(day, '00:00', timezone) };
        })
      : null;
  };

  /** An instructor sees their own lessons only. */
  const nextLessonOf = (id: string): StudentNextLesson | null => {
    const next = nextLessons.get(id);
    return next && (!instructor || next.instructorId === instructor.instructorId) ? next.lesson : null;
  };

  /** The step fields of a row. Only an active student has one, but for a lesson to mark. */
  const fieldsOf = (id: string, step: StepNow | undefined): StudentStepFields => ({
    nextStep: step?.nextStep ?? null,
    attention: step?.attention ?? false,
    reason: step?.reason ?? null,
    nextLesson: nextLessonOf(id),
    ...(!instructor && { lessonsToMark: toMarkOf.get(id) ?? [] }),
    group: step?.group ?? null,
    scheduledLessons: lessonFacts.get(id)?.scheduled ?? 0,
    scheduledDrivingLessons: lessonFacts.get(id)?.drivingScheduled ?? 0,
    noShowAlert: alertOf.get(id) ?? null,
    // An instructor doesn't hear whom the office called.
    ...(!instructor && { contactedOn: step?.contactedOn ?? null }),
  });

  const certificates = settings?.enableCertificates === true;
  return { timezone, certificates, lessonFacts, alertOf, toMarkOf, lessonEndsAt: nextEnd, stepOf, closedStepOf, nextCall, nextLessonOf, fieldsOf };
}

/** An instructor's Students (§28), or the school's. The standings only for an instructor. */
const loadStudents = async (
  tenantId: string,
  { instructor }: OverviewViewer,
  scope: Parameters<typeof getStudentsForOverview>[1]
): Promise<{ students: Student[]; standings: ReadonlyMap<string, InstructorStanding> }> =>
  instructor
    ? getStudentsOnList(tenantId, instructor.instructorId, 'now')
    : { students: await getStudentsForOverview(tenantId, scope), standings: new Map() };

/**
 * One student as the Students page has them, for their own page (§111): the
 * same row by the same rule. null: not in this school, or not this
 * instructor's.
 */
export async function getOverviewOfStudent(
  tenantId: string,
  studentId: string,
  viewer: OverviewViewer = {}
): Promise<(StudentOverview['rows'][number] & Pick<StudentOverview, 'standings'>) | null> {
  const { students, standings } = await loadStudents(tenantId, viewer, { ids: [studentId] });
  const student = students.find((s) => s.id === studentId);
  if (!student) return null;
  const [{ timezone, certificates, stepOf, fieldsOf }, canDeleteOf] = await Promise.all([
    loadStepFacts(tenantId, viewer, studentId),
    loadCanDelete(tenantId, viewer, [studentId]),
  ]);
  const finishing = viewer.mayFinish && { finishing: await loadFinishing(tenantId, student, timezone, certificates) };
  return { student, step: { ...fieldsOf(studentId, stepOf(student)), ...canDeleteOf(studentId), ...finishing }, standings };
}

/**
 * What finishing each open program would lead to, for the question before it (§108).
 * Where the student stands then is the one rule of closeOutRecords; the certificate is
 * next exactly when the program would be on a list of Certificates (§13), and not with
 * fewer hours than the DMV asks for.
 */
async function loadFinishing(tenantId: string, student: Student, timezone: string, certificates: boolean): Promise<FinishingProgram[]> {
  const { rows } = await query(
    `SELECT e.id, e.program_type, e.status, e.completed IS TRUE AS completed, e.is_extra, e.de_delivery_mode,
            EXISTS (SELECT 1 FROM certificates c
                     WHERE c.enrollment_id = e.id AND c.tenant_id = e.tenant_id AND c.status = 'issued') AS has_certificate
       FROM enrollments e
      WHERE e.tenant_id = $1 AND e.student_id = $2
      ORDER BY e.enrollment_date, e.id`,
    [tenantId, student.id]
  );
  const age = calculateAge(student.dateOfBirth, timezone);
  // Extra lessons (§135) are never finished by a person.
  const isOpen = (e: (typeof rows)[number]) => e.status === 'active' && !e.completed && !e.is_extra;
  return rows.filter(isOpen).map((program) => {
    const others = rows.filter((e) => e !== program);
    const { progress } = student;
    const short = progress?.track === 'hours' && progress.percentComplete < 100;
    const wanted = program.program_type === 'driver_education' ? program.de_delivery_mode !== null : (age === null || age < 18) && !short;
    return {
      enrollmentId: program.id,
      lifecycle: studentLifecycleFor({
        archived: Boolean(student.archivedAt),
        hasActive: others.some((e) => e.status === 'active'),
        hasOpenWithdrawn: others.some((e) => e.status === 'withdrawn' && !e.completed),
        hasCompleted: true,
      }),
      otherOpen: others.find(isOpen)?.program_type ?? null,
      certificateNext: certificates && !program.has_certificate && wanted,
    };
  });
}

/**
 * Of these students, who is ready to finish behind the wheel now, by the rule of the
 * page: for the office that just marked their lesson completed (§108). It comes after
 * the save and never fails it.
 */
export async function readyToFinish(tenantId: string, studentIds: string[]): Promise<ReadyToFinish[]> {
  const ids = [...new Set(studentIds)];
  if (ids.length === 0) return [];
  try {
    const students = await stepReads.students(tenantId, { ids });
    const { stepOf } = await loadStepFacts(tenantId, { mayFinish: true }, ids.length === 1 ? ids[0] : undefined);
    return ids.flatMap((id) => {
      const student = students.find((s) => s.id === id);
      if (!student?.activeEnrollment || stepOf(student)?.reason?.code !== 'lessons_done') return [];
      return [{
        studentId: id,
        firstName: student.firstName?.trim() || student.fullName,
        fullName: student.fullName,
        enrollmentId: student.activeEnrollment.id,
        hoursRequired: Number(student.activeEnrollment.hoursRequired),
      }];
    });
  } catch (error) {
    logger.warn('Who is ready to finish could not be worked out (non-blocking)', { tenantId, error: error instanceof Error ? error.message : 'Unknown error' });
    return [];
  }
}

/** As an object, so that a test can make it fail. */
export const stepReads = { students: getStudentsForOverview };

/**
 * Is the student still to call, and if not, when again (§108)? By the rule of
 * the page. null: not in this school (any more).
 */
export async function whenToCall(tenantId: string, studentId: string): Promise<{ onList: boolean; back: NextCall | null } | null> {
  const student = (await getStudentsForOverview(tenantId, { ids: [studentId] })).find((s) => s.id === studentId);
  if (!student) return null;
  const { stepOf, nextCall } = await loadStepFacts(tenantId, {}, studentId);
  const onList = stepOf(student)?.fits.call === true;
  return { onList, back: onList ? null : nextCall(student) };
}

export async function getStudentOverview(
  tenantId: string,
  filters: OverviewFilters,
  viewer: OverviewViewer = {}
): Promise<StudentOverview> {
  const startedAt = Date.now();
  const { program, only, step: stepFilter, group, sort, page, limit } = filters;
  const status = filters.status ?? (only || stepFilter === 'mark' ? undefined : 'active');
  const { instructor } = viewer;

  // The active students are always read whole: the counts need every one.
  const wide = only === 'turning_18' || only === 'needs_guardian';
  const [{ students, standings }, facts, schoolLifecycle] = await Promise.all([
    loadStudents(tenantId, viewer, wide ? 'not_archived' : 'active'),
    loadStepFacts(tenantId, viewer),
    instructor ? Promise.resolve(null) : countLifecycles(tenantId, program),
  ]);
  const { timezone, lessonFacts, alertOf, toMarkOf, lessonEndsAt, stepOf, closedStepOf, nextLessonOf, fieldsOf } = facts;

  const entryOf = (student: Student): Entry => ({
    id: student.id,
    firstName: student.firstName,
    lastName: student.lastName,
    fullName: student.fullName ?? '',
    createdAt: new Date(student.createdAt),
    lastCompleted: lessonFacts.get(student.id)?.lastCompleted ?? null,
    percentComplete: percentComplete(student),
    student,
    step: stepOf(student),
    nextLesson: nextLessonOf(student.id),
  });

  const inProgram = ({ student }: Entry) =>
    !program || (program === 'btw' ? !!student?.activeEnrollment : !!student?.deEnrollment);
  const loaded = students.map(entryOf).filter(inProgram);
  const active = loaded.filter((e) => e.student!.lifecycleStatus === 'active');

  // To mark: whoever has such a lesson, as on Home, and not only the active students.
  const toMark = active.filter((e) => e.step!.fits.mark);
  if (viewer.mayMark) {
    const known = new Set(toMark.map((e) => e.id));
    const closed = await getStudentsForOverview(tenantId, { ids: [...toMarkOf.keys()].filter((id) => !known.has(id)) });
    toMark.push(...closed.map(entryOf).filter((e) => e.student!.lifecycleStatus !== 'active' && inProgram(e)));
  }

  let entries: Entry[];
  if (stepFilter === 'mark' && !only) {
    entries = toMark;
  } else if (only === 'no_show') {
    const activeById = new Map(active.map((e) => [e.id, e]));
    const others = await getStudentsForOverview(tenantId, {
      ids: instructor ? [] : [...alertOf.keys()].filter((id) => !activeById.has(id)),
    });
    entries = [...active.filter((e) => alertOf.has(e.id)), ...others.map(entryOf).filter(inProgram)];
  } else if (status === undefined || status === 'active' || instructor) {
    entries = status === 'active' ? active : loaded;
  } else {
    entries = (await loadLightEntries(tenantId, status, program)).map((e) => ({ ...e, step: closedStepOf(e.id) }));
    if (sort === 'progress') {
      const whole = await getStudentsForOverview(tenantId, { ids: entries.map((e) => e.id) });
      entries = whole.map(entryOf);
    }
  }
  if (status) entries = entries.filter((e) => !e.student || e.student.lifecycleStatus === status);
  if (only === 'turning_18') entries = entries.filter((e) => isTurning18(e.student!, timezone));
  if (only === 'needs_guardian') entries = instructor ? [] : entries.filter((e) => e.student!.needsGuardian === true);
  if (stepFilter) entries = entries.filter((e) => e.step?.fits[stepFilter]);

  const groups: Record<StudentGroup, number> = { finish: 0, next: 0, track: 0, quiet: 0 };
  for (const e of entries) if (e.step?.group) groups[e.step.group]++;
  if (group) entries = entries.filter((e) => e.step?.group === group);

  const compare = SORTS[sort];
  entries.sort((a, b) => compare(a, b) || (a.id < b.id ? -1 : 1));
  const total = entries.length;
  const cut = entries.slice((page - 1) * limit, page * limit);

  // Only the light lists still need their rows read.
  const missing = cut.filter((e) => !e.student).map((e) => e.id);
  const [late, canDeleteOf] = await Promise.all([
    getStudentsForOverview(tenantId, { ids: missing }),
    loadCanDelete(tenantId, viewer, cut.map((e) => e.id)),
  ]);
  const read = new Map(late.map((s) => [s.id, s]));

  const lifecycle = schoolLifecycle ?? { active: 0, dropped: 0, completed: 0, archived: 0 };
  if (instructor) for (const { student } of loaded) lifecycle[student!.lifecycleStatus ?? 'active']++;

  const result: StudentOverview = {
    rows: cut.flatMap((entry) => {
      const student = entry.student ?? read.get(entry.id);
      if (!student) return []; // deleted between the two reads
      return {
        student,
        step: { ...fieldsOf(entry.id, entry.step), nextLesson: entry.nextLesson ?? null, ...canDeleteOf(entry.id) },
      };
    }),
    total,
    standings,
    ...(!instructor && { lessonEndsAt }),
    counts: {
      lifecycle,
      toBook: active.filter((e) => e.step!.fits.book).length,
      toPay: instructor ? null : active.filter((e) => e.step!.fits.pay).length,
      followUp: active.filter((e) => e.step!.fits.call).length,
      toFinish: viewer.mayFinish ? active.filter((e) => e.step!.fits.finish).length : null,
      toMark: viewer.mayMark ? toMark.length : null,
      groups,
    },
  };
  logger.info('Student overview', { tenantId, total, page, duration: `${Date.now() - startedAt}ms` });
  return result;
}
