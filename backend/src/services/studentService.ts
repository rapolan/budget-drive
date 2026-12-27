/**
 * Student Service
 * Business logic for student management
 * CRITICAL: All queries filtered by tenant_id for multi-tenant security
 */

import crypto from 'crypto';
import { query, getClient } from '../config/database';
import { Student, Lesson, Guardian, DeEnrollmentSummary } from '../types';
import { AppError } from '../middleware/errorHandler';
import { keysToCamel } from '../utils/caseConversion';
import { createLogger } from '../utils/logger';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone, tenantToday, daysBetweenTenantDates, tenantLocalDateSql } from '../utils/tenantTime';
import { computeStudentProgress, calculateAge } from './studentProgressService';
import { loadMinutesElsewhere } from './otherSchoolHoursReads';
import { countGuardiansForStudentsBatch, getGuardiansForStudentsBatch, getGuardiansForStudent, StudentGuardianLink } from './studentGuardianService';
import { getOutstandingFlagsForStudentsBatch, getOutstandingFlagsForStudent } from './feeFlagService';
import { findExactGuardianMatch, getGuardianById } from './guardianService';
import {
  getDisplayDriverTrainingEnrollmentsBatch,
  getDeEnrollmentsBatch,
  getEnrollmentsForStudent,
} from './enrollmentService';
import {
  loadEnrollmentBalances,
  combinePaymentSummaries,
  studentMoney,
  studentMoneyFromSummaries,
  studentMoneyByStudent,
  archiveMoneyBlocker,
  StudentMoney,
  Queryable,
  poolQueryable,
  STUDENT_STILL_OWES_CODE,
  STUDENT_HAS_CREDIT_CODE,
} from './balanceService';
import {
  getLatestCloseOutsBatch,
  closeOutUnavailableReasonFor,
  closeOutFactsColumnsSql,
  takeCloseOutFacts,
  studentLifecycleFor,
  studentLifecycleSql,
  writeOffUnavailableReasonFor,
  CloseOutAvailabilityFacts,
} from './closeOutRecords';
import { StudentBalance, StudentLifecycleStatus } from '../types';
import { checkPermitDateOrder, checkStudentDateFormats } from '../utils/studentDateRules';

const logger = createLogger('StudentService');

/**
 * The Balance box's numbers for one student (docs/ARCHITECTURE.md §67):
 * owed / credit / unknown straight from balanceService, plus whether there
 * is any money history to show at all.
 */
function studentBalanceFrom(money: StudentMoney | undefined, facts: CloseOutAvailabilityFacts): StudentBalance {
  const m = money ?? { owed: 0, credit: 0, unknown: false };
  return {
    owed: m.owed,
    credit: m.credit,
    unknown: m.unknown,
    hasMoneyHistory: facts.hasMoneyRecords === true || m.owed > 0 || m.credit > 0,
  };
}

/** Status, drop/write-off availability and the Balance box, per student. */
function lifecycleFields(facts: CloseOutAvailabilityFacts, money: StudentMoney | undefined): {
  lifecycleStatus: StudentLifecycleStatus;
  closeOutAvailable: boolean;
  writeOffAvailable: boolean;
  balance: StudentBalance;
} {
  return {
    lifecycleStatus: studentLifecycleFor(facts),
    closeOutAvailable: closeOutUnavailableReasonFor(facts) === null,
    writeOffAvailable: writeOffUnavailableReasonFor(facts) === null,
    balance: studentBalanceFrom(money, facts),
  };
}

/**
 * Helper to convert empty strings to null (for date fields)
 */
const emptyToNull = (value: any): any => {
  return value === '' ? null : value;
};

/** Says nothing about whose it is. */
export const EMAIL_TAKEN_MESSAGE = 'Another student already has this email';

/** One student per email in a school: the same comparison as the database's own rule. */
async function refuseTakenEmail(db: Queryable, tenantId: string, email: string, exceptStudentId?: string): Promise<void> {
  const { rows } = await db.query('SELECT id FROM students WHERE email = $1 AND tenant_id = $2', [email, tenantId]);
  if (rows.some((row) => (row as { id: string }).id !== exceptStudentId)) {
    throw new AppError(EMAIL_TAKEN_MESSAGE, 409);
  }
}

/** Two saves at the same moment both pass the check above; the database refuses the second. */
const asEmailTaken = (error: unknown): unknown => {
  const { code, constraint } = (error ?? {}) as { code?: string; constraint?: string };
  return code === '23505' && constraint === 'idx_students_email_tenant' ? new AppError(EMAIL_TAKEN_MESSAGE, 409) : error;
};

/**
 * Attach computed progress to a batch of students in a single extra query
 * (not N+1) - the single source of truth for progress, per computeStudentProgress,
 * now derived from each student's driver_training enrollment rather than
 * columns on the student row (Constraint B: the calculation itself is
 * unchanged, only its source moved).
 *
 * The enrollment resolved here is the DISPLAY enrollment
 * (getDisplayDriverTrainingEnrollmentsBatch), not just the active one: an
 * active enrollment always wins if one exists (a returning student's new
 * program never shows a stale "Completed" from an old one), but a
 * completed enrollment is now surfaced too when there is no active one -
 * previously a finished program fell all the way through to
 * `activeEnrollment: null`/"No Active Enrollment", which made "Completed"
 * unreachable for the exact case it exists to describe. A student with
 * NEITHER an active nor a completed driver_training enrollment (never
 * enrolled at all) still gets progress: undefined / activeEnrollment: null
 * - a real, legitimate "No Active Enrollment" state; StudentProgressBar
 * renders that case correctly.
 *
 * Also attaches needsGuardian (true only for minors with zero linked
 * guardians) via a second batched query, skipped entirely if no student in
 * the batch is a minor - adults never pay for the guardian-count query.
 */
async function attachProgress(students: Student[], tenantId: string): Promise<Student[]> {
  if (students.length === 0) return students;

  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);
  const standardLessonLengthMinutes = tenantSettings?.standardLessonLengthMinutes ?? 120;

  const studentIds = students.map(s => s.id);
  const activeEnrollments = await getDisplayDriverTrainingEnrollmentsBatch(studentIds, tenantId);
  const enrollmentIds = Array.from(activeEnrollments.values()).map(e => e.id);
  // Program-aware list (see docs/ARCHITECTURE.md's Students-page section):
  // a student's DE enrollment, batched the same way as the BTW one above -
  // one extra query, not N+1. Lets the frontend show DE-appropriate status
  // instead of assuming every student is a BTW student.
  const deEnrollments = await getDeEnrollmentsBatch(studentIds, tenantId);

  const lessonsResult = enrollmentIds.length > 0
    ? await query(
        `SELECT enrollment_id, status, duration, lesson_type FROM lessons WHERE tenant_id = $1 AND enrollment_id = ANY($2::uuid[])`,
        [tenantId, enrollmentIds]
      )
    : { rows: [] as any[] };

  const lessonsByEnrollment = new Map<string, Pick<Lesson, 'status' | 'duration' | 'lessonType'>[]>();
  for (const row of lessonsResult.rows) {
    const list = lessonsByEnrollment.get(row.enrollment_id) ?? [];
    list.push({ status: row.status, duration: parseFloat(row.duration), lessonType: row.lesson_type });
    lessonsByEnrollment.set(row.enrollment_id, list);
  }
  const minutesElsewhere = await loadMinutesElsewhere(tenantId, enrollmentIds);

  // Balances from the ONE shared calculation (balanceService.ts), for
  // EVERY enrollment each student has - not just the display BTW/DE ones -
  // so this list, the student record, Who owes you and the Payments totals
  // all add up the same money (docs/ARCHITECTURE.md §67).
  // Skipped when no student on the page has any enrollment at all (the
  // display BTW batch returns any-status BTW enrollments, and a student has
  // at most one DE enrollment).
  const deEnrollmentIds = Array.from(deEnrollments.values()).map(e => e.id);
  const balances = enrollmentIds.length + deEnrollmentIds.length > 0
    ? await loadEnrollmentBalances(tenantId, { studentIds })
    : new Map();
  const summariesByStudent = new Map<string, import('../types').EnrollmentPaymentSummary[]>();
  for (const b of balances.values()) {
    const list = summariesByStudent.get(b.studentId) ?? [];
    list.push(b.summary);
    summariesByStudent.set(b.studentId, list);
  }
  const moneyByStudent = studentMoneyByStudent(balances.values());
  // Drop (§67): the availability facts came with each student row
  // (closeOutFactsColumnsSql - no extra query). Available uses the same
  // rule the server enforces, so the list never offers Drop student to a
  // student it would refuse. The latest drop is looked up only for
  // students that have one and no active enrollment.
  const closeOutFacts = new Map(students.map(s => [s.id, takeCloseOutFacts(s)]));
  const closedOutIds = studentIds.filter(id => {
    const facts = closeOutFacts.get(id);
    return facts?.hasCloseOut && !facts.hasActive;
  });
  const closeOutsByStudent = await getLatestCloseOutsBatch(tenantId, closedOutIds, timezone);

  const minorIds = students
    .filter(s => {
      const age = calculateAge(s.dateOfBirth, timezone);
      return age === null || age < 18;
    })
    .map(s => s.id);

  const guardianCounts = await countGuardiansForStudentsBatch(minorIds, tenantId);
  const outstandingFeesByStudent = await getOutstandingFlagsForStudentsBatch(tenantId, studentIds);
  // Only minors need a guardian-contact fallback rendered - adults never
  // pay for this query, same reasoning as guardianCounts above.
  const primaryGuardiansByStudent = await getGuardiansForStudentsBatch(minorIds, tenantId);

  // Payments-adjustments: resolves "who set it" for the arrangement
  // dialog's own "Last set <date> by <name>" display - batched (one
  // query for every enrollment with a marker set in this set), not N+1.
  // Matches getWhoOwesYou's identical resolve-the-setter's-name join,
  // just batched across a student LIST here instead of per-enrollment-row.
  const arrangementSetterIds = Array.from(activeEnrollments.values())
    .map(e => e.paymentArrangementSetBy)
    .filter((id): id is string => id !== null && id !== undefined);
  const arrangementSetterNamesById = new Map<string, string>();
  if (arrangementSetterIds.length > 0) {
    const settersResult = await query(
      `SELECT id, full_name FROM users WHERE id = ANY($1::uuid[])`,
      [arrangementSetterIds]
    );
    for (const row of settersResult.rows) {
      arrangementSetterNamesById.set(row.id, row.full_name);
    }
  }

  return students.map(student => {
    const age = calculateAge(student.dateOfBirth, timezone);
    const isMinor = age === null || age < 18;
    const needsGuardian = isMinor && (guardianCounts.get(student.id) ?? 0) === 0;

    const enrollment = activeEnrollments.get(student.id);
    const progress = enrollment
      ? computeStudentProgress(
          {
            dateOfBirth: student.dateOfBirth,
            hoursRequired: enrollment.hoursRequired,
            completed: enrollment.completed,
            completedAt: enrollment.completedAt,
            completionReason: enrollment.completionReason,
            trackOverride: enrollment.trackOverride,
            minutesElsewhere: minutesElsewhere.get(enrollment.id) ?? 0,
          },
          lessonsByEnrollment.get(enrollment.id) ?? [],
          standardLessonLengthMinutes,
          timezone
        )
      : undefined;

    const activeEnrollment = enrollment
      ? {
          id: enrollment.id,
          programType: enrollment.programType,
          status: enrollment.status,
          enrollmentDate: enrollment.enrollmentDate,
          completed: enrollment.completed,
          completionReason: enrollment.completionReason,
          withdrawnReason: enrollment.withdrawnReason,
          // Payments-adjustments: the "On a payment arrangement" header
          // badge in PaymentHistoryModal reads this off the student's
          // active enrollment - already selected via this batch's own
          // SELECT * (getDisplayDriverTrainingEnrollmentsBatch), just not
          // previously projected into this narrower returned shape.
          paymentArrangementSetAt: enrollment.paymentArrangementSetAt,
          paymentArrangementSetBy: enrollment.paymentArrangementSetBy,
          paymentArrangementSetByName: enrollment.paymentArrangementSetBy
            ? arrangementSetterNamesById.get(enrollment.paymentArrangementSetBy) ?? null
            : null,
          paymentArrangementNote: enrollment.paymentArrangementNote,
          // Edit Student's Training Hours box (§87) - progress only carries
          // hours on the minors' hours track. Numeric column: coerced here.
          hoursRequired: Number(enrollment.hoursRequired),
        }
      : null;

    // "Listed, not totalled" (Constraint A, feeFlagService's own doc
    // comment) - the list only needs a boolean + a sum for the badge, but
    // that sum is derived fresh here from the listed flags, never a second
    // cached/stored total.
    const outstandingFees = outstandingFeesByStudent.get(student.id) ?? [];
    const hasOutstandingFee = outstandingFees.length > 0;
    const outstandingFeeAmount = outstandingFees.reduce((sum, f) => sum + Number(f.amount), 0);

    const primaryGuardian = primaryGuardiansByStudent.get(student.id);

    const deRow = deEnrollments.get(student.id) ?? null;

    // Derived, not stored (Payments.tsx's list view): every enrollment's
    // balance from balanceService, summed - never recomputed here.
    const paymentSummary = combinePaymentSummaries(summariesByStudent.get(student.id) ?? []);
    // Certificate-worklist eligibility mirror (same wasMinorAtCompletion
    // pattern enrollmentService.attachProgressAndPayments already uses):
    // age is evaluated AS OF the enrollment's own completedAt, not today,
    // so the Students list's DE "Awaiting Cert" card can never disagree
    // with the certificates worklist or the student-record badge.
    const deAwaitingCertificate = deRow?.completed && deRow.completedAt
      ? (() => {
          const ageAtCompletion = calculateAge(student.dateOfBirth, timezone, new Date(deRow.completedAt as Date));
          return (ageAtCompletion === null || ageAtCompletion < 18) && !deRow.certificateExists;
        })()
      : false;
    const deEnrollment: DeEnrollmentSummary | null = deRow
      ? {
          id: deRow.id,
          status: deRow.status,
          completed: deRow.completed,
          deDeliveryMode: deRow.deDeliveryMode,
          manualCompletedHours: deRow.manualCompletedHours,
          classroomAttendance: deRow.classroomAttendance,
          cohortName: deRow.cohortName,
          awaitingCertificate: deAwaitingCertificate,
        }
      : null;

    return {
      ...student,
      progress,
      needsGuardian,
      activeEnrollment,
      deEnrollment,
      paymentSummary,
      closeOut: closeOutsByStudent.get(student.id) ?? null,
      ...lifecycleFields(
        closeOutFacts.get(student.id) ?? takeCloseOutFacts(student),
        moneyByStudent.get(student.id)
      ),
      hasOutstandingFee,
      outstandingFeeAmount,
      primaryGuardian: primaryGuardian
        ? {
            id: primaryGuardian.id,
            firstName: primaryGuardian.firstName,
            lastName: primaryGuardian.lastName,
            email: primaryGuardian.email,
            phone: primaryGuardian.phone,
          }
        : undefined,
    };
  });
}

/**
 * Get all students for a tenant (with pagination)
 */
export const getAllStudents = async (
  tenantId: string,
  page: number = 1,
  limit: number = 50,
  status?: StudentLifecycleStatus
): Promise<{
  students: Student[];
  total: number;
  page: number;
  totalPages: number;
  statusCounts?: Record<StudentLifecycleStatus, number>;
}> => {
  const startTime = Date.now();
  logger.info('Fetching all students', { tenantId, page, limit, status });

  try {
    const offset = (page - 1) * limit;

    // Without a status: every student not archived (archived_at IS NULL is
    // the "exclude from working views" mechanism, Phase 4 archive - an
    // archived student stays fully intact and reachable via
    // getStudentById/searchPeople). With a status (the Students list's
    // Active / Dropped / Completed / Archived chips): exactly the students
    // in that state, filtered here in SQL by studentLifecycleSql - the same
    // rule as studentLifecycleFor - so pages and totals are right.
    const lifecycle = studentLifecycleSql('s');
    const statusFilterSql = (param: string) =>
      status ? `s.tenant_id = $1 AND (${lifecycle}) = ${param}` : 's.tenant_id = $1 AND s.archived_at IS NULL';
    const whereSql = statusFilterSql('$4');

    const countResult = await query(
      `SELECT COUNT(*) FROM students s WHERE ${statusFilterSql('$2')}`,
      status ? [tenantId, status] : [tenantId]
    );
    const total = parseInt(countResult.rows[0].count);

    // Get students. created_by_name/updated_by_name resolve the audit
    // columns' user IDs to display names for the Students list's History
    // column (AuditColumn) - left joins since created_by/updated_by are
    // nullable and users.id ON DELETE SET NULL can leave them null too.
    const result = await query(
      `SELECT s.*, cu.full_name AS created_by_name, uu.full_name AS updated_by_name${closeOutFactsColumnsSql('s')}
       FROM students s
       LEFT JOIN users cu ON cu.id = s.created_by
       LEFT JOIN users uu ON uu.id = s.updated_by
       WHERE ${whereSql}
       ORDER BY s.created_at DESC
       LIMIT $2 OFFSET $3`,
      status ? [tenantId, limit, offset, status] : [tenantId, limit, offset]
    );

    // The chip counts - every state, one grouped query.
    let statusCounts: Record<StudentLifecycleStatus, number> | undefined;
    if (status) {
      const countsResult = await query(
        `SELECT lifecycle, COUNT(*) AS n
         FROM (SELECT ${lifecycle} AS lifecycle FROM students s WHERE s.tenant_id = $1) t
         GROUP BY lifecycle`,
        [tenantId]
      );
      statusCounts = { active: 0, dropped: 0, completed: 0, archived: 0 };
      for (const row of countsResult.rows) {
        statusCounts[row.lifecycle as StudentLifecycleStatus] = Number(row.n);
      }
    }

    const duration = Date.now() - startTime;
    logger.info('Successfully fetched students', {
      tenantId,
      count: result.rows.length,
      total,
      page,
      duration: `${duration}ms`,
    });

    const students = await attachProgress(result.rows.map(keysToCamel) as Student[], tenantId);

    return {
      students,
      total,
      page,
      totalPages: Math.ceil(total / limit),
      ...(statusCounts ? { statusCounts } : {}),
    };
  } catch (error) {
    logger.error('Failed to fetch students', error as Error, { tenantId, page, limit });
    throw error;
  }
};

/**
 * Whole students, with exactly the fields GET /students returns, for the
 * Students page's overview (studentOverviewService, docs/ARCHITECTURE.md
 * §108): everyone active, everyone not archived, or the ones named.
 */
export const getStudentsForOverview = async (
  tenantId: string,
  scope: 'active' | 'not_archived' | { ids: string[] }
): Promise<Student[]> => {
  if (typeof scope === 'object' && scope.ids.length === 0) return [];
  const scopeSql =
    typeof scope === 'object'
      ? 's.id = ANY($2::uuid[])'
      : scope === 'active'
        ? `(${studentLifecycleSql('s')}) = 'active'`
        : 's.archived_at IS NULL';
  const result = await query(
    `SELECT s.*, cu.full_name AS created_by_name, uu.full_name AS updated_by_name${closeOutFactsColumnsSql('s')}
     FROM students s
     LEFT JOIN users cu ON cu.id = s.created_by
     LEFT JOIN users uu ON uu.id = s.updated_by
     WHERE s.tenant_id = $1 AND ${scopeSql}`,
    typeof scope === 'object' ? [tenantId, scope.ids] : [tenantId]
  );
  return attachProgress(result.rows.map(keysToCamel) as Student[], tenantId);
};

/**
 * Get student by ID
 */
export const getStudentById = async (
  id: string,
  tenantId: string
): Promise<Student | null> => {
  logger.debug('Fetching student by ID', { tenantId, studentId: id });

  const result = await query(
    `SELECT s.*, cu.full_name AS created_by_name, uu.full_name AS updated_by_name${closeOutFactsColumnsSql('s')}
     FROM students s
     LEFT JOIN users cu ON cu.id = s.created_by
     LEFT JOIN users uu ON uu.id = s.updated_by
     WHERE s.id = $1 AND s.tenant_id = $2`,
    [id, tenantId]
  );

  if (result.rows.length === 0) {
    logger.debug('Student not found', { tenantId, studentId: id });
    return null;
  }

  // Single-student read: compute needsGuardian directly (attachProgress's
  // batched form would issue its own separate enrollment/lesson queries,
  // duplicating what getEnrollmentsForStudent below already fetches) and
  // derive student.progress from the DISPLAY driver_training enrollment
  // (see getDisplayDriverTrainingEnrollmentsBatch's doc comment) inside
  // that same enrollments list, rather than querying it twice.
  const student = keysToCamel(result.rows[0]) as Student;
  const closeOutFacts = takeCloseOutFacts(student);
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);
  const age = calculateAge(student.dateOfBirth, timezone);
  const isMinor = age === null || age < 18;
  const guardianCounts = isMinor ? await countGuardiansForStudentsBatch([student.id], tenantId) : new Map<string, number>();
  const needsGuardian = isMinor && (guardianCounts.get(student.id) ?? 0) === 0;
  const guardiansForStudent = isMinor ? await getGuardiansForStudent(student.id, tenantId) : [];
  const primaryGuardianRecord = guardiansForStudent.find(g => g.isPrimary) ?? guardiansForStudent[0];
  const outstandingFees = await getOutstandingFlagsForStudent(tenantId, student.id);

  const enrollments = await getEnrollmentsForStudent(id, tenantId, student);
  const driverTrainingEnrollments = enrollments.filter(e => e.programType === 'driver_training');
  // Active always wins (a returning student's new program never shows a
  // stale status from an old one); otherwise the most recently completed
  // one (so a finished program drives "Completed" rather than "No Active
  // Enrollment"); otherwise the most recently updated one regardless of
  // status (withdrawn/inactive/suspended each drive their own correct
  // status via studentStatus.ts, rather than falling through) - the same
  // resolution order as getDisplayDriverTrainingEnrollmentsBatch, applied
  // in-memory here since this list is already fetched.
  const activeDriverTraining =
    driverTrainingEnrollments.find(e => e.status === 'active') ??
    driverTrainingEnrollments
      .filter(e => e.completedAt !== null)
      .sort((a, b) => new Date(b.completedAt as Date).getTime() - new Date(a.completedAt as Date).getTime())[0] ??
    driverTrainingEnrollments
      .slice()
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];

  // "Enroll in BTW" eligibility signal (soft guidance, not a hard gate -
  // see enrollInBtw): derived for free from the enrollments list already
  // fetched above, rather than a second query via the single-purpose
  // hasCompletedInternalDriverEducation primitive (that DB round trip
  // exists for callers, like the BTW-discount check, that don't already
  // have this list in memory).
  const hasCompletedInternalDe = enrollments.some(
    e => e.programType === 'driver_education' && e.completed
  );

  // Combined paymentSummary across EVERY enrollment (same as the list's
  // attachProgress): the per-enrollment summaries already attached by
  // getEnrollmentsForStudent come from balanceService, the one shared
  // balance calculation - summed here, never recomputed.
  const paymentSummary = combinePaymentSummaries(enrollments.map(e => e.paymentSummary));
  // Drop (§67): the facts came with the student row (no extra query). A
  // student with a drop and no active enrollment shows it - looked up by
  // student, so a drop of an already-withdrawn enrollment (which links no
  // enrollment) is shown too. Available uses the same rule the server
  // enforces (closeOutUnavailableReasonFor). The Balance box reads the
  // student's money from balanceService, like every other site.
  const closeOut = closeOutFacts.hasCloseOut && !closeOutFacts.hasActive
    ? (await getLatestCloseOutsBatch(tenantId, [student.id], timezone)).get(student.id) ?? null
    : null;
  const money = studentMoneyFromSummaries(enrollments.map(e => e.paymentSummary));

  // Payments-adjustments: resolves "who set it" for the arrangement
  // dialog's own "Last set <date> by <name>" display - a single lookup
  // here (not a batch), since a single-student read has at most one
  // setter id to resolve.
  let arrangementSetterName: string | null = null;
  if (activeDriverTraining?.paymentArrangementSetBy) {
    const setterResult = await query(
      `SELECT full_name FROM users WHERE id = $1`,
      [activeDriverTraining.paymentArrangementSetBy]
    );
    arrangementSetterName = setterResult.rows[0]?.full_name ?? null;
  }

  return {
    ...student,
    progress: activeDriverTraining?.progress,
    needsGuardian,
    enrollments,
    paymentSummary,
    closeOut,
    ...lifecycleFields(closeOutFacts, money),
    activeEnrollment: activeDriverTraining
      ? {
          id: activeDriverTraining.id,
          programType: activeDriverTraining.programType,
          status: activeDriverTraining.status,
          enrollmentDate: activeDriverTraining.enrollmentDate,
          completed: activeDriverTraining.completed,
          completionReason: activeDriverTraining.completionReason,
          withdrawnReason: activeDriverTraining.withdrawnReason,
          paymentArrangementSetAt: activeDriverTraining.paymentArrangementSetAt,
          paymentArrangementSetBy: activeDriverTraining.paymentArrangementSetBy,
          paymentArrangementSetByName: arrangementSetterName,
          paymentArrangementNote: activeDriverTraining.paymentArrangementNote,
          hoursRequired: Number(activeDriverTraining.hoursRequired), // Edit Student's box (§87)
        }
      : null,
    hasCompletedInternalDe,
    hasOutstandingFee: outstandingFees.length > 0,
    outstandingFeeAmount: outstandingFees.reduce((sum, f) => sum + Number(f.amount), 0),
    primaryGuardian: primaryGuardianRecord
      ? {
          id: primaryGuardianRecord.id,
          firstName: primaryGuardianRecord.firstName,
          lastName: primaryGuardianRecord.lastName,
          email: primaryGuardianRecord.email,
          phone: primaryGuardianRecord.phone,
        }
      : undefined,
  };
};

/**
 * Create new student
 * Form order: Name → DOB → Address → Student Phone → Parent/Guardian → Email → Permit → Notes
 * Business rule: At least one contact method required (student phone OR Parent/Guardian)
 */
export const createStudent = async (
  tenantId: string,
  data: {
    fullName: string;
    firstName?: string;
    lastName?: string;
    middleName?: string;
    email?: string; // Required for adults (18+); optional for minors
    phone?: string; // Student phone (optional - can use Parent/Guardian instead)
    dateOfBirth?: Date;
    address?: string; // Legacy combined address
    addressLine1?: string;
    addressLine2?: string;
    city?: string;
    state?: string;
    zipCode?: string;
    pickupAddressDifferentFromHome?: boolean;
    pickupAddressLine1?: string;
    pickupAddressLine2?: string;
    pickupCity?: string;
    pickupState?: string;
    pickupZipCode?: string;
    emergencyContactFirstName?: string; // Parent/Guardian first name
    emergencyContactLastName?: string; // Parent/Guardian last name
    emergencyContactPhone?: string; // Parent/Guardian phone
    emergencyContact2FirstName?: string; // Secondary contact first name
    emergencyContact2LastName?: string; // Secondary contact last name
    emergencyContact2Phone?: string; // Secondary contact phone
    hoursRequired?: number; // Default: 6 (California requirement)
    licenseType?: 'car' | 'motorcycle' | 'commercial'; // Default: 'car'
    assignedInstructorId?: string;
    learnerPermitNumber?: string;
    learnerPermitIssueDate?: Date;
    learnerPermitExpiration?: Date;
    notes?: string;
  },
  userId?: string,
  // Every new student starts with exactly one enrollment. Defaults to the
  // existing driver_training behavior (matches every current caller's
  // expectation exactly - omit this and nothing changes); passing
  // { programType: 'driver_education', deDeliveryMode } instead creates a
  // driver_education enrollment as the student's first one and skips the
  // driver_training auto-enrollment - it does NOT create both. totalCost
  // is DE-only (one flat course fee, admin-editable at creation) - omit
  // it to fall back to the tenant's classroom/online default.
  initialEnrollment: { programType: 'driver_training' } | { programType: 'driver_education'; deDeliveryMode: 'classroom' | 'online'; totalCost?: number } = { programType: 'driver_training' }
): Promise<Student> => {
  logger.info('Creating new student', {
    tenantId,
    fullName: data.fullName,
    email: data.email,
    initialProgramType: initialEnrollment.programType,
  });

  // Validate: At least one contact method required (student phone OR Parent/Guardian)
  const hasStudentPhone = data.phone && data.phone.trim().length > 0;
  const hasParentContact = data.emergencyContactPhone && data.emergencyContactPhone.trim().length > 0;

  if (!hasStudentPhone && !hasParentContact) {
    throw new AppError('At least one contact phone is required (Student Phone or Parent/Guardian)', 400);
  }

  // Date of birth is deliberately NOT required (student-dob-optional) - a
  // student record can be created with an unknown DOB and filled in later
  // via updateStudent. A missing DOB is treated as a minor everywhere age
  // matters (see calculateAge's null handling below and
  // computeStudentProgress's own needsDateOfBirth-driven isMinor fallback)
  // - the safest assumption until it's known. Completion/certificate/
  // transcript generation are the only places a missing DOB actually
  // blocks anything (see enrollmentService/certificateService/
  // transcriptService's own DOB_REQUIRED checks).

  // Validate: email is required for adults (18+); optional for minors
  // (including an unknown-DOB student, who is always treated as a minor),
  // who often have no email of their own and share a parent's contact.
  // Can't be a DB CHECK - age changes daily.
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);
  const age = calculateAge(data.dateOfBirth ?? null, timezone);
  const isAdult = age !== null && age >= 18;
  if (isAdult && (!data.email || data.email.trim().length === 0)) {
    throw new AppError('Email is required for adult students (18+)', 400);
  }

  // Both branches insert the same columns via the same VALUES shape - kept
  // as one literal INSERT (not two near-duplicates) since the only
  // difference is which client executes it and what runs alongside it.
  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Duplicate-email check runs on the same client so it's serialized with
    // this transaction's own commit (matches createStudentWithGuardian's
    // identical TOCTOU-avoidance reasoning) - only when an email was
    // actually provided (multiple students may share a null email, per the
    // partial unique index on (tenant_id, email)).
    if (data.email) await refuseTakenEmail(client, tenantId, data.email);

    const result = await client.query(
      `INSERT INTO students (
        tenant_id, full_name, first_name, last_name, middle_name, email, phone, date_of_birth, address,
        address_line1, address_line2, city, state, zip_code,
        pickup_address_different_from_home, pickup_address_line1, pickup_address_line2,
        pickup_city, pickup_state, pickup_zip_code,
        emergency_contact_first_name, emergency_contact_last_name, emergency_contact_phone,
        emergency_contact_2_first_name, emergency_contact_2_last_name, emergency_contact_2_phone,
        learner_permit_number, learner_permit_issue_date, learner_permit_expiration,
        notes, created_by, updated_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $31)
      RETURNING *`,
      [
        tenantId,
        data.fullName,
        data.firstName || null,
        data.lastName || null,
        data.middleName || null,
        data.email || null, // Allow null email for minors
        data.phone || null, // Allow null phone
        data.dateOfBirth || null,
        data.address || null,
        data.addressLine1 || null,
        data.addressLine2 || null,
        data.city || null,
        data.state || null,
        data.zipCode || null,
        data.pickupAddressDifferentFromHome ?? false,
        data.pickupAddressLine1 || null,
        data.pickupAddressLine2 || null,
        data.pickupCity || null,
        data.pickupState || null,
        data.pickupZipCode || null,
        data.emergencyContactFirstName || null,
        data.emergencyContactLastName || null,
        data.emergencyContactPhone || null,
        data.emergencyContact2FirstName || null,
        data.emergencyContact2LastName || null,
        data.emergencyContact2Phone || null,
        data.learnerPermitNumber || null,
        data.learnerPermitIssueDate || null,
        data.learnerPermitExpiration || null,
        data.notes || null,
        userId || null,
      ]
    );

    const newStudent = keysToCamel(result.rows[0]) as Student;

    // Every new student starts with exactly one enrollment, on this same
    // client/transaction - a failure here rolls back the student insert
    // too (Constraint A: no student may exist without its enrollment).
    // Mirrors createStudentWithGuardian's identical inline-INSERT
    // approach rather than calling createEnrollmentRecord, which runs on
    // the plain (non-transactional) pool client.
    if (initialEnrollment.programType === 'driver_training') {
      const hoursRequired = data.hoursRequired ?? tenantSettings?.defaultHoursRequired ?? 6;
      const licenseType = data.licenseType ?? 'car';
      await client.query(
        `INSERT INTO enrollments (
           tenant_id, student_id, program_type, hours_required, license_type, assigned_instructor_id, created_by, updated_by
         ) VALUES ($1, $2, 'driver_training', $3, $4, $5, $6, $6)`,
        [tenantId, newStudent.id, hoursRequired, licenseType, data.assignedInstructorId || null, userId || null]
      );
    } else {
      if (initialEnrollment.totalCost !== undefined && initialEnrollment.totalCost < 0) {
        throw new AppError('totalCost must be a non-negative number', 400);
      }
      // One flat course fee at enrollment (not per-lesson like BTW) -
      // defaults to the tenant's classroom/online price, admin-editable
      // before this call (see StudentModal.tsx's DE details panel).
      const deCost = initialEnrollment.totalCost ?? (
        initialEnrollment.deDeliveryMode === 'classroom'
          ? tenantSettings?.defaultDeClassroomCost ?? 150
          : tenantSettings?.defaultDeOnlineCost ?? 150
      );
      await client.query(
        `INSERT INTO enrollments (
           tenant_id, student_id, program_type, hours_required, license_type, de_delivery_mode, total_cost, created_by, updated_by
         ) VALUES ($1, $2, 'driver_education', $3, $4, $5, $6, $7, $7)`,
        [
          tenantId,
          newStudent.id,
          tenantSettings?.defaultDeHoursRequired ?? 30,
          data.licenseType ?? 'car',
          initialEnrollment.deDeliveryMode,
          deCost,
          userId || null,
        ]
      );
    }

    await client.query('COMMIT');

    logger.info('Successfully created student', {
      tenantId,
      studentId: newStudent.id,
      fullName: newStudent.fullName,
    });

    return (await getStudentById(newStudent.id, tenantId)) as Student;
  } catch (caught) {
    await client.query('ROLLBACK');
    const error = asEmailTaken(caught);
    logger.error('Failed to create student', error as Error, {
      tenantId,
      email: data.email,
    });
    throw error;
  } finally {
    client.release();
  }
};

export type CreateStudentWithGuardianEntry =
  | { mode: 'existing'; guardianId: string; relationship?: string; isPrimary?: boolean }
  | { mode: 'new'; firstName?: string; lastName?: string; email?: string; phone?: string; relationship?: string; isPrimary?: boolean };

export interface CreateStudentWithGuardianInput {
  // initialEnrollment lives HERE, nested inside student - matching the
  // frontend's CreateStudentInput shape exactly (StudentModal.tsx builds
  // one CreateStudentInput object and sends it as `student` unchanged for
  // both the plain-create and guardian-staging paths). It is NOT a
  // sibling field on this outer input - a prior version of this type
  // declared it as a sibling, which the frontend never actually sent to,
  // so every guardian-staged Driver Education creation silently fell
  // through to the driver_training default below (bug: "Sami Corona").
  student: Parameters<typeof createStudent>[1] & {
    initialEnrollment?: { programType: 'driver_training' } | { programType: 'driver_education'; deDeliveryMode: 'classroom' | 'online'; totalCost?: number };
  };
  guardians: CreateStudentWithGuardianEntry[]; // 1..N
}

/**
 * Atomically create a student and create-or-link ONE OR MORE guardians in a
 * single transaction. A failure at ANY step (student insert, any guardian's
 * insert/lookup, or any student_guardians link) rolls back everything - there
 * is no partial state where a student exists with fewer guardians than were
 * requested, which is exactly the broken state needsGuardian exists to
 * detect. This is a genuine loop over one BEGIN/COMMIT, not N calls to a
 * single-guardian helper (each of which would open its own transaction).
 *
 * All validation - including the duplicate-guardian-reference check and the
 * exact-match lookup per new guardian - runs BEFORE BEGIN so a 400/409 never
 * opens a transaction. Mirrors createStudent's validation rules exactly
 * (contact-method required, DOB required, adult-email required) plus
 * createGuardian's rule (email-or-phone required) for each guardians[i]
 * with mode === 'new'.
 *
 * This is the ONLY entry point for creating a student together with one or
 * more guardians - POST /students (createStudent above) is untouched and
 * still used for adults, and for minors whose guardian-linking is deferred.
 */
export const createStudentWithGuardian = async (
  tenantId: string,
  input: CreateStudentWithGuardianInput,
  userId?: string
): Promise<{ student: Student; guardians: Array<{ guardian: Guardian; link: StudentGuardianLink }> }> => {
  const { student: data, guardians } = input;
  const initialEnrollment = data.initialEnrollment ?? { programType: 'driver_training' as const };

  logger.info('Creating new student with guardians', {
    tenantId,
    fullName: data.fullName,
    guardianCount: guardians?.length,
    initialProgramType: initialEnrollment.programType,
  });

  // --- Student validation (identical to createStudent, except the contact-
  // method check below, which additionally accepts a guardian's contact for
  // a minor - see hasGuardianContact) ---
  // Date of birth is deliberately NOT required - see createStudent's own
  // comment above (student-dob-optional). An unknown DOB is treated as a
  // minor below, same as createStudent.
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);
  const age = calculateAge(data.dateOfBirth ?? null, timezone);
  const isAdult = age !== null && age >= 18;
  if (isAdult && (!data.email || data.email.trim().length === 0)) {
    throw new AppError('Email is required for adult students (18+)', 400);
  }

  // --- Guardian validation (identical to createGuardian, per entry) ---
  if (!guardians || guardians.length === 0) {
    throw new AppError('At least one guardian is required', 400);
  }

  for (const guardian of guardians) {
    if (guardian.mode === 'new') {
      const hasEmail = guardian.email && guardian.email.trim().length > 0;
      const hasPhone = guardian.phone && guardian.phone.trim().length > 0;
      if (!hasEmail && !hasPhone) {
        throw new AppError('At least one of email or phone is required for each guardian', 400);
      }
    } else if (!guardian.guardianId) {
      throw new AppError('guardianId is required', 400);
    }
  }

  // --- Contact-method check (student phone, OR for a minor, a guardian's
  // phone or email) - a minor's real point of contact is often the guardian
  // being created/linked alongside them, not the minor's own (often absent)
  // phone. An adult still requires their own phone or the free-text
  // emergency contact's phone, same as createStudent. ---
  const hasStudentPhone = data.phone && data.phone.trim().length > 0;
  const hasParentContact = data.emergencyContactPhone && data.emergencyContactPhone.trim().length > 0;
  if (!hasStudentPhone && !hasParentContact) {
    let hasGuardianContact = false;
    if (!isAdult) {
      for (const guardian of guardians) {
        if (guardian.mode === 'new') {
          const hasEmail = guardian.email && guardian.email.trim().length > 0;
          const hasPhone = guardian.phone && guardian.phone.trim().length > 0;
          if (hasEmail || hasPhone) {
            hasGuardianContact = true;
            break;
          }
        } else {
          const existingGuardian = await getGuardianById(guardian.guardianId, tenantId);
          if (existingGuardian && (existingGuardian.email || existingGuardian.phone)) {
            hasGuardianContact = true;
            break;
          }
        }
      }
    }
    if (!hasGuardianContact) {
      throw new AppError('At least one contact phone is required (Student Phone or Parent/Guardian)', 400);
    }
  }

  // --- Reject duplicate guardian references within this request ---
  const seenGuardianIds = new Set<string>();
  const seenNewContacts = new Set<string>();
  for (const guardian of guardians) {
    if (guardian.mode === 'existing') {
      if (seenGuardianIds.has(guardian.guardianId)) {
        throw new AppError(`Duplicate guardian reference in request: ${guardian.guardianId}`, 400);
      }
      seenGuardianIds.add(guardian.guardianId);
    } else {
      const email = guardian.email?.trim().toLowerCase();
      const phone = guardian.phone?.trim();
      const contactKey = email ? `email:${email}` : phone ? `phone:${phone}` : null;
      if (contactKey) {
        if (seenNewContacts.has(contactKey)) {
          throw new AppError('Duplicate guardian reference in request: two new guardians share the same email or phone', 400);
        }
        seenNewContacts.add(contactKey);
      }
    }
  }

  // --- Exact-match check per new guardian (defense in depth - the
  // frontend already runs this before submit for the duplicate-confirm
  // UX, but a direct API call must be refused too, not silently create a
  // duplicate guardian record). Pooled query is fine here since this is
  // still before BEGIN. ---
  for (const guardian of guardians) {
    if (guardian.mode !== 'new') continue;
    if (!guardian.email && !guardian.phone) continue;
    const matches = await findExactGuardianMatch(tenantId, {
      email: guardian.email,
      phone: guardian.phone,
    });
    if (matches.length > 0) {
      throw new AppError(
        `A guardian with this email or phone already exists: ${matches[0].firstName ?? ''} ${matches[0].lastName ?? ''}`.trim(),
        409
      );
    }
  }

  // --- Resolve exactly one primary guardian ---
  const explicitPrimaryCount = guardians.filter(g => g.isPrimary === true).length;
  if (explicitPrimaryCount > 1) {
    throw new AppError('Only one guardian may be marked primary', 400);
  }
  const primaryIndex = explicitPrimaryCount === 1 ? guardians.findIndex(g => g.isPrimary === true) : 0;

  const client = await getClient();
  try {
    await client.query('BEGIN');

    // Duplicate-email check runs on the same client so it's serialized
    // with this transaction's own commit (avoids a TOCTOU gap against a
    // concurrent duplicate-email create via the pooled connection).
    if (data.email) await refuseTakenEmail(client, tenantId, data.email);

    const studentResult = await client.query(
      `INSERT INTO students (
        tenant_id, full_name, first_name, last_name, middle_name, email, phone, date_of_birth, address,
        address_line1, address_line2, city, state, zip_code,
        emergency_contact_first_name, emergency_contact_last_name, emergency_contact_phone,
        emergency_contact_2_first_name, emergency_contact_2_last_name, emergency_contact_2_phone,
        learner_permit_number, learner_permit_issue_date, learner_permit_expiration,
        notes, created_by, updated_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $25)
      RETURNING *`,
      [
        tenantId,
        data.fullName,
        data.firstName || null,
        data.lastName || null,
        data.middleName || null,
        data.email || null,
        data.phone || null,
        data.dateOfBirth || null,
        data.address || null,
        data.addressLine1 || null,
        data.addressLine2 || null,
        data.city || null,
        data.state || null,
        data.zipCode || null,
        data.emergencyContactFirstName || null,
        data.emergencyContactLastName || null,
        data.emergencyContactPhone || null,
        data.emergencyContact2FirstName || null,
        data.emergencyContact2LastName || null,
        data.emergencyContact2Phone || null,
        data.learnerPermitNumber || null,
        data.learnerPermitIssueDate || null,
        data.learnerPermitExpiration || null,
        data.notes || null,
        userId || null,
      ]
    );
    const newStudent = keysToCamel(studentResult.rows[0]) as Student;

    // Initial enrollment, on the same client/transaction - a failure here
    // rolls back the student insert too (Constraint A: no student may
    // exist without its enrollment). Branches exactly like createStudent's
    // own initialEnrollment handling above.
    const licenseType = data.licenseType ?? 'car';
    if (initialEnrollment.programType === 'driver_training') {
      const hoursRequired = data.hoursRequired ?? tenantSettings?.defaultHoursRequired ?? 6;
      await client.query(
        `INSERT INTO enrollments (
           tenant_id, student_id, program_type, hours_required, license_type, assigned_instructor_id, created_by, updated_by
         ) VALUES ($1, $2, 'driver_training', $3, $4, $5, $6, $6)`,
        [tenantId, newStudent.id, hoursRequired, licenseType, data.assignedInstructorId || null, userId || null]
      );
    } else {
      if (initialEnrollment.totalCost !== undefined && initialEnrollment.totalCost < 0) {
        throw new AppError('totalCost must be a non-negative number', 400);
      }
      const deCost = initialEnrollment.totalCost ?? (
        initialEnrollment.deDeliveryMode === 'classroom'
          ? tenantSettings?.defaultDeClassroomCost ?? 150
          : tenantSettings?.defaultDeOnlineCost ?? 150
      );
      await client.query(
        `INSERT INTO enrollments (
           tenant_id, student_id, program_type, hours_required, license_type, de_delivery_mode, total_cost, created_by, updated_by
         ) VALUES ($1, $2, 'driver_education', $3, $4, $5, $6, $7, $7)`,
        [tenantId, newStudent.id, tenantSettings?.defaultDeHoursRequired ?? 30, licenseType, initialEnrollment.deDeliveryMode, deCost, userId || null]
      );
    }

    // Every guardian's insert-or-lookup and link INSERT runs on this same
    // client, inside this same transaction - a loop over one BEGIN/COMMIT,
    // never N separate transactions (Constraint A).
    const createdGuardians: Array<{ guardian: Guardian; link: StudentGuardianLink }> = [];

    for (let i = 0; i < guardians.length; i++) {
      const guardian = guardians[i];
      let guardianRow: Guardian;

      if (guardian.mode === 'new') {
        const guardianResult = await client.query(
          `INSERT INTO guardians (
            tenant_id, first_name, last_name, email, phone, created_by, updated_by
          ) VALUES ($1, $2, $3, $4, $5, $6, $6)
          RETURNING *`,
          [
            tenantId,
            guardian.firstName || null,
            guardian.lastName || null,
            guardian.email || null,
            guardian.phone || null,
            userId || null,
          ]
        );
        guardianRow = keysToCamel(guardianResult.rows[0]) as Guardian;
      } else {
        const guardianCheck = await client.query(
          'SELECT * FROM guardians WHERE id = $1 AND tenant_id = $2',
          [guardian.guardianId, tenantId]
        );
        if (guardianCheck.rows.length === 0) {
          throw new AppError('Guardian not found', 404);
        }
        guardianRow = keysToCamel(guardianCheck.rows[0]) as Guardian;
      }

      // Brand-new student - safe to insert is_primary directly (exactly
      // one entry resolved to true above), no demote-then-promote needed
      // since nothing else can conflict with the partial unique index yet.
      const linkResult = await client.query(
        `INSERT INTO student_guardians (tenant_id, student_id, guardian_id, relationship, is_primary)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [
          tenantId,
          newStudent.id,
          guardianRow.id,
          guardian.relationship || null,
          i === primaryIndex,
        ]
      );
      const link = keysToCamel(linkResult.rows[0]) as StudentGuardianLink;

      createdGuardians.push({ guardian: guardianRow, link });
    }

    await client.query('COMMIT');

    logger.info('Successfully created student with guardians', {
      tenantId,
      studentId: newStudent.id,
      guardianIds: createdGuardians.map(g => g.guardian.id),
    });

    return { student: newStudent, guardians: createdGuardians };
  } catch (caught) {
    await client.query('ROLLBACK');
    const error = asEmailTaken(caught);
    logger.error('Failed to create student with guardians, rolled back', error as Error, { tenantId });
    throw error;
  } finally {
    client.release();
  }
};

export const NO_ACTIVE_BTW_HOURS_MESSAGE =
  "Training hours can't change: this student has no active behind-the-wheel program. Hours on a finished or withdrawn program stay as they were.";
export const CERTIFICATE_HOURS_MESSAGE =
  "Training hours can't change: a certificate is already on file for this program.";

/**
 * Which enrollment an Edit Student "Training Hours" change goes to, or null
 * when the number is already what is on file (nothing to change). The
 * student's ACTIVE behind-the-wheel enrollment only (one at most - unique
 * index); a finished or withdrawn program's hours are its record. Refused
 * (409, nothing written) when there is no active one, or when a certificate
 * (issued or void) is on file for it: hours_required is part of the
 * certificate's canonical record (certificateService.loadCanonicalCertificate).
 *
 * With no active enrollment, the number the edit form shows is accepted as
 * "unchanged": the program getStudentById displays (latest completed, else
 * latest updated) or, with none, the school's default. Pages loaded before
 * this change send the box on every save, so an untouched edit of a finished
 * or DE-only student must keep working.
 */
async function trainingHoursEnrollmentToChange(
  db: Queryable,
  studentId: string,
  tenantId: string,
  hoursRequired: number
): Promise<string | null> {
  const result = await db.query(
    `SELECT e.id AS enrollment_id, e.hours_required,
            EXISTS (
              SELECT 1 FROM certificates c WHERE c.enrollment_id = e.id AND c.tenant_id = s.tenant_id
            ) AS has_certificate,
            (SELECT d.hours_required FROM enrollments d
              WHERE d.student_id = s.id AND d.tenant_id = s.tenant_id AND d.program_type = 'driver_training'
              ORDER BY d.completed_at DESC NULLS LAST, d.updated_at DESC
              LIMIT 1) AS shown_hours,
            (SELECT ts.default_hours_required FROM tenant_settings ts WHERE ts.tenant_id = s.tenant_id) AS default_hours
       FROM students s
       LEFT JOIN enrollments e
         ON e.student_id = s.id AND e.tenant_id = s.tenant_id
        AND e.program_type = 'driver_training' AND e.status = 'active'
      WHERE s.id = $1 AND s.tenant_id = $2`,
    [studentId, tenantId]
  );
  if (result.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }
  const row = result.rows[0] as {
    enrollment_id: string | null;
    hours_required: string | null;
    has_certificate: boolean | null;
    shown_hours: string | null;
    default_hours: string | null;
  };
  if (!row.enrollment_id) {
    // Same `||` fallback as the edit form (StudentModal) uses to fill the box.
    const shown = Number(row.shown_hours) || Number(row.default_hours) || 6;
    if (shown === hoursRequired) return null;
    throw new AppError(NO_ACTIVE_BTW_HOURS_MESSAGE, 409);
  }
  if (Number(row.hours_required) === hoursRequired) {
    return null;
  }
  if (row.has_certificate) {
    throw new AppError(CERTIFICATE_HOURS_MESSAGE, 409);
  }
  return row.enrollment_id;
}

/**
 * Update student. The student page (PUT /students/:id) and Record from
 * worksheet (§74) both come through here, so every rule applies to both:
 * real YYYY-MM-DD dates, permit issue <= expiration when a permit date
 * changes (utils/studentDateRules.ts), and an email for adults. `db` lets a
 * caller run it inside its own transaction; the default is the pool, as
 * before.
 */
export const updateStudent = async (
  id: string,
  tenantId: string,
  // hoursRequired: Edit Student's Training Hours - stored on the active
  // behind-the-wheel enrollment, not the student row (see below).
  data: Partial<Student> & { hoursRequired?: number | null },
  userId?: string,
  db: Queryable = poolQueryable
): Promise<Student> => {
  // A bad date is a 400 naming the field, before anything is read or written.
  checkStudentDateFormats(data as unknown as Record<string, unknown>);

  const fields: string[] = [];
  const values: any[] = [];
  let paramCount = 1;

  // Build dynamic update query
  if (data.fullName !== undefined) {
    fields.push(`full_name = $${paramCount++}`);
    values.push(data.fullName);
  }
  if (data.firstName !== undefined) {
    fields.push(`first_name = $${paramCount++}`);
    values.push(data.firstName);
  }
  if (data.lastName !== undefined) {
    fields.push(`last_name = $${paramCount++}`);
    values.push(data.lastName);
  }
  if (data.middleName !== undefined) {
    fields.push(`middle_name = $${paramCount++}`);
    values.push(data.middleName);
  }
  if (data.dateOfBirth !== undefined) {
    fields.push(`date_of_birth = $${paramCount++}`);
    values.push(emptyToNull(data.dateOfBirth));
  }
  if (data.email !== undefined) {
    fields.push(`email = $${paramCount++}`);
    // '' is no email: kept as text, a second student with it would be "the same".
    values.push(emptyToNull(data.email));
  }
  if (data.phone !== undefined) {
    fields.push(`phone = $${paramCount++}`);
    values.push(data.phone);
  }
  if (data.address !== undefined) {
    fields.push(`address = $${paramCount++}`);
    values.push(data.address);
  }
  if (data.addressLine1 !== undefined) {
    fields.push(`address_line1 = $${paramCount++}`);
    values.push(data.addressLine1);
  }
  if (data.addressLine2 !== undefined) {
    fields.push(`address_line2 = $${paramCount++}`);
    values.push(data.addressLine2);
  }
  if (data.city !== undefined) {
    fields.push(`city = $${paramCount++}`);
    values.push(data.city);
  }
  if (data.state !== undefined) {
    fields.push(`state = $${paramCount++}`);
    values.push(data.state);
  }
  if (data.zipCode !== undefined) {
    fields.push(`zip_code = $${paramCount++}`);
    values.push(data.zipCode);
  }
  if (data.pickupAddressDifferentFromHome !== undefined) {
    fields.push(`pickup_address_different_from_home = $${paramCount++}`);
    values.push(data.pickupAddressDifferentFromHome);
  }
  if (data.pickupAddressLine1 !== undefined) {
    fields.push(`pickup_address_line1 = $${paramCount++}`);
    values.push(data.pickupAddressLine1);
  }
  if (data.pickupAddressLine2 !== undefined) {
    fields.push(`pickup_address_line2 = $${paramCount++}`);
    values.push(data.pickupAddressLine2);
  }
  if (data.pickupCity !== undefined) {
    fields.push(`pickup_city = $${paramCount++}`);
    values.push(data.pickupCity);
  }
  if (data.pickupState !== undefined) {
    fields.push(`pickup_state = $${paramCount++}`);
    values.push(data.pickupState);
  }
  if (data.pickupZipCode !== undefined) {
    fields.push(`pickup_zip_code = $${paramCount++}`);
    values.push(data.pickupZipCode);
  }
  if (data.emergencyContactFirstName !== undefined) {
    fields.push(`emergency_contact_first_name = $${paramCount++}`);
    values.push(data.emergencyContactFirstName);
  }
  if (data.emergencyContactLastName !== undefined) {
    fields.push(`emergency_contact_last_name = $${paramCount++}`);
    values.push(data.emergencyContactLastName);
  }
  if (data.emergencyContactPhone !== undefined) {
    fields.push(`emergency_contact_phone = $${paramCount++}`);
    values.push(data.emergencyContactPhone);
  }
  if (data.emergencyContact2FirstName !== undefined) {
    fields.push(`emergency_contact_2_first_name = $${paramCount++}`);
    values.push(data.emergencyContact2FirstName);
  }
  if (data.emergencyContact2LastName !== undefined) {
    fields.push(`emergency_contact_2_last_name = $${paramCount++}`);
    values.push(data.emergencyContact2LastName);
  }
  if (data.emergencyContact2Phone !== undefined) {
    fields.push(`emergency_contact_2_phone = $${paramCount++}`);
    values.push(data.emergencyContact2Phone);
  }
  if (data.learnerPermitNumber !== undefined) {
    fields.push(`learner_permit_number = $${paramCount++}`);
    values.push(emptyToNull(data.learnerPermitNumber));
  }
  if (data.learnerPermitIssueDate !== undefined) {
    fields.push(`learner_permit_issue_date = $${paramCount++}`);
    values.push(emptyToNull(data.learnerPermitIssueDate));
  }
  if (data.learnerPermitExpiration !== undefined) {
    fields.push(`learner_permit_expiration = $${paramCount++}`);
    values.push(emptyToNull(data.learnerPermitExpiration));
  }
  if (data.notes !== undefined) {
    fields.push(`notes = $${paramCount++}`);
    values.push(data.notes);
  }
  if (data.lastContactedAt !== undefined) {
    fields.push(`last_contacted_at = $${paramCount++}`);
    values.push(emptyToNull(data.lastContactedAt));
  }
  if (userId) {
    fields.push(`updated_by = $${paramCount++}`);
    values.push(userId);
  }

  if (fields.length === 0) {
    throw new AppError('No fields to update', 400);
  }

  // Rules that depend on what is on file read the current row first (dates
  // as YYYY-MM-DD text, in the caller's transaction).
  const permitDateSent = data.learnerPermitIssueDate !== undefined || data.learnerPermitExpiration !== undefined;
  if (data.email !== undefined || data.dateOfBirth !== undefined || permitDateSent) {
    const currentResult = await db.query(
      `SELECT email, date_of_birth::text AS date_of_birth,
              learner_permit_issue_date::text AS learner_permit_issue_date,
              learner_permit_expiration::text AS learner_permit_expiration
         FROM students WHERE id = $1 AND tenant_id = $2`,
      [id, tenantId]
    );
    if (currentResult.rows.length === 0) {
      throw new AppError('Student not found', 404);
    }
    const current = currentResult.rows[0] as {
      email: string | null;
      date_of_birth: string | null;
      learner_permit_issue_date: string | null;
      learner_permit_expiration: string | null;
    };

    // If email or dateOfBirth is changing, the resulting row must still
    // satisfy "email required for adults".
    if (data.email !== undefined || data.dateOfBirth !== undefined) {
      const resultingEmail = data.email !== undefined ? data.email : current.email;
      const resultingDob = data.dateOfBirth !== undefined ? data.dateOfBirth : current.date_of_birth;
      const tenantSettings = await getTenantSettings(tenantId);
      const timezone = resolveTenantTimezone(tenantSettings?.timezone);
      const resultingAge = calculateAge(resultingDob ?? null, timezone);
      const resultingIsAdult = resultingAge !== null && resultingAge >= 18;
      if (resultingIsAdult && (!resultingEmail || resultingEmail.trim().length === 0)) {
        throw new AppError('Email is required for adult students (18+)', 400);
      }
    }

    if (data.email) await refuseTakenEmail(db, tenantId, data.email, id);

    if (permitDateSent) {
      checkPermitDateOrder(data as unknown as Record<string, unknown>, {
        issueDate: current.learner_permit_issue_date,
        expiration: current.learner_permit_expiration,
      });
    }
  }

  // Training Hours (fix/112-followups, docs/ARCHITECTURE.md section 87):
  // hours_required on the student's ACTIVE behind-the-wheel enrollment - the
  // value create writes. Checked before anything is written; the enrollment
  // is then updated in the same statement as the student row, so the edit
  // saves whole or not at all.
  let hoursEnrollmentId: string | null = null;
  if (data.hoursRequired !== undefined && data.hoursRequired !== null) {
    hoursEnrollmentId = await trainingHoursEnrollmentToChange(db, id, tenantId, Number(data.hoursRequired));
  }

  values.push(id, tenantId);

  let trainingHoursUpdate = '';
  if (hoursEnrollmentId) {
    values.push(Number(data.hoursRequired), hoursEnrollmentId, userId ?? null);
    trainingHoursUpdate = `WITH training_hours AS (
       UPDATE enrollments
          SET hours_required = $${paramCount + 2}, updated_by = $${paramCount + 4}
        WHERE id = $${paramCount + 3} AND tenant_id = $${paramCount + 1}
     )
     `;
  }

  const result = await db.query(
    `${trainingHoursUpdate}UPDATE students
     SET ${fields.join(', ')}
     WHERE id = $${paramCount} AND tenant_id = $${paramCount + 1}
     RETURNING *`,
    values
  ).catch((error: unknown) => {
    throw asEmailTaken(error);
  });

  if (result.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }

  return keysToCamel(result.rows[0]) as Student;
};

/**
 * Generic fallback wording; the 409 itself names what blocks (e.g. "This
 * student has 3 lessons and a withdrawn enrollment, which must be kept, so
 * they can't be deleted.") - see describeDeleteBlockers.
 */
export const STUDENT_HAS_RECORDS_MESSAGE =
  'This student has lesson, payment or certificate records, which must be kept. Archive the student instead.';

export interface DeleteBlocker {
  kind: string;
  count: number;
}

const BLOCKER_LABELS: Record<string, [singular: string, plural: string]> = {
  lessons: ['a lesson', 'lessons'],
  payments: ['a payment', 'payments'],
  write_offs: ['a written-off balance', 'written-off balance entries'],
  certificates: ['a certificate', 'certificates'],
  completed_enrollments: ['a completed enrollment', 'completed enrollments'],
  withdrawn_enrollments: ['a withdrawn enrollment', 'withdrawn enrollments'],
  other_enrollments: ['an enrollment with recorded history', 'enrollments with recorded history'],
  attendance: ['a classroom attendance record', 'classroom attendance records'],
  cohort: ['a classroom cohort place', 'classroom cohort places'],
  fee_flags: ['a fee flag', 'fee flags'],
  invoices: ['an invoice', 'invoices'],
  payment_plans: ['a payment plan', 'payment plans'],
  lesson_invites: ['a lesson invite', 'lesson invites'],
  follow_ups: ['a follow-up', 'follow-ups'],
  recurring_patterns: ['a recurring lesson pattern', 'recurring lesson patterns'],
  converted_lead: ['a converted lead', 'converted leads'],
  close_outs: ['a drop record', 'drop records'],
  other_school_hours: ['hours from another school', 'entries of hours from another school'],
  archive_history: ['archive history', 'archive history'],
};

/** "3 lessons, a payment and a withdrawn enrollment". */
export function describeDeleteBlockers(blockers: DeleteBlocker[]): string {
  const parts = blockers.map(({ kind, count }) => {
    const [singular, plural] = BLOCKER_LABELS[kind] ?? ['a record', 'records'];
    if (kind === 'archive_history') return singular;
    return count === 1 ? singular : `${count} ${plural}`;
  });
  if (parts.length === 0) return 'records';
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}
// Two codes so the frontend never offers a button that would fail:
// archiveStudent only accepts a student with at least one completed
// enrollment (docs/ARCHITECTURE.md §16).
export const STUDENT_HAS_RECORDS_CAN_ARCHIVE = 'STUDENT_HAS_RECORDS_CAN_ARCHIVE';
export const STUDENT_HAS_RECORDS_CANNOT_ARCHIVE = 'STUDENT_HAS_RECORDS_CANNOT_ARCHIVE';

/**
 * Permanently delete a student - ONLY one with no history at all (a typo or
 * an empty duplicate). Any student with records gets a 409 and nothing is
 * touched: instruction records must be kept at least 3 years (VC §11108,
 * 13 CCR §344.32, docs/research/ca-dmv-recordkeeping.md) and payments are
 * append-only. See docs/ARCHITECTURE.md §66.
 *
 * Every student has at least one enrollment from creation (Constraint A),
 * so an enrollment only blocks when it is not empty. Empty means: still in
 * its initial state (status 'active', never completed / reopened /
 * withdrawn, no completion hash or ledger txid, no external-DE completion,
 * no manual hours, no payment arrangement) AND nothing hangs off it - no
 * lessons of any status, payments of any status, certificates, DE
 * attendance, cohort membership, fee flags or hours from another school
 * (removed ones too, §123). Student-level history also
 * blocks: invoices, payment plans, fee flags, lesson invites, follow-ups,
 * recurring lesson patterns, a converted lead, or any archive history.
 *
 * Check and delete run in one transaction. The student row and all of its
 * enrollment rows are locked FOR UPDATE first, which conflicts with the
 * FOR KEY SHARE lock every foreign-key insert takes on its parent row - so
 * a lesson, payment, certificate (etc.) being added concurrently either
 * commits before the check (and is seen by it) or waits and then fails its
 * foreign key. It can never be cascade-deleted unseen.
 *
 * Removed with the student: its empty enrollment rows and its
 * student_guardians link rows. Guardian records themselves are never
 * deleted (a guardian may be shared with a sibling).
 */
export const deleteStudent = async (
  id: string,
  tenantId: string
): Promise<void> => {
  logger.info('Delete requested for student', { tenantId, studentId: id });

  const client = await getClient();
  try {
    await client.query('BEGIN');

    const studentResult = await client.query(
      `SELECT id, archived_at, archive_hash, archive_held, archive_held_at
       FROM students
       WHERE id = $1 AND tenant_id = $2
       FOR UPDATE`,
      [id, tenantId]
    );
    if (studentResult.rows.length === 0) {
      throw new AppError('Student not found', 404);
    }
    const student = studentResult.rows[0];

    const enrollmentResult = await client.query(
      `SELECT id, completed, status
       FROM enrollments
       WHERE student_id = $1 AND tenant_id = $2
       FOR UPDATE`,
      [id, tenantId]
    );

    // Counts, not just yes/no, so the 409 can say exactly what must be kept
    // ("3 lessons and a withdrawn enrollment").
    const historyResult = await client.query(
      `SELECT
         (SELECT count(*) FROM enrollments e
          WHERE e.student_id = $1 AND e.tenant_id = $2 AND e.completed IS TRUE) AS completed_enrollments,
         (SELECT count(*) FROM enrollments e
          WHERE e.student_id = $1 AND e.tenant_id = $2 AND e.completed IS NOT TRUE AND e.status = 'withdrawn') AS withdrawn_enrollments,
         (SELECT count(*) FROM enrollments e
          WHERE e.student_id = $1 AND e.tenant_id = $2
            AND e.completed IS NOT TRUE AND e.status <> 'withdrawn'
            AND (
              e.status <> 'active'
              OR e.completed_at IS NOT NULL
              OR e.completion_hash IS NOT NULL
              OR e.ledger_txid IS NOT NULL
              OR e.reopened_at IS NOT NULL
              OR e.withdrawn_at IS NOT NULL
              OR e.external_de_completed IS TRUE
              OR COALESCE(e.manual_completed_hours, 0) <> 0
              OR e.payment_arrangement_set_at IS NOT NULL
              OR e.close_out_id IS NOT NULL
            )) AS other_enrollments,
         (SELECT count(*) FROM lessons l JOIN enrollments e ON e.id = l.enrollment_id
          WHERE e.student_id = $1 AND e.tenant_id = $2) AS lessons,
         (SELECT count(*) FROM payments p JOIN enrollments e ON e.id = p.enrollment_id
          WHERE e.student_id = $1 AND e.tenant_id = $2) AS payments,
         (SELECT count(*) FROM balance_write_offs w JOIN enrollments e ON e.id = w.enrollment_id
          WHERE e.student_id = $1 AND e.tenant_id = $2 AND w.tenant_id = $2) AS write_offs,
         (SELECT count(*) FROM certificates c JOIN enrollments e ON e.id = c.enrollment_id
          WHERE e.student_id = $1 AND e.tenant_id = $2) AS certificates,
         (SELECT count(*) FROM de_attendance a JOIN enrollments e ON e.id = a.enrollment_id
          WHERE e.student_id = $1 AND e.tenant_id = $2) AS attendance,
         (SELECT count(*) FROM de_cohort_enrollments ce JOIN enrollments e ON e.id = ce.enrollment_id
          WHERE e.student_id = $1 AND e.tenant_id = $2) AS cohort,
         (SELECT count(*) FROM other_school_hours h JOIN enrollments e ON e.id = h.enrollment_id
          WHERE e.student_id = $1 AND e.tenant_id = $2 AND h.tenant_id = $2) AS other_school_hours,
         (SELECT count(*) FROM fee_flags f
          WHERE f.tenant_id = $2
            AND (f.student_id = $1
                 OR f.enrollment_id IN (SELECT e.id FROM enrollments e
                                        WHERE e.student_id = $1 AND e.tenant_id = $2))) AS fee_flags,
         (SELECT count(*) FROM invoices i WHERE i.student_id = $1 AND i.tenant_id = $2) AS invoices,
         (SELECT count(*) FROM payment_plans pp WHERE pp.student_id = $1 AND pp.tenant_id = $2) AS payment_plans,
         (SELECT count(*) FROM lesson_invites li WHERE li.student_id = $1 AND li.tenant_id = $2) AS lesson_invites,
         (SELECT count(*) FROM follow_ups fu WHERE fu.student_id = $1 AND fu.tenant_id = $2) AS follow_ups,
         (SELECT count(*) FROM recurring_lesson_patterns r WHERE r.student_id = $1 AND r.tenant_id = $2) AS recurring_patterns,
         (SELECT count(*) FROM leads ld WHERE ld.converted_to_student_id = $1 AND ld.tenant_id = $2) AS converted_lead,
         (SELECT count(*) FROM student_close_outs co WHERE co.student_id = $1 AND co.tenant_id = $2) AS close_outs`,
      [id, tenantId]
    );

    const history = historyResult.rows[0] as Record<string, string | number>;
    const blockers: DeleteBlocker[] = Object.entries(history)
      .map(([kind, value]) => ({ kind, count: Number(value) }))
      .filter((b) => b.count > 0);
    const hasArchiveHistory =
      student.archived_at !== null ||
      student.archive_hash !== null ||
      student.archive_held === true ||
      student.archive_held_at !== null;
    if (hasArchiveHistory) blockers.push({ kind: 'archive_history', count: 1 });

    if (blockers.length > 0) {
      // Archive accepts a not-yet-archived student with a completed
      // enrollment - the same filter archiveStudent applies.
      const enrollments = enrollmentResult.rows as { completed: boolean; status: string }[];
      // Archive accepts (sealAndArchiveStudent): a completed enrollment, or
      // every enrollment completed/withdrawn - and, for everyone, the money
      // settled: nothing owed, no credit, balance known (§67).
      const allClosed =
        enrollments.length > 0 &&
        enrollments.every((e) => e.completed === true || e.status === 'withdrawn');
      const sealable = enrollments.some((e) => e.completed === true) || allClosed;
      const canArchive =
        student.archived_at === null &&
        sealable &&
        archiveMoneyBlocker(studentMoney((await loadEnrollmentBalances(tenantId, { studentId: id }, client)).values())) ===
          null;
      // Drop student (§67) is offered for a student still in the working
      // lists who has an active enrollment, or a withdrawn one that was
      // never dropped.
      const canCloseOut =
        student.archived_at === null &&
        (enrollments.some((e) => e.status === 'active') ||
          (Number(history.close_outs) === 0 && enrollments.some((e) => e.status === 'withdrawn' && !e.completed)));
      logger.info('Student delete blocked: student has records that must be kept', {
        tenantId,
        studentId: id,
        blockers: blockers.map((b) => b.kind),
        canArchive,
        canCloseOut,
      });
      throw new AppError(
        `This student has ${describeDeleteBlockers(blockers)}, which must be kept, so they can't be deleted.`,
        409,
        undefined,
        canArchive ? STUDENT_HAS_RECORDS_CAN_ARCHIVE : STUDENT_HAS_RECORDS_CANNOT_ARCHIVE,
        { blockers, canArchive, canCloseOut }
      );
    }

    // Explicit deletes rather than relying on ON DELETE CASCADE, so this
    // keeps working if those foreign keys are later tightened to RESTRICT.
    await client.query(
      'DELETE FROM student_guardians WHERE student_id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    await client.query(
      'DELETE FROM enrollments WHERE student_id = $1 AND tenant_id = $2',
      [id, tenantId]
    );
    await client.query(
      'DELETE FROM students WHERE id = $1 AND tenant_id = $2',
      [id, tenantId]
    );

    await client.query('COMMIT');
    logger.info('Permanently deleted student with no history', { tenantId, studentId: id });
  } catch (error) {
    await client.query('ROLLBACK');
    if (!(error instanceof AppError)) {
      logger.error('Failed to delete student', error as Error, { tenantId, studentId: id });
    }
    throw error;
  } finally {
    client.release();
  }
};

/**
 * Get students assigned (via a driver_training enrollment) to an
 * instructor. assigned_instructor_id moved to enrollments (Constraint A/D).
 * By default only the student's currently *active* enrollment counts
 * (the instructor's current roster); pass includeHistory to widen to every
 * enrollment status ever assigned to them (completed/withdrawn/inactive/
 * suspended included) - powers the instructor "My Students" History tab.
 */
export const getStudentsByInstructor = async (
  tenantId: string,
  instructorId: string,
  includeHistory = false
): Promise<Student[]> => {
  const statusFilter = includeHistory ? '' : " AND e.status = 'active'";
  const result = await query(
    `SELECT DISTINCT s.*${closeOutFactsColumnsSql('s')}
     FROM students s
     JOIN enrollments e ON e.student_id = s.id AND e.program_type = 'driver_training'${statusFilter}
     WHERE s.tenant_id = $1 AND e.tenant_id = $1 AND e.assigned_instructor_id = $2
     ORDER BY s.created_at DESC`,
    [tenantId, instructorId]
  );

  return attachProgress(result.rows.map(keysToCamel) as Student[], tenantId);
};

// =====================================================
// ARCHIVE (Phase 4 of docs/compliance-records-build-plan.md)
// =====================================================

export interface ArchiveReadyEntry {
  studentId: string;
  studentName: string;
  reason: 'permit_expired' | 'inactivity' | 'de_year_end' | 'withdrawn' | 'closed_out';
  // The date the reason is anchored to - permit expiration date,
  // last-activity date, DE completedAt, withdrawal date or close-out date
  // (school-local) - so the worklist can show "why" concretely.
  reasonDate: string;
  // 'withdrawn': the withdrawal reason as recorded (free text from the
  // plain Withdraw button). 'closed_out': the close-out reason code.
  withdrawnReason?: string | null;
  closeOutReasonCode?: string | null;
  // 'withdrawn': the grace period it cleared, so the row can say
  // "Withdrawn Mar 3 - Moved away, 90+ days ago".
  graceDays?: number;
  programTypes: Array<'driver_training' | 'driver_education'>;
}

export interface ArchiveWorklist {
  entries: ArchiveReadyEntry[];
  // Students who would otherwise be listed but whose money isn't settled -
  // never listed (archiving would hide it), only counted, so the Archive
  // page can say "3 waiting on an unpaid balance" / "2 waiting on a
  // refund" and link to Payments. A student counts in the first that
  // applies: still owed, else credit held, else balance unknown.
  waitingOnBalance: { count: number };
  waitingOnRefund: { count: number };
  waitingOnUnknownBalance: { count: number };
}

/**
 * Archive-eligibility worklist - live-computed on every call, the same
 * pattern dashboardService.getInstructorsWithExpiringLicenses uses (fetch
 * tenant settings/timezone, compute todayStr, compare fresh - zero
 * persisted "pending" state). Never writes anything; archiving itself is
 * always a separate, explicit admin action (archiveStudent) - this
 * function only ever answers "who is eligible right now and why."
 *
 * A student is eligible when EVERY enrollment clears its own rule (§16,
 * §67) - one active (or incomplete, not withdrawn) enrollment blocks:
 *  - completed driver_training: permit expired, else archive_inactivity_
 *    grace_days since the last lesson (or completion);
 *  - completed driver_education: calendar-year rollover;
 *  - withdrawn by Drop student (a close-out): right away (the drop was the
 *    decision);
 *  - withdrawn by the plain Withdraw button: archive_inactivity_grace_days
 *    since withdrawn_at, counted in school-local days.
 * AND the money is settled, for everyone (balanceService.archiveMoneyBlocker
 * - the same rule a manual archive enforces): owed = 0, credit = 0 and the
 * balance known (unknown never counts as settled). A student who otherwise
 * qualifies but isn't settled is not listed, only counted (waitingOn*).
 * Held students (archive_held) are excluded entirely; see getHeldStudents.
 */
export const getArchiveReadyWorklist = async (tenantId: string): Promise<ArchiveWorklist> => {
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);
  const todayStr = tenantToday(timezone);
  const graceDays = tenantSettings?.archiveInactivityGraceDays ?? 90;

  const candidatesResult = await query(
    `SELECT s.id AS student_id, s.full_name AS student_name,
       s.learner_permit_expiration,
       e.id AS enrollment_id, e.program_type, e.completed, e.completed_at, e.status,
       e.withdrawn_reason, e.close_out_id,
       ${tenantLocalDateSql('e.withdrawn_at', 2)} AS withdrawn_date_local,
       co.reason_code AS close_out_reason_code,
       ${tenantLocalDateSql('co.created_at', 2)} AS close_out_date_local
     FROM students s
     JOIN enrollments e ON e.student_id = s.id AND e.tenant_id = s.tenant_id
     LEFT JOIN student_close_outs co ON co.id = e.close_out_id AND co.tenant_id = s.tenant_id
     WHERE s.tenant_id = $1 AND s.archived_at IS NULL AND s.archive_held = false`,
    [tenantId, timezone]
  );

  type CandidateRow = {
    student_id: string;
    student_name: string;
    learner_permit_expiration: Date | null;
    enrollment_id: string;
    program_type: 'driver_training' | 'driver_education';
    completed: boolean;
    completed_at: Date | null;
    status: string;
    withdrawn_reason: string | null;
    close_out_id: string | null;
    withdrawn_date_local: string | null;
    close_out_reason_code: string | null;
    close_out_date_local: string | null;
  };

  const byStudent = new Map<string, { studentName: string; permitExpiration: Date | null; enrollments: CandidateRow[] }>();
  for (const row of candidatesResult.rows as CandidateRow[]) {
    const existing = byStudent.get(row.student_id);
    if (existing) {
      existing.enrollments.push(row);
    } else {
      byStudent.set(row.student_id, {
        studentName: row.student_name,
        permitExpiration: row.learner_permit_expiration,
        enrollments: [row],
      });
    }
  }

  // Batched "most recent lesson date per driver_training enrollment" -
  // one query for every candidate BTW enrollment, not N+1.
  const btwEnrollmentIds = Array.from(byStudent.values())
    .flatMap((s) => s.enrollments)
    .filter((e) => e.program_type === 'driver_training' && e.completed)
    .map((e) => e.enrollment_id);

  const lastLessonByEnrollment = new Map<string, string>();
  if (btwEnrollmentIds.length > 0) {
    const lastLessonResult = await query(
      `SELECT enrollment_id, MAX(date) AS last_date
       FROM lessons
       WHERE enrollment_id = ANY($1::uuid[]) AND tenant_id = $2
       GROUP BY enrollment_id`,
      [btwEnrollmentIds, tenantId]
    );
    for (const row of lastLessonResult.rows as { enrollment_id: string; last_date: Date }[]) {
      lastLessonByEnrollment.set(row.enrollment_id, row.last_date.toISOString().split('T')[0]);
    }
  }

  const eligible: ArchiveReadyEntry[] = [];

  for (const [studentId, student] of byStudent.entries()) {
    // Every enrollment must independently clear its own rule for the
    // student to be eligible - one that doesn't blocks the whole student.
    let isEligible = true;
    let entry: Omit<ArchiveReadyEntry, 'studentId' | 'studentName' | 'programTypes'> | null = null;
    const programTypes = new Set<'driver_training' | 'driver_education'>();

    for (const enrollment of student.enrollments) {
      programTypes.add(enrollment.program_type);

      if (!enrollment.completed && enrollment.status === 'withdrawn') {
        if (enrollment.close_out_id && enrollment.close_out_date_local) {
          entry = entry ?? {
            reason: 'closed_out',
            reasonDate: enrollment.close_out_date_local,
            closeOutReasonCode: enrollment.close_out_reason_code,
          };
          continue;
        }
        const withdrawnDate = enrollment.withdrawn_date_local;
        if (withdrawnDate && daysBetweenTenantDates(withdrawnDate, todayStr) >= graceDays) {
          entry = entry ?? {
            reason: 'withdrawn',
            reasonDate: withdrawnDate,
            withdrawnReason: enrollment.withdrawn_reason,
            graceDays,
          };
          continue;
        }
        isEligible = false;
        break;
      }

      if (!enrollment.completed) {
        // An incomplete enrollment of either program blocks archiving
        // outright - "stalled, may renew and return" stays active.
        isEligible = false;
        break;
      }

      if (enrollment.program_type === 'driver_training') {
        const permitExpiration = student.permitExpiration
          ? student.permitExpiration.toISOString().split('T')[0]
          : null;

        if (permitExpiration && daysBetweenTenantDates(permitExpiration, todayStr) > 0) {
          entry = { reason: 'permit_expired', reasonDate: permitExpiration };
          continue;
        }

        if (!permitExpiration) {
          const lastActivity =
            lastLessonByEnrollment.get(enrollment.enrollment_id) ??
            (enrollment.completed_at ? enrollment.completed_at.toISOString().split('T')[0] : null);

          if (lastActivity && daysBetweenTenantDates(lastActivity, todayStr) >= graceDays) {
            entry = entry ?? { reason: 'inactivity', reasonDate: lastActivity };
            continue;
          }
        }

        isEligible = false;
        break;
      }

      // driver_education: pure calendar-year rollover.
      const completedYear = enrollment.completed_at ? enrollment.completed_at.getUTCFullYear() : null;
      const todayYear = parseInt(todayStr.slice(0, 4), 10);
      if (completedYear !== null && todayYear > completedYear) {
        entry = entry ?? {
          reason: 'de_year_end',
          reasonDate: (enrollment.completed_at as Date).toISOString().split('T')[0],
        };
        continue;
      }

      isEligible = false;
      break;
    }

    if (isEligible && entry) {
      eligible.push({
        studentId,
        studentName: student.studentName,
        ...entry,
        programTypes: Array.from(programTypes),
      });
    }
  }

  // Never list a student whose money isn't settled (the shared balance
  // calculation, balanceService.ts) - archiving would hide a debt from Who
  // owes you, or credit from Credits to refund.
  const balances = await loadEnrollmentBalances(tenantId, { studentIds: eligible.map((e) => e.studentId) });
  const moneyByStudent = studentMoneyByStudent(balances.values());
  const entries: ArchiveReadyEntry[] = [];
  let owing = 0;
  let refund = 0;
  let unknown = 0;
  for (const e of eligible) {
    const blocker = archiveMoneyBlocker(moneyByStudent.get(e.studentId) ?? { owed: 0, credit: 0, unknown: false });
    if (!blocker) entries.push(e);
    else if (blocker.code === STUDENT_STILL_OWES_CODE) owing += 1;
    else if (blocker.code === STUDENT_HAS_CREDIT_CODE) refund += 1;
    else unknown += 1;
  }

  return {
    entries: entries.sort((a, b) => a.reasonDate.localeCompare(b.reasonDate)),
    waitingOnBalance: { count: owing },
    waitingOnRefund: { count: refund },
    waitingOnUnknownBalance: { count: unknown },
  };
};

export interface HeldStudentEntry {
  studentId: string;
  studentName: string;
  archiveHoldReason: string | null;
  archiveHeldAt: string | null;
  archiveHeldByName: string | null;
}

/**
 * The "Held" review list - every currently-held student, visible so a
 * hold (deliberately permanent, no auto-expiry - see the archive_held
 * migration comment) can be periodically reviewed and cleared rather than
 * silently accumulating forgotten.
 */
export const getHeldStudents = async (tenantId: string): Promise<HeldStudentEntry[]> => {
  const result = await query(
    `SELECT s.id AS student_id, s.full_name AS student_name, s.archive_hold_reason,
       s.archive_held_at, u.full_name AS archive_held_by_name
     FROM students s
     LEFT JOIN users u ON u.id = s.archive_held_by
     WHERE s.tenant_id = $1 AND s.archive_held = true
     ORDER BY s.archive_held_at DESC`,
    [tenantId]
  );

  return result.rows.map((row) => ({
    studentId: row.student_id,
    studentName: row.student_name,
    archiveHoldReason: row.archive_hold_reason,
    archiveHeldAt: row.archive_held_at ? row.archive_held_at.toISOString() : null,
    archiveHeldByName: row.archive_held_by_name,
  }));
};

/**
 * Hold a student out of the archive-eligibility worklist - a known
 * returner. No auto-expiry by design (see migration 027's comment); stays
 * held until clearArchiveHold is called explicitly, kept visible via
 * getHeldStudents.
 */
export const holdStudentFromArchive = async (
  studentId: string,
  tenantId: string,
  userId: string,
  reason: string
): Promise<void> => {
  const result = await query(
    `UPDATE students
     SET archive_held = true, archive_hold_reason = $1, archive_held_at = now(), archive_held_by = $2
     WHERE id = $3 AND tenant_id = $4
     RETURNING id`,
    [reason, userId, studentId, tenantId]
  );

  if (result.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }
};

/**
 * Clear a hold - the student becomes re-evaluable on the next worklist
 * load. Does NOT archive them itself; whether they then appear on the
 * worklist depends entirely on whether their own trigger still applies.
 */
export const clearArchiveHold = async (studentId: string, tenantId: string): Promise<void> => {
  const result = await query(
    `UPDATE students
     SET archive_held = false, archive_hold_reason = NULL, archive_held_at = NULL, archive_held_by = NULL
     WHERE id = $1 AND tenant_id = $2
     RETURNING id`,
    [studentId, tenantId]
  );

  if (result.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }
};

/**
 * Seals a student's record: computes a no-PII SHA-256 archive_hash over
 * every enrollment's provable facts and sets archived_at. One code path
 * for all three callers (the worklist's per-row Archive action, the bulk
 * "Archive all eligible" action, and the manual "Archive early" action) -
 * they differ only in how they arrive at `studentId`, never in what
 * sealing does.
 *
 * Requires at least one completed enrollment (400 otherwise - nothing to
 * seal); does NOT re-check the eligibility trigger itself, since "Archive
 * early" is explicitly allowed to seal before the trigger would naturally
 * fire (this is intentional per the spec, not a missing guard).
 *
 * A restore (archived_at -> NULL) leaves archive_hash/archive_ledger_txid
 * untouched - "this was sealed once" is a historical fact, mirroring
 * reopenEnrollment's own "never clears completion_hash" precedent. If the
 * student is later re-archived (after re-completing something new), this
 * function OVERWRITES archive_hash with a fresh one and resets
 * archive_ledger_txid to NULL, since a new hash needs its own (future,
 * unbuilt) anchor - the row holds only the latest seal, an honest history
 * of the record's most recent final state.
 */
export const archiveStudent = async (
  studentId: string,
  tenantId: string,
  userId: string
): Promise<Student> => {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const student = await sealAndArchiveStudent(client, tenantId, studentId, userId);
    await client.query('COMMIT');
    return student;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};

// Re-exported for existing importers; the rule lives in balanceService.
export { STUDENT_STILL_OWES_CODE };

/**
 * The seal-and-archive write behind archiveStudent (worklist row, bulk
 * "Archive all eligible", "Archive early"). Runs entirely on the given
 * client; locks the student row first. Drop student never calls it - a
 * drop never archives.
 *
 * Who can be archived:
 *  - a student with at least one completed enrollment (§16 - "Archive
 *    early" may precede the worklist trigger), or
 *  - a student whose enrollments are ALL completed or withdrawn, with at
 *    least one withdrawn (§67);
 *  - and, for EVERY student, only once the money is settled
 *    (balanceService.archiveMoneyBlocker): nothing owed, no credit held,
 *    and a balance that can be worked out. Otherwise 409 with the reason
 *    (STUDENT_STILL_OWES / STUDENT_HAS_CREDIT / BALANCE_UNKNOWN), so the
 *    student stays in the lists where the money is collected or refunded.
 *    Behavior change (feat/drop-student-balance-box): a completed student
 *    who owes can no longer be archived until settled.
 *
 * The seal (archive_hash) is SHA-256 over IDs, dates, numbers and enums
 * only - never a name, email, phone, address or free-text note:
 *  - each completed enrollment exactly as before (§16) - so a student with
 *    no withdrawn enrollment, close-out or write-off seals byte-for-byte as
 *    it always did;
 *  - each withdrawn enrollment (§67): enrollmentId, programType,
 *    status 'withdrawn', withdrawnDate (school-local), withdrawalReasonCode
 *    (the close-out reason code, null for a plain Withdraw), closeOutId,
 *    lessonsTaught [{date, durationMinutes, instructorId}] (completed
 *    lessons only), hoursTaught, the DE cohort/attended days, and any
 *    certificate serials;
 *  - writeOffs per enrollment [{id, entryType, amount, reasonCode,
 *    reversesId, closeOutId}] when there are any;
 *  - closeOuts [{id, reasonCode, closedDate, lessonsCancelled,
 *    amountWrittenOff}] when there are any;
 *  - the school's license number and the archive date.
 */
export async function sealAndArchiveStudent(
  db: Queryable,
  tenantId: string,
  studentId: string,
  userId: string
): Promise<Student> {
  const studentResult = await db.query(
    `SELECT id FROM students WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [studentId, tenantId]
  );
  if (studentResult.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }

  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);

  const enrollmentsResult = await db.query(
    `SELECT *, ${tenantLocalDateSql('withdrawn_at', 3)} AS withdrawn_date_local
     FROM enrollments WHERE student_id = $1 AND tenant_id = $2
     ORDER BY created_at ASC`,
    [studentId, tenantId, timezone]
  );
  const enrollments = enrollmentsResult.rows.map((row) => ({
    ...(keysToCamel(row) as import('../types').Enrollment),
    withdrawnDateLocal: row.withdrawn_date_local as string | null,
  }));

  const completedEnrollments = enrollments.filter((e) => e.completed);
  const withdrawnEnrollments = enrollments.filter((e) => !e.completed && e.status === 'withdrawn');
  const allDone = enrollments.length > 0 && enrollments.every((e) => e.completed || e.status === 'withdrawn');

  if (completedEnrollments.length === 0 && (!allDone || withdrawnEnrollments.length === 0)) {
    throw new AppError(
      'Student has no completed or withdrawn enrollment to archive - an active enrollment must be completed or withdrawn first',
      400
    );
  }
  const moneyBlocker = archiveMoneyBlocker(studentMoney((await loadEnrollmentBalances(tenantId, { studentId }, db)).values()));
  if (moneyBlocker) {
    throw new AppError(moneyBlocker.message, 409, undefined, moneyBlocker.code);
  }

  const writeOffsResult = await db.query(
    `SELECT id, enrollment_id, entry_type, amount, reason_code, reverses_id, close_out_id
     FROM balance_write_offs WHERE tenant_id = $1 AND enrollment_id = ANY($2::uuid[])
     ORDER BY created_at ASC, id ASC`,
    [tenantId, enrollments.map((e) => e.id)]
  );
  const writeOffsByEnrollment = new Map<string, unknown[]>();
  for (const row of writeOffsResult.rows) {
    const list = writeOffsByEnrollment.get(row.enrollment_id) ?? [];
    list.push({
      id: row.id,
      entryType: row.entry_type,
      amount: Number(row.amount),
      reasonCode: row.reason_code,
      reversesId: row.reverses_id,
      closeOutId: row.close_out_id,
    });
    writeOffsByEnrollment.set(row.enrollment_id, list);
  }
  const closeOutReasonById = new Map<string, string>();
  const closeOutsResult = await db.query(
    `SELECT id, reason_code, ${tenantLocalDateSql('created_at', 3)} AS closed_date,
            lessons_cancelled, amount_written_off
     FROM student_close_outs WHERE tenant_id = $1 AND student_id = $2
     ORDER BY created_at ASC, id ASC`,
    [tenantId, studentId, timezone]
  );
  for (const row of closeOutsResult.rows) closeOutReasonById.set(row.id, row.reason_code);

  const enrollmentPayloads: Record<string, unknown>[] = [];
  for (const enrollment of [...completedEnrollments, ...withdrawnEnrollments]) {
    const certificatesResult = await db.query(
      `SELECT serial_number FROM certificates WHERE enrollment_id = $1 AND tenant_id = $2 ORDER BY serial_number`,
      [enrollment.id, tenantId]
    );
    const certificateSerials = certificatesResult.rows.map((r) => r.serial_number);
    const writeOffs = writeOffsByEnrollment.get(enrollment.id) ?? [];
    let payload: Record<string, unknown>;

    if (enrollment.completed) {
      // Unchanged from §16 so existing seals reproduce exactly.
      if (enrollment.programType === 'driver_training') {
        const lessonsResult = await db.query(
          `SELECT date, duration, instructor_id FROM lessons
           WHERE enrollment_id = $1 AND tenant_id = $2 AND status = 'completed'
           ORDER BY date, start_time`,
          [enrollment.id, tenantId]
        );
        payload = {
          enrollmentId: enrollment.id,
          programType: enrollment.programType,
          totalHours: enrollment.hoursRequired,
          completedAt: enrollment.completedAt,
          lessons: lessonsResult.rows.map((r) => ({
            date: r.date instanceof Date ? r.date.toISOString().split('T')[0] : r.date,
            durationMinutes: Number(r.duration) * 60,
            instructorId: r.instructor_id,
          })),
          certificateSerials,
        };
      } else {
        payload = {
          enrollmentId: enrollment.id,
          programType: enrollment.programType,
          totalHours: enrollment.manualCompletedHours ?? enrollment.hoursRequired,
          completedAt: enrollment.completedAt,
          cohort: await getCohortSealFacts(db, tenantId, enrollment.id),
          certificateSerials,
        };
      }
    } else {
      // Withdrawn (§67). Dates read as text in SQL, never via a JS Date.
      const lessonsResult = await db.query(
        `SELECT date::text AS date, duration, instructor_id FROM lessons
         WHERE enrollment_id = $1 AND tenant_id = $2 AND status = 'completed'
         ORDER BY date, start_time, id`,
        [enrollment.id, tenantId]
      );
      const lessonsTaught = lessonsResult.rows.map((r) => ({
        date: r.date as string,
        durationMinutes: Math.round(Number(r.duration) * 60),
        instructorId: r.instructor_id as string,
      }));
      const closeOutId = (enrollment as { closeOutId?: string | null }).closeOutId ?? null;
      payload = {
        enrollmentId: enrollment.id,
        programType: enrollment.programType,
        status: 'withdrawn',
        withdrawnDate: enrollment.withdrawnDateLocal,
        withdrawalReasonCode: closeOutId ? closeOutReasonById.get(closeOutId) ?? null : null,
        closeOutId,
        lessonsTaught,
        hoursTaught: Math.round(lessonsTaught.reduce((sum, l) => sum + l.durationMinutes, 0) / 60 * 100) / 100,
        cohort: enrollment.programType === 'driver_education'
          ? await getCohortSealFacts(db, tenantId, enrollment.id)
          : null,
        certificateSerials,
      };
    }

    if (writeOffs.length > 0) payload.writeOffs = writeOffs;
    enrollmentPayloads.push(payload);
  }

  const hashPayload: Record<string, unknown> = {
    studentId,
    enrollments: enrollmentPayloads,
    schoolLicenseNumber: tenantSettings?.licenseNumber ?? null,
    archiveDate: tenantToday(timezone),
  };
  if (closeOutsResult.rows.length > 0) {
    hashPayload.closeOuts = closeOutsResult.rows.map((row) => ({
      id: row.id,
      reasonCode: row.reason_code,
      closedDate: row.closed_date,
      lessonsCancelled: Number(row.lessons_cancelled),
      amountWrittenOff: Number(row.amount_written_off),
    }));
  }

  const archiveHash = crypto.createHash('sha256').update(JSON.stringify(hashPayload)).digest('hex');

  const result = await db.query(
    `UPDATE students
     SET archived_at = now(), archived_by = $1, archive_hash = $2, archive_ledger_txid = NULL
     WHERE id = $3 AND tenant_id = $4
     RETURNING *`,
    [userId, archiveHash, studentId, tenantId]
  );

  logger.info('Archived student', {
    tenantId,
    studentId,
    completedEnrollments: completedEnrollments.length,
    withdrawnEnrollments: withdrawnEnrollments.length,
  });

  return keysToCamel(result.rows[0]) as Student;
}

/** DE classroom facts for the seal: cohort, teacher and attended days. */
async function getCohortSealFacts(db: Queryable, tenantId: string, enrollmentId: string) {
  const cohortResult = await db.query(
    `SELECT dc.id AS cohort_id, dc.teacher_instructor_id
     FROM de_cohort_enrollments dce
     JOIN de_cohorts dc ON dc.id = dce.cohort_id
     WHERE dce.enrollment_id = $1 AND dce.tenant_id = $2`,
    [enrollmentId, tenantId]
  );
  const attendanceResult = await db.query(
    `SELECT DISTINCT s.curriculum_day
     FROM de_attendance a
     JOIN de_cohort_sessions s ON s.id = a.session_id
     WHERE a.enrollment_id = $1 AND a.tenant_id = $2 AND a.present = true
     ORDER BY s.curriculum_day`,
    [enrollmentId, tenantId]
  );
  return cohortResult.rows[0]
    ? {
        cohortId: cohortResult.rows[0].cohort_id,
        teacherInstructorId: cohortResult.rows[0].teacher_instructor_id,
        attendedCurriculumDays: attendanceResult.rows.map((r) => r.curriculum_day),
      }
    : null;
}

/**
 * Restore an archived student back to the working view. Deliberately
 * leaves archive_hash/archive_ledger_txid in place - "this record was
 * sealed once" is a historical fact that survives a restore, exactly
 * mirroring reopenEnrollment's own "never clears completion_hash"
 * precedent. If the student is re-archived later, archiveStudent
 * overwrites both with a fresh seal.
 */
export const restoreStudent = async (studentId: string, tenantId: string): Promise<Student> => {
  const result = await query(
    `UPDATE students
     SET archived_at = NULL
     WHERE id = $1 AND tenant_id = $2
     RETURNING *`,
    [studentId, tenantId]
  );

  if (result.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }

  return keysToCamel(result.rows[0]) as Student;
};

export interface ArchivedStudentEntry {
  studentId: string;
  studentName: string;
  archivedAt: string;
  archiveHash: string | null;
  archiveLedgerTxid: string | null;
  programTypes: Array<'driver_training' | 'driver_education'>;
}

/**
 * The sealed archive, for the browse view's year -> month grouping.
 * Grouping itself happens on the frontend (matching this codebase's
 * existing convention of shipping a flat, sorted list and letting the
 * page do date-bucket presentation - see Certificates.tsx's log) - this
 * just returns every archived student, newest-sealed-first.
 */
export const getArchivedStudents = async (tenantId: string): Promise<ArchivedStudentEntry[]> => {
  const result = await query(
    `SELECT s.id AS student_id, s.full_name AS student_name, s.archived_at,
       s.archive_hash, s.archive_ledger_txid,
       array_agg(DISTINCT e.program_type) AS program_types
     FROM students s
     LEFT JOIN enrollments e ON e.student_id = s.id
     WHERE s.tenant_id = $1 AND s.archived_at IS NOT NULL
     GROUP BY s.id
     ORDER BY s.archived_at DESC`,
    [tenantId]
  );

  return result.rows.map((row) => ({
    studentId: row.student_id,
    studentName: row.student_name,
    archivedAt: row.archived_at.toISOString(),
    archiveHash: row.archive_hash,
    archiveLedgerTxid: row.archive_ledger_txid,
    programTypes: (row.program_types || []).filter((p: string | null) => p !== null),
  }));
};
