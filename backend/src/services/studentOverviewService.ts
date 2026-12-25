/**
 * The Students page (docs/ARCHITECTURE.md §108): every student of the
 * school with their next step, the whole-school counts, the order and the
 * page. Read-only.
 *
 * The rule is utils/studentNextStep.ts, the row is studentService's own
 * (the fields of GET /students), the money is student.balance from
 * balanceService. This file only loads, filters, sorts and cuts a page.
 * Every query is one per school, never one per student.
 */

import { query } from '../config/database';
import type {
  Student,
  StudentGroup,
  StudentLifecycleStatus,
  StudentNextLesson,
  StudentOverviewCounts,
  StudentStepFields,
} from '../types';
import { createLogger } from '../utils/logger';
import { resolveTenantTimezone, tenantLocalDateSql, tenantToday, zonedWallClockToUtc } from '../utils/tenantTime';
import { dateOnly } from '../utils/instructorStudentView';
import { LessonFacts, NextStepResult, nextStepFor, NO_LESSONS } from '../utils/studentNextStep';
import { studentLifecycleSql } from './closeOutRecords';
import { getStudentsWithActiveNoShowAlert } from './dashboardService';
import { calculateAge } from './studentProgressService';
import { getStudentsByInstructor, getStudentsForOverview } from './studentService';
import { getTenantSettings } from './tenantService';

const logger = createLogger('StudentOverviewService');

export const OVERVIEW_STATUSES = ['active', 'dropped', 'completed', 'archived'] as const;
export const OVERVIEW_STEPS = ['book', 'pay', 'call'] as const;
export const OVERVIEW_PROGRAMS = ['btw', 'de'] as const;
export const OVERVIEW_SORTS = ['next_step', 'name', 'newest', 'oldest', 'last_lesson', 'progress'] as const;
/** The lists other pages link to. */
export const OVERVIEW_ONLY = ['no_show', 'turning_18', 'needs_guardian'] as const;
export const OVERVIEW_GROUPS = ['next', 'track', 'quiet'] as const;

export interface OverviewFilters {
  /** Left out: active, or with `only` every student that list is about. */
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
}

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
  step?: NextStepResult;
  nextLesson?: StudentNextLesson | null;
}

const PROGRAM_TYPES = { btw: 'driver_training', de: 'driver_education' } as const;

async function loadLessonFacts(tenantId: string, today: string): Promise<Map<string, LessonFacts>> {
  const { rows } = await query(
    `SELECT e.student_id,
            COUNT(*)::int AS total,
            (COUNT(*) FILTER (WHERE l.status = 'scheduled'))::int AS scheduled,
            (COUNT(*) FILTER (WHERE l.status = 'scheduled' AND l.date >= $2::date))::int AS upcoming,
            (MAX(l.date) FILTER (WHERE l.status IN ('completed', 'cancelled', 'no_show')))::text AS last_past,
            (MAX(l.date) FILTER (WHERE l.status = 'completed'))::text AS last_completed,
            (MAX(l.date) FILTER (WHERE l.status = 'cancelled'))::text AS last_cancelled,
            (MAX(l.date) FILTER (WHERE l.status = 'no_show'))::text AS last_no_show,
            (MIN(l.date) FILTER (WHERE l.status = 'completed'
                                    OR (l.status = 'scheduled' AND l.date <= $2::date)))::text AS first_taken
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1
     GROUP BY e.student_id`,
    [tenantId, today]
  );
  return new Map(
    rows.map((r) => {
      const missedByStudent = r.last_no_show && (!r.last_cancelled || r.last_no_show >= r.last_cancelled);
      const lastMissed: LessonFacts['lastMissed'] = missedByStudent
        ? { date: r.last_no_show, status: 'no_show' }
        : r.last_cancelled
          ? { date: r.last_cancelled, status: 'cancelled' }
          : null;
      const facts: LessonFacts = {
        total: r.total,
        scheduled: r.scheduled,
        upcoming: r.upcoming,
        lastPast: r.last_past,
        lastCompleted: r.last_completed,
        lastMissed,
        firstTaken: r.first_taken,
      };
      return [r.student_id as string, facts];
    })
  );
}

async function loadNextLessons(tenantId: string, today: string) {
  const { rows } = await query(
    `SELECT DISTINCT ON (e.student_id)
            e.student_id, l.id, l.date::text AS date, l.start_time, l.end_time, l.instructor_id,
            i.full_name AS instructor_name
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
     LEFT JOIN instructors i ON i.id = l.instructor_id AND i.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 AND l.status = 'scheduled' AND l.date >= $2::date
     ORDER BY e.student_id, l.date, l.start_time, l.id`,
    [tenantId, today]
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
async function loadFeeDays(tenantId: string, timezone: string): Promise<Map<string, string>> {
  const { rows } = await query(
    `SELECT student_id, MIN(${tenantLocalDateSql('created_at', 2)}) AS since
     FROM fee_flags
     WHERE tenant_id = $1 AND status = 'outstanding'
     GROUP BY student_id`,
    [tenantId, timezone]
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
 * On the hours track, 18 by now, and not enough lessons booked to finish -
 * the rule of frontend/src/utils/turning18.ts, for Home's link.
 */
function isTurning18(student: Student, timezone: string): boolean {
  const p = student.progress;
  if (!p || p.track !== 'hours' || p.needsDateOfBirth) return false;
  const age = calculateAge(student.dateOfBirth, timezone);
  return age !== null && age >= 18 && (p.hoursCompleted ?? 0) + (p.hoursScheduled ?? 0) < (p.hoursRequired ?? 0);
}

const text = (a: string, b: string) => a.localeCompare(b, 'en');
const nameKey = (e: Entry) => (e.lastName ? `${e.lastName}${e.firstName ?? ''}` : e.fullName);
const byName = (a: Entry, b: Entry) => text(nameKey(a), nameKey(b));
/** Earliest first; without one, last. */
const byDay = (a: string | null | undefined, b: string | null | undefined) =>
  a === b || (!a && !b) ? 0 : !a ? 1 : !b ? -1 : a < b ? -1 : 1;

const STEP_ORDER = ['book', 'pay', 'add', 'finish'];

/** Where a student stands in the default order; lower comes first. */
function rank({ step }: Entry): number {
  if (!step) return 8;
  if (step.group === 'quiet') return 7;
  if (!step.nextStep) return 6;
  if (step.attention) return step.nextStep === 'call' ? 0 : 1;
  return 2 + STEP_ORDER.indexOf(step.nextStep);
}

const SORTS: Record<OverviewFilters['sort'], (a: Entry, b: Entry) => number> = {
  next_step: (a, b) => {
    const at = rank(a);
    if (at !== rank(b)) return at - rank(b);
    if (at <= 1) return byDay(a.step!.since, b.step!.since) || byName(a, b);
    if (at === 6) {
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
 * `instructorId` set (even undefined inside the object): an instructor
 * asks. They get their own students only, and nothing in the answer comes
 * from money, birth dates or guardians - what §72 hides from them.
 */
export async function getStudentOverview(
  tenantId: string,
  filters: OverviewFilters,
  viewer: { instructor?: { instructorId: string | undefined } } = {}
): Promise<StudentOverview> {
  const startedAt = Date.now();
  const { program, only, step: stepFilter, group, sort, page, limit } = filters;
  const status = filters.status ?? (only ? undefined : 'active');
  const { instructor } = viewer;

  const settings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(settings?.timezone);
  const today = tenantToday(timezone);
  const todayStart = zonedWallClockToUtc(today, '00:00', timezone);

  // The active students are always read whole: the counts need every one.
  const wide = only === 'turning_18' || only === 'needs_guardian';
  const [students, lessonFacts, nextLessons, feeDays, alerts, schoolLifecycle] = await Promise.all([
    instructor
      ? instructor.instructorId
        ? getStudentsByInstructor(tenantId, instructor.instructorId)
        : Promise.resolve([])
      : getStudentsForOverview(tenantId, wide ? 'not_archived' : 'active'),
    loadLessonFacts(tenantId, today),
    loadNextLessons(tenantId, today),
    loadFeeDays(tenantId, timezone),
    instructor ? Promise.resolve([]) : getStudentsWithActiveNoShowAlert(tenantId),
    instructor ? Promise.resolve(null) : countLifecycles(tenantId, program),
  ]);
  const alertOf = new Map(
    alerts.map((a) => [a.studentId, { notificationId: a.notificationId, date: dateOnly(a.noShowDate)! }])
  );

  const stepOf = (student: Student): NextStepResult => {
    const { activeEnrollment: btw, deEnrollment: de, progress } = student;
    const fee =
      !instructor && student.hasOutstandingFee
        ? { amount: Number(student.outstandingFeeAmount), since: feeDays.get(student.id) ?? today }
        : null;
    return nextStepFor({
      today,
      todayStart,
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
      lessons: lessonFacts.get(student.id) ?? NO_LESSONS,
      owed: instructor ? 0 : (student.balance?.owed ?? 0),
      fee,
      noShowFollowUp: alertOf.get(student.id)?.date ?? null,
    });
  };

  const entryOf = (student: Student): Entry => {
    const next = nextLessons.get(student.id);
    return {
      id: student.id,
      firstName: student.firstName,
      lastName: student.lastName,
      fullName: student.fullName ?? '',
      createdAt: new Date(student.createdAt),
      lastCompleted: lessonFacts.get(student.id)?.lastCompleted ?? null,
      percentComplete: percentComplete(student),
      student,
      step: student.lifecycleStatus === 'active' ? stepOf(student) : undefined,
      // An instructor sees their own lessons only.
      nextLesson: next && (!instructor || next.instructorId === instructor.instructorId) ? next.lesson : null,
    };
  };

  const inProgram = ({ student }: Entry) =>
    !program || (program === 'btw' ? !!student?.activeEnrollment : !!student?.deEnrollment);
  const loaded = students.map(entryOf).filter(inProgram);
  const active = loaded.filter((e) => e.step);

  let entries: Entry[];
  if (only === 'no_show') {
    const activeById = new Map(active.map((e) => [e.id, e]));
    const others = await getStudentsForOverview(tenantId, {
      ids: instructor ? [] : [...alertOf.keys()].filter((id) => !activeById.has(id)),
    });
    entries = [...active.filter((e) => alertOf.has(e.id)), ...others.map(entryOf).filter(inProgram)];
  } else if (status === undefined || status === 'active' || instructor) {
    entries = status === 'active' ? active : loaded;
  } else {
    entries = await loadLightEntries(tenantId, status, program);
    if (sort === 'progress') {
      const whole = await getStudentsForOverview(tenantId, { ids: entries.map((e) => e.id) });
      entries = whole.map(entryOf);
    }
  }
  if (status) entries = entries.filter((e) => !e.student || e.student.lifecycleStatus === status);
  if (only === 'turning_18') entries = entries.filter((e) => isTurning18(e.student!, timezone));
  if (only === 'needs_guardian') entries = instructor ? [] : entries.filter((e) => e.student!.needsGuardian === true);
  if (stepFilter) entries = entries.filter((e) => e.step?.fits[stepFilter]);

  const groups: Record<StudentGroup, number> = { next: 0, track: 0, quiet: 0 };
  for (const e of entries) if (e.step) groups[e.step.group]++;
  if (group) entries = entries.filter((e) => e.step?.group === group);

  const compare = SORTS[sort];
  entries.sort((a, b) => compare(a, b) || (a.id < b.id ? -1 : 1));
  const total = entries.length;
  const cut = entries.slice((page - 1) * limit, page * limit);

  // Only the light lists still need their rows read.
  const missing = cut.filter((e) => !e.student).map((e) => e.id);
  const read = new Map((await getStudentsForOverview(tenantId, { ids: missing })).map((s) => [s.id, s]));

  const lifecycle = schoolLifecycle ?? { active: 0, dropped: 0, completed: 0, archived: 0 };
  if (instructor) for (const { student } of loaded) lifecycle[student!.lifecycleStatus ?? 'active']++;

  const result: StudentOverview = {
    rows: cut.flatMap((entry) => {
      const student = entry.student ?? read.get(entry.id);
      if (!student) return []; // deleted between the two reads
      const { step } = entry;
      return {
        student,
        step: {
          nextStep: step?.nextStep ?? null,
          attention: step?.attention ?? false,
          reason: step?.reason ?? null,
          nextLesson: entry.nextLesson ?? null,
          group: step?.group ?? null,
          scheduledLessons: lessonFacts.get(entry.id)?.scheduled ?? 0,
          noShowAlert: alertOf.get(entry.id) ?? null,
        },
      };
    }),
    total,
    counts: {
      lifecycle,
      toBook: active.filter((e) => e.step!.fits.book).length,
      toPay: instructor ? null : active.filter((e) => e.step!.fits.pay).length,
      followUp: active.filter((e) => e.step!.fits.call).length,
      groups,
    },
  };
  logger.info('Student overview', { tenantId, total, page, duration: `${Date.now() - startedAt}ms` });
  return result;
}
