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
import { resolveTenantTimezone, tenantToday, daysBetweenTenantDates } from '../utils/tenantTime';
import { computeStudentProgress, calculateAge } from './studentProgressService';
import { countGuardiansForStudentsBatch, getGuardiansForStudentsBatch, getGuardiansForStudent, StudentGuardianLink } from './studentGuardianService';
import { getOutstandingFlagsForStudentsBatch, getOutstandingFlagsForStudent } from './feeFlagService';
import { findExactGuardianMatch, getGuardianById } from './guardianService';
import {
  getDisplayDriverTrainingEnrollmentsBatch,
  getDeEnrollmentsBatch,
  getEnrollmentsForStudent,
  computePaymentSummary,
} from './enrollmentService';

const logger = createLogger('StudentService');

/**
 * Helper to convert empty strings to null (for date fields)
 */
const emptyToNull = (value: any): any => {
  return value === '' ? null : value;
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
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Combines a student's BTW and DE per-enrollment payment summaries into
 * one list-level total - a person can owe on either program, or both at
 * once, since payments now attach to whichever enrollment (BTW or DE)
 * the payment is actually for (paymentService.createPayment). Each input
 * is already computed by the identical computePaymentSummary the
 * Enrollments tab uses per-enrollment (enrollmentService.
 * attachProgressAndPayments) - this never recomputes a balance, only
 * sums two already-correct ones.
 *
 * 'unknown'/null only when NEITHER program has a computable total. A
 * computable balance on one program and 'unknown' on the other still
 * yields a real combined total - 'unknown' means "not computable," not
 * "zero," so it contributes nothing to the sum rather than blocking it.
 */
function combinePaymentSummaries(
  btw: import('../types').EnrollmentPaymentSummary | null,
  de: import('../types').EnrollmentPaymentSummary | null
): import('../types').EnrollmentPaymentSummary | undefined {
  if (!btw && !de) return undefined;

  const totalPaid = round2((btw?.totalPaid ?? 0) + (de?.totalPaid ?? 0));
  const btwBalance = btw?.outstandingBalance;
  const deBalance = de?.outstandingBalance;

  if (btwBalance == null && deBalance == null) {
    return { totalPaid, outstandingBalance: null, paymentStatus: 'unknown', creditBalance: null };
  }

  const outstandingBalance = round2((btwBalance ?? 0) + (deBalance ?? 0));
  let paymentStatus: import('../types').EnrollmentPaymentSummary['paymentStatus'] = 'unpaid';
  if (outstandingBalance === 0 && totalPaid > 0) {
    paymentStatus = 'paid';
  } else if (totalPaid > 0 && outstandingBalance > 0) {
    paymentStatus = 'partial';
  }

  // Same null-means-"not computable" convention as outstandingBalance
  // above - summed across both programs' already-computed credit figures,
  // never recomputed from scratch here.
  const btwCredit = btw?.creditBalance;
  const deCredit = de?.creditBalance;
  const creditBalance = btwCredit == null && deCredit == null
    ? null
    : round2((btwCredit ?? 0) + (deCredit ?? 0));

  return { totalPaid, outstandingBalance, paymentStatus, creditBalance };
}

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
        `SELECT enrollment_id, status, duration, cost FROM lessons WHERE tenant_id = $1 AND enrollment_id = ANY($2::uuid[])`,
        [tenantId, enrollmentIds]
      )
    : { rows: [] as any[] };

  const lessonsByEnrollment = new Map<string, { status: Lesson['status']; duration: number; cost: number }[]>();
  for (const row of lessonsResult.rows) {
    const list = lessonsByEnrollment.get(row.enrollment_id) ?? [];
    list.push({ status: row.status as Lesson['status'], duration: parseFloat(row.duration), cost: parseFloat(row.cost) });
    lessonsByEnrollment.set(row.enrollment_id, list);
  }

  // Batched payment totals per enrollment, for the derived paymentSummary
  // attached below (mirrors enrollmentService's own derive-don't-cache
  // computation, reused here so Payments.tsx's list view doesn't need a
  // per-student detail fetch). Covers BOTH the BTW enrollment ids AND the
  // DE enrollment ids in one query - a payment can attach to either
  // program's enrollment (see paymentService.createPayment), so both
  // must be included for paidByEnrollment to be complete.
  const deEnrollmentIds = Array.from(deEnrollments.values()).map(e => e.id);
  const allPaymentEnrollmentIds = [...enrollmentIds, ...deEnrollmentIds];
  // NET paid (payments-adjustments) - same per-payment
  // GREATEST(0, amount - adjustments) floor as
  // enrollmentService.attachProgressAndPayments's identical query, kept
  // in sync with it rather than factored into a shared helper (this
  // repo's own established convention for a well-documented SQL shape
  // repeated at a few call sites - see paymentReportingService.ts's own
  // lesson_totals/payment_totals CTEs for the precedent).
  const paymentsResult = allPaymentEnrollmentIds.length > 0
    ? await query(
        `SELECT enrollment_id, COALESCE(SUM(net_paid), 0) AS total_paid
         FROM (
           SELECT p.enrollment_id,
                  GREATEST(0, p.amount - COALESCE(adj.total_adjusted, 0)) AS net_paid
           FROM payments p
           LEFT JOIN (
             SELECT payment_id, SUM(amount) AS total_adjusted
             FROM payment_adjustments
             GROUP BY payment_id
           ) adj ON adj.payment_id = p.id
           WHERE p.tenant_id = $1 AND p.enrollment_id = ANY($2::uuid[]) AND p.status = 'confirmed'
         ) net_payments
         GROUP BY enrollment_id`,
        [tenantId, allPaymentEnrollmentIds]
      )
    : { rows: [] as any[] };
  const paidByEnrollment = new Map<string, number>();
  for (const row of paymentsResult.rows) {
    paidByEnrollment.set(row.enrollment_id, parseFloat(row.total_paid));
  }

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

    // Derived, not stored (Payments.tsx's list view) - mirrors `progress`:
    // combines BOTH programs' balances into one summary, since a person
    // can owe on their BTW enrollment, their DE enrollment, or both at
    // once. Each program's own totalCost/totalPaid/outstandingBalance is
    // computed via the identical computePaymentSummary the Enrollments
    // tab already uses per-enrollment (attachProgressAndPayments) - never
    // a second/different balance calculation - then summed here. 'unknown'
    // only when NEITHER program has a computable total (a totalCost-less,
    // lesson-less BTW enrollment and no DE enrollment at all); a
    // computable DE balance alongside an unknown BTW one (or vice versa)
    // still yields a real combined total, since "not computable yet" for
    // one program isn't the same as "zero" - it just doesn't add anything
    // knowable to the sum.
    const btwSummary = enrollment
      ? computePaymentSummary(enrollment, lessonsByEnrollment.get(enrollment.id) ?? [], paidByEnrollment.get(enrollment.id) ?? 0)
      : null;
    const deSummary = deRow
      ? computePaymentSummary({ totalCost: deRow.totalCost }, [], paidByEnrollment.get(deRow.id) ?? 0)
      : null;
    const paymentSummary = combinePaymentSummaries(btwSummary, deSummary);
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
  limit: number = 50
): Promise<{ students: Student[]; total: number; page: number; totalPages: number }> => {
  const startTime = Date.now();
  logger.info('Fetching all students', { tenantId, page, limit });

  try {
    const offset = (page - 1) * limit;

    // Get total count. archived_at IS NULL is the entire "exclude from
    // working views" mechanism (Phase 4 archive) - an archived student
    // stays fully intact in the DB and remains reachable via
    // getStudentById/searchPeople (neither filters on it), just off this
    // default list.
    const countResult = await query(
      'SELECT COUNT(*) FROM students WHERE tenant_id = $1 AND archived_at IS NULL',
      [tenantId]
    );
    const total = parseInt(countResult.rows[0].count);

    // Get students. created_by_name/updated_by_name resolve the audit
    // columns' user IDs to display names for the Students list's History
    // column (AuditColumn) - left joins since created_by/updated_by are
    // nullable and users.id ON DELETE SET NULL can leave them null too.
    const result = await query(
      `SELECT s.*, cu.full_name AS created_by_name, uu.full_name AS updated_by_name
       FROM students s
       LEFT JOIN users cu ON cu.id = s.created_by
       LEFT JOIN users uu ON uu.id = s.updated_by
       WHERE s.tenant_id = $1 AND s.archived_at IS NULL
       ORDER BY s.created_at DESC
       LIMIT $2 OFFSET $3`,
      [tenantId, limit, offset]
    );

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
    };
  } catch (error) {
    logger.error('Failed to fetch students', error as Error, { tenantId, page, limit });
    throw error;
  }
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
    `SELECT s.*, cu.full_name AS created_by_name, uu.full_name AS updated_by_name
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

  // Combined paymentSummary (BTW + DE), matching attachProgress's own
  // combinePaymentSummaries exactly - a single-student read previously
  // returned no top-level paymentSummary at all, which silently broke any
  // caller that fetches a student individually (e.g. Payments.tsx
  // resolving a "who owes you" row for a student not already in its own
  // loaded list) and then expects the same paymentSummary shape the list
  // endpoint already provides. Reuses the SAME per-enrollment
  // paymentSummary objects enrollments already carries (attached by
  // getEnrollmentsForStudent -> attachProgressAndPayments) - no new
  // query, no second balance calculation. DE enrollment resolution
  // mirrors activeDriverTraining's own preference order (active, then
  // most-recently-completed, then most-recently-updated) for consistency,
  // applied in-memory to the same enrollments list.
  const deEnrollments = enrollments.filter(e => e.programType === 'driver_education');
  const displayDe =
    deEnrollments.find(e => e.status === 'active') ??
    deEnrollments
      .filter(e => e.completedAt !== null)
      .sort((a, b) => new Date(b.completedAt as Date).getTime() - new Date(a.completedAt as Date).getTime())[0] ??
    deEnrollments
      .slice()
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
  const paymentSummary = combinePaymentSummaries(
    activeDriverTraining?.paymentSummary ?? null,
    displayDe?.paymentSummary ?? null
  );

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
    if (data.email) {
      const existing = await client.query(
        'SELECT id FROM students WHERE email = $1 AND tenant_id = $2',
        [data.email, tenantId]
      );

      if (existing.rows.length > 0) {
        logger.warn('Duplicate student email detected', {
          tenantId,
          email: data.email,
        });
        throw new AppError('Student with this email already exists', 400);
      }
    }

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
  } catch (error) {
    await client.query('ROLLBACK');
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
    if (data.email) {
      const existing = await client.query(
        'SELECT id FROM students WHERE email = $1 AND tenant_id = $2',
        [data.email, tenantId]
      );
      if (existing.rows.length > 0) {
        throw new AppError('Student with this email already exists', 400);
      }
    }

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
  } catch (error) {
    await client.query('ROLLBACK');
    logger.error('Failed to create student with guardians, rolled back', error as Error, { tenantId });
    throw error;
  } finally {
    client.release();
  }
};

/**
 * Update student
 */
export const updateStudent = async (
  id: string,
  tenantId: string,
  data: Partial<Student>,
  userId?: string
): Promise<Student> => {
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
    values.push(data.email);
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

  // If email or dateOfBirth is changing, verify the resulting row still
  // satisfies "email required for adults" - requires reading the current
  // row when only one of the two is present in this patch.
  if (data.email !== undefined || data.dateOfBirth !== undefined) {
    const current = await getStudentById(id, tenantId);
    if (!current) {
      throw new AppError('Student not found', 404);
    }
    const resultingEmail = data.email !== undefined ? data.email : current.email;
    const resultingDob = data.dateOfBirth !== undefined ? data.dateOfBirth : current.dateOfBirth;
    const tenantSettings = await getTenantSettings(tenantId);
    const timezone = resolveTenantTimezone(tenantSettings?.timezone);
    const resultingAge = calculateAge(resultingDob ?? null, timezone);
    const resultingIsAdult = resultingAge !== null && resultingAge >= 18;
    if (resultingIsAdult && (!resultingEmail || resultingEmail.trim().length === 0)) {
      throw new AppError('Email is required for adult students (18+)', 400);
    }
  }

  values.push(id, tenantId);

  const result = await query(
    `UPDATE students
     SET ${fields.join(', ')}
     WHERE id = $${paramCount} AND tenant_id = $${paramCount + 1}
     RETURNING *`,
    values
  );

  if (result.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }

  return keysToCamel(result.rows[0]) as Student;
};

export const STUDENT_HAS_RECORDS_MESSAGE =
  'This student has lesson, payment or certificate records, which must be kept. Archive the student instead.';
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
 * attendance, cohort membership or fee flags. Student-level history also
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
      `SELECT id, completed
       FROM enrollments
       WHERE student_id = $1 AND tenant_id = $2
       FOR UPDATE`,
      [id, tenantId]
    );

    const historyResult = await client.query(
      `SELECT
         EXISTS (
           SELECT 1 FROM enrollments e
           WHERE e.student_id = $1 AND e.tenant_id = $2
             AND (
               e.status <> 'active'
               OR e.completed IS TRUE
               OR e.completed_at IS NOT NULL
               OR e.completion_hash IS NOT NULL
               OR e.ledger_txid IS NOT NULL
               OR e.reopened_at IS NOT NULL
               OR e.withdrawn_at IS NOT NULL
               OR e.external_de_completed IS TRUE
               OR COALESCE(e.manual_completed_hours, 0) <> 0
               OR e.payment_arrangement_set_at IS NOT NULL
             )
         ) AS non_empty_enrollment,
         EXISTS (SELECT 1 FROM lessons l JOIN enrollments e ON e.id = l.enrollment_id
                 WHERE e.student_id = $1 AND e.tenant_id = $2) AS lessons,
         EXISTS (SELECT 1 FROM payments p JOIN enrollments e ON e.id = p.enrollment_id
                 WHERE e.student_id = $1 AND e.tenant_id = $2) AS payments,
         EXISTS (SELECT 1 FROM certificates c JOIN enrollments e ON e.id = c.enrollment_id
                 WHERE e.student_id = $1 AND e.tenant_id = $2) AS certificates,
         EXISTS (SELECT 1 FROM de_attendance a JOIN enrollments e ON e.id = a.enrollment_id
                 WHERE e.student_id = $1 AND e.tenant_id = $2) AS attendance,
         EXISTS (SELECT 1 FROM de_cohort_enrollments ce JOIN enrollments e ON e.id = ce.enrollment_id
                 WHERE e.student_id = $1 AND e.tenant_id = $2) AS cohort,
         EXISTS (SELECT 1 FROM fee_flags f
                 WHERE f.tenant_id = $2
                   AND (f.student_id = $1
                        OR f.enrollment_id IN (SELECT e.id FROM enrollments e
                                               WHERE e.student_id = $1 AND e.tenant_id = $2))) AS fee_flags,
         EXISTS (SELECT 1 FROM invoices i WHERE i.student_id = $1 AND i.tenant_id = $2) AS invoices,
         EXISTS (SELECT 1 FROM payment_plans pp WHERE pp.student_id = $1 AND pp.tenant_id = $2) AS payment_plans,
         EXISTS (SELECT 1 FROM lesson_invites li WHERE li.student_id = $1 AND li.tenant_id = $2) AS lesson_invites,
         EXISTS (SELECT 1 FROM follow_ups fu WHERE fu.student_id = $1 AND fu.tenant_id = $2) AS follow_ups,
         EXISTS (SELECT 1 FROM recurring_lesson_patterns r WHERE r.student_id = $1 AND r.tenant_id = $2) AS recurring_patterns,
         EXISTS (SELECT 1 FROM leads ld WHERE ld.converted_to_student_id = $1 AND ld.tenant_id = $2) AS converted_lead`,
      [id, tenantId]
    );

    const history = historyResult.rows[0] as Record<string, boolean>;
    const blockers = Object.keys(history).filter((key) => history[key]);
    const hasArchiveHistory =
      student.archived_at !== null ||
      student.archive_hash !== null ||
      student.archive_held === true ||
      student.archive_held_at !== null;
    if (hasArchiveHistory) blockers.push('archive_history');

    if (blockers.length > 0) {
      // Archive accepts a not-yet-archived student with a completed
      // enrollment - the same filter archiveStudent applies.
      const canArchive =
        student.archived_at === null &&
        enrollmentResult.rows.some((e) => e.completed === true);
      logger.info('Student delete blocked: student has records that must be kept', {
        tenantId,
        studentId: id,
        blockers,
        canArchive,
      });
      throw new AppError(
        STUDENT_HAS_RECORDS_MESSAGE,
        409,
        undefined,
        canArchive ? STUDENT_HAS_RECORDS_CAN_ARCHIVE : STUDENT_HAS_RECORDS_CANNOT_ARCHIVE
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
 * Get students whose active driver_training enrollment has this status.
 * `status` used to live on students directly; it's now an enrollment
 * concept (Constraint A/D), so this filters via a join rather than a
 * column read. No frontend caller reaches this endpoint today (verified:
 * frontend/src/api/students.ts defines getByStatus but no component calls
 * it - same dead-but-present precedent as the old reopen endpoint).
 */
export const getStudentsByStatus = async (
  tenantId: string,
  status: 'active' | 'completed' | 'inactive' | 'suspended'
): Promise<Student[]> => {
  const result = await query(
    `SELECT s.*
     FROM students s
     JOIN enrollments e ON e.student_id = s.id AND e.program_type = 'driver_training'
     WHERE s.tenant_id = $1 AND e.tenant_id = $1 AND e.status = $2
     ORDER BY s.created_at DESC`,
    [tenantId, status]
  );

  return attachProgress(result.rows.map(keysToCamel) as Student[], tenantId);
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
    `SELECT DISTINCT s.*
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
  reason: 'permit_expired' | 'inactivity' | 'de_year_end';
  // The date the reason is anchored to - permit expiration date,
  // last-activity date, or DE completedAt - so the worklist can show
  // "why" concretely instead of just a label.
  reasonDate: string;
  programTypes: Array<'driver_training' | 'driver_education'>;
}

/**
 * Archive-eligibility worklist - live-computed on every call, the same
 * pattern dashboardService.getInstructorsWithExpiringLicenses uses (fetch
 * tenant settings/timezone, compute todayStr, compare fresh - zero
 * persisted "pending" state). Never writes anything; archiving itself is
 * always a separate, explicit admin action (archiveStudent below) - this
 * function only ever answers "who is eligible right now and why."
 *
 * A student is eligible when EVERY enrollment they have is either
 * completed-and-at-rest by its own program's rule, or doesn't exist - a
 * student with even one active/incomplete-but-not-stalled enrollment is
 * never eligible. Held students (archive_held) are excluded entirely; see
 * getHeldStudents for the review list that keeps holds from disappearing
 * unaccounted-for.
 */
export const getArchiveReadyWorklist = async (tenantId: string): Promise<ArchiveReadyEntry[]> => {
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);
  const todayStr = tenantToday(timezone);
  const graceDays = tenantSettings?.archiveInactivityGraceDays ?? 90;

  const candidatesResult = await query(
    `SELECT s.id AS student_id, s.full_name AS student_name,
       s.learner_permit_expiration,
       e.id AS enrollment_id, e.program_type, e.completed, e.completed_at
     FROM students s
     JOIN enrollments e ON e.student_id = s.id
     WHERE s.tenant_id = $1 AND s.archived_at IS NULL AND s.archive_held = false`,
    [tenantId]
  );

  type CandidateRow = {
    student_id: string;
    student_name: string;
    learner_permit_expiration: Date | null;
    enrollment_id: string;
    program_type: 'driver_training' | 'driver_education';
    completed: boolean;
    completed_at: Date | null;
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
  // one query for every candidate BTW enrollment, not N+1
  // (getMostRecentLessonForStudent is per-student; this scans the whole
  // candidate set at once, matching this codebase's established batched-
  // query convention over per-item stitching).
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

  const entries: ArchiveReadyEntry[] = [];

  for (const [studentId, student] of byStudent.entries()) {
    // Every enrollment must independently clear its own program's
    // at-rest rule for the student to be eligible - one active or
    // "incomplete, not stalled" enrollment blocks the whole student.
    let eligible = true;
    let reason: ArchiveReadyEntry['reason'] | null = null;
    let reasonDate: string | null = null;
    const programTypes = new Set<'driver_training' | 'driver_education'>();

    for (const enrollment of student.enrollments) {
      programTypes.add(enrollment.program_type);

      if (!enrollment.completed) {
        // An incomplete enrollment of either program blocks archiving
        // outright - "stalled, may renew and return" stays active,
        // never surfaced here regardless of permit/inactivity.
        eligible = false;
        break;
      }

      if (enrollment.program_type === 'driver_training') {
        const permitExpiration = student.permitExpiration
          ? student.permitExpiration.toISOString().split('T')[0]
          : null;

        if (permitExpiration && daysBetweenTenantDates(permitExpiration, todayStr) > 0) {
          reason = 'permit_expired';
          reasonDate = permitExpiration;
          continue;
        }

        if (!permitExpiration) {
          const lastActivity =
            lastLessonByEnrollment.get(enrollment.enrollment_id) ??
            (enrollment.completed_at ? enrollment.completed_at.toISOString().split('T')[0] : null);

          if (lastActivity && daysBetweenTenantDates(lastActivity, todayStr) >= graceDays) {
            reason = reason ?? 'inactivity';
            reasonDate = reasonDate ?? lastActivity;
            continue;
          }
        }

        eligible = false;
        break;
      }

      // driver_education: pure calendar-year rollover - eligible once
      // tenantToday's year is later than completed_at's year, not a
      // rolling 365-day clock (matches the archive browse view's own
      // year -> month grouping - a whole year's completions seal together).
      const completedYear = enrollment.completed_at ? enrollment.completed_at.getUTCFullYear() : null;
      const todayYear = parseInt(todayStr.slice(0, 4), 10);
      if (completedYear !== null && todayYear > completedYear) {
        reason = reason ?? 'de_year_end';
        reasonDate = reasonDate ?? (enrollment.completed_at as Date).toISOString().split('T')[0];
        continue;
      }

      eligible = false;
      break;
    }

    if (eligible && reason && reasonDate) {
      entries.push({
        studentId,
        studentName: student.studentName,
        reason,
        reasonDate,
        programTypes: Array.from(programTypes),
      });
    }
  }

  return entries.sort((a, b) => a.reasonDate.localeCompare(b.reasonDate));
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
  const studentResult = await query(
    `SELECT * FROM students WHERE id = $1 AND tenant_id = $2`,
    [studentId, tenantId]
  );
  if (studentResult.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }
  const studentRow = keysToCamel(studentResult.rows[0]) as Student;

  const enrollments = await getEnrollmentsForStudent(studentId, tenantId, { dateOfBirth: studentRow.dateOfBirth });
  const completedEnrollments = enrollments.filter((e) => e.completed);
  if (completedEnrollments.length === 0) {
    throw new AppError('Student has no completed enrollment to archive', 400);
  }

  const tenantSettings = await getTenantSettings(tenantId);

  const enrollmentPayloads = [];
  for (const enrollment of completedEnrollments) {
    const certificatesResult = await query(
      `SELECT serial_number FROM certificates WHERE enrollment_id = $1 AND tenant_id = $2 ORDER BY serial_number`,
      [enrollment.id, tenantId]
    );
    const certificateSerials = certificatesResult.rows.map((r) => r.serial_number);

    if (enrollment.programType === 'driver_training') {
      const lessonsResult = await query(
        `SELECT date, duration, instructor_id FROM lessons
         WHERE enrollment_id = $1 AND tenant_id = $2 AND status = 'completed'
         ORDER BY date, start_time`,
        [enrollment.id, tenantId]
      );
      enrollmentPayloads.push({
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
      });
    } else {
      const cohortResult = await query(
        `SELECT dc.id AS cohort_id, dc.teacher_instructor_id
         FROM de_cohort_enrollments dce
         JOIN de_cohorts dc ON dc.id = dce.cohort_id
         WHERE dce.enrollment_id = $1 AND dce.tenant_id = $2`,
        [enrollment.id, tenantId]
      );
      const attendanceResult = await query(
        `SELECT DISTINCT s.curriculum_day
         FROM de_attendance a
         JOIN de_cohort_sessions s ON s.id = a.session_id
         WHERE a.enrollment_id = $1 AND a.tenant_id = $2 AND a.present = true
         ORDER BY s.curriculum_day`,
        [enrollment.id, tenantId]
      );

      enrollmentPayloads.push({
        enrollmentId: enrollment.id,
        programType: enrollment.programType,
        totalHours: enrollment.manualCompletedHours ?? enrollment.hoursRequired,
        completedAt: enrollment.completedAt,
        cohort: cohortResult.rows[0]
          ? {
              cohortId: cohortResult.rows[0].cohort_id,
              teacherInstructorId: cohortResult.rows[0].teacher_instructor_id,
              attendedCurriculumDays: attendanceResult.rows.map((r) => r.curriculum_day),
            }
          : null,
        certificateSerials,
      });
    }
  }

  const hashPayload = {
    studentId,
    enrollments: enrollmentPayloads,
    schoolLicenseNumber: tenantSettings?.licenseNumber ?? null,
    archiveDate: tenantToday(resolveTenantTimezone(tenantSettings?.timezone)),
  };

  const archiveHash = crypto.createHash('sha256').update(JSON.stringify(hashPayload)).digest('hex');

  const result = await query(
    `UPDATE students
     SET archived_at = now(), archived_by = $1, archive_hash = $2, archive_ledger_txid = NULL
     WHERE id = $3 AND tenant_id = $4
     RETURNING *`,
    [userId, archiveHash, studentId, tenantId]
  );

  logger.info('Archived student', { tenantId, studentId, enrollmentCount: completedEnrollments.length });

  return keysToCamel(result.rows[0]) as Student;
};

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
