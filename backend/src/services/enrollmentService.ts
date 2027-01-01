/**
 * Enrollment Service
 *
 * A student (person) has one or more program enrollments. This service owns
 * everything program-specific: progress, completion, required hours, the
 * external driver_education prerequisite, and derived payment totals.
 * Guardians, identity, and DOB stay on the student (studentService) -
 * Constraint C is not renegotiable here.
 *
 * "The student's active driver_training enrollment" is resolved by every
 * lesson/payment/fee-flag creation path via getActiveDriverTrainingEnrollment
 * below - there is at most one per student (partial unique index on
 * (student_id) WHERE program_type = 'driver_training' AND status = 'active'),
 * enabling a returning student to complete one driver_training enrollment
 * and later start a second (e.g. car training, then motorcycle training
 * years later).
 */

import { query, getClient } from '../config/database';
import { Enrollment, Student, Lesson, ProgramType } from '../types';
import { AppError } from '../middleware/errorHandler';
import { keysToCamel } from '../utils/caseConversion';
import { createLogger } from '../utils/logger';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone, tenantLocalDateSql, tenantToday } from '../utils/tenantTime';
import { computePaymentSummary, loadEnrollmentBalances, Queryable, poolQueryable } from './balanceService';
import { requireDateOfBirth } from '../utils/dobRequired';
import { computeStudentProgress, calculateAge } from './studentProgressService';
import { loadOtherSchoolHours, minutesThatCount } from './otherSchoolHoursReads';
import { getClassroomAttendanceSummaries, getClassroomAttendanceSummary } from './classroomAttendanceService';
import { insertIssuedCertificateRow, refuseUnlessActiveForCertificate, CertificateProvenance } from './certificateService';
import { Certificate } from '../types';
import { recordAudit } from './auditService';
import { withTransaction } from './bookingLocks';
import { EXTRA_ENDS_ITSELF, EXTRA_HAS_NO_HOURS, EXTRA_IS_OVER, EXTRA_IS_RUNNING_ADD, EXTRA_IS_RUNNING_REOPEN, refuseExtra } from './extraLessons';
import { loadProgramHours, lockProgram } from './programRecords';
import { snapshotHash } from '../utils/canonicalJson';

const logger = createLogger('EnrollmentService');

/**
 * Batch-attach progress (from computeStudentProgress) and derived payment
 * summary to a set of enrollments already belonging to one student. Mirrors
 * studentService's attachProgress - one extra query per data source, not
 * N+1. dateOfBirth/timezone are the student's, not the enrollment's -
 * Constraint B/C: DOB is person-level, progress math is unchanged.
 */
async function attachProgressAndPayments(
  enrollments: Enrollment[],
  student: Pick<Student, 'dateOfBirth'>,
  tenantId: string,
  // Already-read tenant settings, when the caller has them - saves a
  // second read of the same row. Undefined means "read them here".
  preloadedSettings?: Awaited<ReturnType<typeof getTenantSettings>>
): Promise<Enrollment[]> {
  if (enrollments.length === 0) return enrollments;

  const tenantSettings = preloadedSettings !== undefined ? preloadedSettings : await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);
  const standardLessonLengthMinutes = tenantSettings?.standardLessonLengthMinutes ?? 120;

  const enrollmentIds = enrollments.map(e => e.id);

  const lessonsResult = await query(
    `SELECT enrollment_id, status, duration, cost, lesson_type FROM lessons WHERE tenant_id = $1 AND enrollment_id = ANY($2::uuid[])`,
    [tenantId, enrollmentIds]
  );
  const lessonsByEnrollment = new Map<string, (Pick<Lesson, 'status' | 'duration' | 'lessonType'> & { cost: number })[]>();
  for (const row of lessonsResult.rows) {
    const list = lessonsByEnrollment.get(row.enrollment_id) ?? [];
    list.push({ status: row.status, duration: parseFloat(row.duration), cost: parseFloat(row.cost), lessonType: row.lesson_type });
    lessonsByEnrollment.set(row.enrollment_id, list);
  }

  // Balances come from the ONE shared calculation (balanceService.ts):
  // net paid after refunds/voids, minus net write-offs. Never a second copy
  // of that SQL or arithmetic here (docs/ARCHITECTURE.md §67).
  const balancesByEnrollment = await loadEnrollmentBalances(tenantId, { enrollmentIds });

  // classroom driver_education has no lesson-derived progress at all - its
  // completion signal is per-curriculum-day attendance instead. Batched
  // (one query for every classroom-DE enrollment in this set), not N+1.
  const classroomEnrollmentIds = enrollments
    .filter(e => e.programType === 'driver_education' && e.deDeliveryMode === 'classroom')
    .map(e => e.id);
  const attendanceByEnrollment = await getClassroomAttendanceSummaries(classroomEnrollmentIds, tenantId);
  const otherSchoolHoursByEnrollment = await loadOtherSchoolHours(tenantId, enrollmentIds);

  return enrollments.map(enrollment => {
    const lessons = lessonsByEnrollment.get(enrollment.id) ?? [];
    const otherSchoolHours = otherSchoolHoursByEnrollment.get(enrollment.id) ?? [];

    const progress = computeStudentProgress(
      {
        dateOfBirth: student.dateOfBirth,
        hoursRequired: enrollment.hoursRequired,
        completed: enrollment.completed,
        completedAt: enrollment.completedAt,
        completionReason: enrollment.completionReason,
        trackOverride: enrollment.trackOverride,
        minutesElsewhere: minutesThatCount(otherSchoolHours),
      },
      lessons,
      standardLessonLengthMinutes,
      timezone
    );

    const paymentSummary = balancesByEnrollment.get(enrollment.id)?.summary
      ?? computePaymentSummary(enrollment, lessons, 0, 0);

    // Certificate-worklist eligibility mirror: was this person a minor AS
    // OF this enrollment's completion date, not today's date - computed
    // here (tenant-timezone-aware, server-side) rather than in the
    // frontend, so the enrollment tab's "awaiting certificate" badge can
    // never disagree with what the certificates worklist itself surfaces.
    // Meaningless (false) for a non-completed enrollment.
    const wasMinorAtCompletion = enrollment.completed && enrollment.completedAt
      ? (() => {
          const age = calculateAge(student.dateOfBirth, timezone, new Date(enrollment.completedAt as Date));
          return age === null || age < 18;
        })()
      : false;

    const classroomAttendance = attendanceByEnrollment.get(enrollment.id);

    // Extra lessons (§135) have no hours to reach: no progress at all, never "0 of 0 hours".
    return { ...enrollment, progress: enrollment.isExtra ? undefined : progress, otherSchoolHours, paymentSummary, wasMinorAtCompletion, classroomAttendance };
  });
}

// computePaymentSummary now lives in balanceService.ts (the one shared
// balance calculation) and is re-exported here for existing importers.
export { computePaymentSummary };

/**
 * Get every enrollment for a student, with progress + payment summary
 * attached. Used by the student detail view (Item 4's Enrollments tab).
 *
 * Each row also carries `completionDate`: the SCHOOL's calendar day of
 * completed_at as YYYY-MM-DD text, resolved in SQL with tenantLocalDateSql
 * (docs/ARCHITECTURE.md §97), or null when there is no completed_at. The
 * student record's "Record certificate" form pre-fills its issue date from
 * it as sent. completedAt itself is unchanged.
 */
export const getEnrollmentsForStudent = async (
  studentId: string,
  tenantId: string,
  student: Pick<Student, 'dateOfBirth'>
): Promise<Enrollment[]> => {
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);
  const result = await query(
    `SELECT *,
            CASE WHEN completed_at IS NULL THEN NULL ELSE ${tenantLocalDateSql('completed_at', 3)} END AS completion_date
       FROM enrollments WHERE student_id = $1 AND tenant_id = $2 ORDER BY created_at ASC`,
    [studentId, tenantId, timezone]
  );
  const enrollments = result.rows.map(keysToCamel) as Enrollment[];
  return attachProgressAndPayments(enrollments, student, tenantId, tenantSettings);
};

export const getEnrollmentById = async (
  id: string,
  tenantId: string
): Promise<Enrollment | null> => {
  const result = await query(`SELECT * FROM enrollments WHERE id = $1 AND tenant_id = $2`, [id, tenantId]);
  if (result.rows.length === 0) return null;
  return keysToCamel(result.rows[0]) as Enrollment;
};

/**
 * getEnrollmentById plus progress/payment summary attached - for single-
 * enrollment detail views. Takes the student separately (caller already has
 * it in most cases) rather than re-fetching it here.
 */
export const getEnrollmentByIdWithProgress = async (
  id: string,
  tenantId: string,
  student: Pick<Student, 'dateOfBirth'>
): Promise<Enrollment | null> => {
  const enrollment = await getEnrollmentById(id, tenantId);
  if (!enrollment) return null;
  const [withProgress] = await attachProgressAndPayments([enrollment], student, tenantId);
  return withProgress;
};

/**
 * Resolve "the student's active driver_training enrollment" - at most one
 * exists per the partial unique index. Returns null (not a throw) so
 * callers can produce their own contextual AppError message.
 */
export const getActiveDriverTrainingEnrollment = async (
  studentId: string,
  tenantId: string,
  db: Queryable = poolQueryable
): Promise<Enrollment | null> => {
  const result = await db.query(
    `SELECT * FROM enrollments
     WHERE student_id = $1 AND tenant_id = $2 AND program_type = 'driver_training' AND status = 'active'`,
    [studentId, tenantId]
  );
  if (result.rows.length === 0) return null;
  return keysToCamel(result.rows[0]) as Enrollment;
};

/**
 * Batch form of getActiveDriverTrainingEnrollment, for attachProgress-style
 * list endpoints - one query for the whole page, not N+1.
 */
export const getActiveDriverTrainingEnrollmentsBatch = async (
  studentIds: string[],
  tenantId: string
): Promise<Map<string, Enrollment>> => {
  const map = new Map<string, Enrollment>();
  if (studentIds.length === 0) return map;

  const result = await query(
    `SELECT * FROM enrollments
     WHERE student_id = ANY($1::uuid[]) AND tenant_id = $2 AND program_type = 'driver_training' AND status = 'active'`,
    [studentIds, tenantId]
  );
  for (const row of result.rows) {
    const enrollment = keysToCamel(row) as Enrollment;
    map.set(enrollment.studentId, enrollment);
  }
  return map;
};

/**
 * Whether this student has a COMPLETED driver_education enrollment
 * recorded in THIS system - the BTW-lesson discount eligibility check
 * (Phase 3). "Internal" is automatic here, not a separate flag to check:
 * an externally-completed DE (driver_training's own external_de_completed
 * column) never creates a driver_education enrollment row at all, so it's
 * structurally excluded from this query - there is nothing to check.
 * Delivery mode (classroom vs online) doesn't matter for eligibility,
 * only that it was completed here.
 */
export const hasCompletedInternalDriverEducation = async (
  studentId: string,
  tenantId: string,
  db: Queryable = poolQueryable
): Promise<boolean> => {
  const result = await db.query(
    `SELECT 1 FROM enrollments
     WHERE student_id = $1 AND tenant_id = $2 AND program_type = 'driver_education' AND completed = true
     LIMIT 1`,
    [studentId, tenantId]
  );
  return result.rows.length > 0;
};

/**
 * Batch form of "the driver_training enrollment that should drive this
 * student's DISPLAY status/progress" - deliberately distinct from
 * getActiveDriverTrainingEnrollmentsBatch above, which is write-path only
 * (lesson/payment/fee-flag creation resolve "the enrollment to attach a
 * new record to," and that must stay active-only - you cannot book a
 * lesson against a completed enrollment). This function is read/display
 * only, used by attachProgress (studentService.ts) for the Students list.
 *
 * Resolution order, per student:
 *   1. The ACTIVE driver_training enrollment, if one exists - a returning
 *      student's new enrollment always takes priority over an older
 *      completed/withdrawn/inactive/suspended one, never a stale status
 *      once a new program has started.
 *   2. Otherwise the most recently updated non-active one, whatever its
 *      status (completed, withdrawn, inactive, or suspended) - so EVERY
 *      terminal state drives its own correct display status
 *      (studentStatus.ts maps each), instead of any of them falling
 *      through to "No Active Enrollment". completed_at DESC is used
 *      specifically for a completed row (the moment it finished is more
 *      meaningful than when the row was last touched); updated_at DESC
 *      is the general tiebreaker for the other three, none of which have
 *      an equivalent "when this happened" column of their own besides
 *      withdrawn_at (not selected into this ordering since a student
 *      practically has at most one non-active driver_training row at a
 *      time under today's write paths).
 *   Extra lessons (§135) never are that program: what shows is what they finished.
 *   3. Otherwise nothing at all - the student has no driver_training
 *      enrollment ever, the one case "No Active Enrollment" is reserved
 *      for.
 */
export const getDisplayDriverTrainingEnrollmentsBatch = async (
  studentIds: string[],
  tenantId: string
): Promise<Map<string, Enrollment>> => {
  const map = new Map<string, Enrollment>();
  if (studentIds.length === 0) return map;

  const result = await query(
    `SELECT DISTINCT ON (student_id) *
     FROM enrollments
     WHERE student_id = ANY($1::uuid[]) AND tenant_id = $2 AND program_type = 'driver_training' AND NOT is_extra
     ORDER BY student_id, (status = 'active') DESC, completed_at DESC NULLS LAST, updated_at DESC`,
    [studentIds, tenantId]
  );
  for (const row of result.rows) {
    const enrollment = keysToCamel(row) as Enrollment;
    map.set(enrollment.studentId, enrollment);
  }
  return map;
};

// Program-aware Students list: a student's driver_education enrollment
// summary (at most one ever - EnrollmentSubPanel's canAddDriverEducation
// gate gives DE exactly one enrollment per student, so unlike
// getDisplayDriverTrainingEnrollmentsBatch above there's no sequential-
// reenrollment case to resolve and no DISTINCT ON tie-break needed).
// classroomAttendance is attached via the SAME batched
// getClassroomAttendanceSummaries source the Classroom roster and
// EnrollmentSubPanel already read - never a second completion
// calculation. cohortName comes along for free via a cheap LEFT JOIN
// (null when classroom but not yet assigned to a cohort, or when
// delivery is online). DeEnrollmentSummary itself lives in ../types
// (alongside ActiveEnrollmentSummary) since it's attached to Student.

// Internal-only shape for getDeEnrollmentsBatch's raw batch row - carries
// completedAt/certificateExists so the caller (studentService.attachProgress,
// which already has each student's dateOfBirth/timezone in scope) can
// compute the age-as-of-completion "awaiting certificate" check itself,
// the same wasMinorAtCompletion pattern attachProgressAndPayments already
// uses above. These two raw fields never leave this service as-is - the
// public DeEnrollmentSummary type (../types) exposes only the derived
// `awaitingCertificate: boolean`, never a raw date or certificate id.
interface DeEnrollmentBatchRow {
  id: string;
  status: Enrollment['status'];
  completed: boolean;
  completedAt: Date | null;
  deDeliveryMode: 'classroom' | 'online' | null;
  manualCompletedHours: number | null;
  classroomAttendance?: { attendedCurriculumDays: number[]; isComplete: boolean };
  cohortName: string | null;
  certificateExists: boolean;
  /** Set when a Close out withdrew this enrollment (§67). */
  closeOutId: string | null;
  // One flat course fee (see createEnrollment/createStudent's DE-cost
  // defaulting) - null only for a pre-DE-pricing enrollment that predates
  // this column being populated.
  totalCost: number | null;
}

export const getDeEnrollmentsBatch = async (
  studentIds: string[],
  tenantId: string
): Promise<Map<string, DeEnrollmentBatchRow>> => {
  const map = new Map<string, DeEnrollmentBatchRow>();
  if (studentIds.length === 0) return map;

  // The LEFT JOIN certificates / c.id IS NULL shape mirrors
  // certificateService.getAwaitingCertificateWorklist's own eligibility
  // check exactly - reused here, not reimplemented, so the Students list's
  // DE "Awaiting Cert" card can never disagree with the worklist itself.
  const result = await query(
    `SELECT e.id, e.student_id, e.status, e.completed, e.completed_at, e.de_delivery_mode,
            e.manual_completed_hours, e.total_cost, e.close_out_id,
            c.name AS cohort_name, cert.id AS certificate_id
     FROM enrollments e
     LEFT JOIN de_cohort_enrollments dce ON dce.enrollment_id = e.id AND dce.tenant_id = e.tenant_id
     LEFT JOIN de_cohorts c ON c.id = dce.cohort_id
     LEFT JOIN certificates cert ON cert.enrollment_id = e.id AND cert.status = 'issued'
     WHERE e.student_id = ANY($1::uuid[]) AND e.tenant_id = $2 AND e.program_type = 'driver_education'`,
    [studentIds, tenantId]
  );

  const classroomEnrollmentIds = result.rows
    .filter((row: { de_delivery_mode: string | null }) => row.de_delivery_mode === 'classroom')
    .map((row: { id: string }) => row.id);
  const attendanceByEnrollment = await getClassroomAttendanceSummaries(classroomEnrollmentIds, tenantId);

  for (const row of result.rows as {
    id: string;
    student_id: string;
    status: Enrollment['status'];
    completed: boolean;
    completed_at: Date | null;
    de_delivery_mode: 'classroom' | 'online' | null;
    manual_completed_hours: string | null;
    total_cost: string | null;
    close_out_id?: string | null;
    cohort_name: string | null;
    certificate_id: string | null;
  }[]) {
    map.set(row.student_id, {
      id: row.id,
      status: row.status,
      completed: row.completed,
      completedAt: row.completed_at,
      deDeliveryMode: row.de_delivery_mode,
      manualCompletedHours: row.manual_completed_hours !== null ? parseFloat(row.manual_completed_hours) : null,
      totalCost: row.total_cost !== undefined && row.total_cost !== null ? parseFloat(row.total_cost) : null,
      classroomAttendance: attendanceByEnrollment.get(row.id),
      cohortName: row.cohort_name,
      certificateExists: row.certificate_id !== null,
      closeOutId: row.close_out_id ?? null,
    });
  }
  return map;
};

export interface EnrollInBtwInput {
  hoursRequired?: number;
  licenseType?: 'car' | 'motorcycle' | 'commercial';
  assignedInstructorId?: string;
  permit?: {
    number?: string;
    issueDate?: Date;
    expiration?: Date;
  };
  // Presence = the escape hatch was checked (a DE-elsewhere transfer
  // student). Written onto the NEW driver_training enrollment, since
  // externalDeCompleted only exists on a driver_training row and none
  // exists yet for a DE-only student at the moment this is called.
  externalDeCompleted?: {
    date?: Date;
    provider?: string;
  };
}

/**
 * Directional DE -> BTW enrollment (see docs/ARCHITECTURE.md's Students-page
 * section). Up to three writes - the new driver_training enrollment, an
 * optional permit update on the student record, and an optional
 * external-DE-completion stamp on the new enrollment (the transfer-student
 * escape hatch) - all in ONE transaction, modeled on createStudent's exact
 * BEGIN/COMMIT shape. A failure at any step must never leave an enrollment
 * with no permit recorded, or a permit change with no enrollment.
 *
 * Eligibility (internal OR external DE completion) is soft guidance,
 * enforced only in the UI (EnrollmentSubPanel) - this function does not
 * hard-block an admin who knows better. The only hard pre-check is the
 * existing driver_training uniqueness rule createEnrollment already
 * enforces (at most one ACTIVE driver_training enrollment per student).
 */
export const enrollInBtw = async (
  studentId: string,
  tenantId: string,
  data: EnrollInBtwInput,
  userId?: string
): Promise<{ student: Student; enrollment: Enrollment }> => {
  logger.info('Enrolling student in BTW', { tenantId, studentId });

  const studentCheck = await query('SELECT id FROM students WHERE id = $1 AND tenant_id = $2', [studentId, tenantId]);
  if (studentCheck.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }

  const existingActive = await getActiveDriverTrainingEnrollment(studentId, tenantId);
  if (existingActive) {
    refuseExtra(existingActive, EXTRA_IS_RUNNING_ADD);
    throw new AppError('Student already has an active driver_training enrollment', 400);
  }

  const tenantSettings = await getTenantSettings(tenantId);
  const hoursRequired = data.hoursRequired ?? tenantSettings?.defaultHoursRequired ?? 6;
  const licenseType = data.licenseType ?? 'car';

  const client = await getClient();
  try {
    await client.query('BEGIN');

    if (data.permit && (data.permit.number !== undefined || data.permit.issueDate !== undefined || data.permit.expiration !== undefined)) {
      const fields: string[] = [];
      const values: unknown[] = [];
      let paramCount = 1;
      if (data.permit.number !== undefined) {
        fields.push(`learner_permit_number = $${paramCount++}`);
        values.push(data.permit.number === '' ? null : data.permit.number);
      }
      if (data.permit.issueDate !== undefined) {
        fields.push(`learner_permit_issue_date = $${paramCount++}`);
        values.push(data.permit.issueDate);
      }
      if (data.permit.expiration !== undefined) {
        fields.push(`learner_permit_expiration = $${paramCount++}`);
        values.push(data.permit.expiration);
      }
      fields.push(`updated_by = $${paramCount++}`);
      values.push(userId || null);
      values.push(studentId, tenantId);
      await client.query(
        `UPDATE students SET ${fields.join(', ')} WHERE id = $${paramCount++} AND tenant_id = $${paramCount}`,
        values
      );
    }

    const enrollmentResult = await client.query(
      `INSERT INTO enrollments (
         tenant_id, student_id, program_type, hours_required, license_type,
         assigned_instructor_id, created_by, updated_by, enrollment_date
       ) VALUES ($1, $2, 'driver_training', $3, $4, $5, $6, $6, $7)
       RETURNING *`,
      [tenantId, studentId, hoursRequired, licenseType, data.assignedInstructorId || null, userId || null, tenantToday(resolveTenantTimezone(tenantSettings?.timezone))]
    );
    const newEnrollment = keysToCamel(enrollmentResult.rows[0]) as Enrollment;

    if (data.externalDeCompleted) {
      await client.query(
        `UPDATE enrollments
         SET external_de_completed = true, external_de_completed_date = $1, external_de_provider = $2, updated_by = $3
         WHERE id = $4 AND tenant_id = $5`,
        [
          data.externalDeCompleted.date ?? null,
          data.externalDeCompleted.provider ?? null,
          userId || null,
          newEnrollment.id,
          tenantId,
        ]
      );
    }

    const studentResult = await client.query('SELECT * FROM students WHERE id = $1 AND tenant_id = $2', [studentId, tenantId]);
    const updatedStudent = keysToCamel(studentResult.rows[0]) as Student;

    await client.query('COMMIT');

    logger.info('Successfully enrolled student in BTW', { tenantId, studentId, enrollmentId: newEnrollment.id });

    return { student: updatedStudent, enrollment: newEnrollment };
  } catch (error) {
    await client.query('ROLLBACK');
    logger.error('Failed to enroll student in BTW', error as Error, { tenantId, studentId });
    throw error;
  } finally {
    client.release();
  }
};

export interface CompleteAndIssueDeCertificateInput {
  serialNumber: string;
  issueDate: string;
  issuedByInstructorId?: string | null;
}

/**
 * The classroom-DE "immediate issuance" action (docs/ARCHITECTURE.md's
 * Certificates-page section): reaching 4/4 curriculum-day attendance is a
 * system-detectable event the school can act on the moment it happens, so
 * this bundles the two writes a plain "Mark complete" + "Record
 * certificate" would otherwise take as two separate admin clicks - both in
 * ONE transaction, modeled on enrollInBtw's exact BEGIN/COMMIT shape. A
 * failure at either write must never leave a completed-but-uncertified
 * enrollment, or a certificate recorded against a still-incomplete one.
 *
 * Completion here is a REAL recorded event, not a side effect of entering
 * a serial - it is written by completeLockedProgram, as in
 * markEnrollmentCompleted (same guardian-gate pre-check). The certificate is
 * written by insertIssuedCertificateRow, as in recordCertificate, which
 * stays completion-agnostic; this is a deliberate second write path for the one
 * case (classroom DE, at the moment of completion) that benefits from
 * combining the two steps, not a DE special-case bolted onto
 * recordCertificate.
 *
 * Online DE has no attendance signal to combine against - it still goes
 * through the plain markEnrollmentCompleted (via the widened "Mark
 * complete" gate in EnrollmentSubPanel) followed by the ordinary
 * recordCertificate, exactly like BTW.
 */
export const completeAndIssueDeCertificate = async (
  enrollmentId: string,
  tenantId: string,
  data: CompleteAndIssueDeCertificateInput,
  userId?: string,
  // §73: who prepared/approved it, and the approval's open transaction
  // (then this runs on it and neither begins nor commits).
  provenance: CertificateProvenance = {}
): Promise<{ enrollment: Enrollment; certificate: Certificate }> => {
  logger.info('Completing and issuing DE certificate', { tenantId, enrollmentId, serialNumber: data.serialNumber });

  const enrollment = await getEnrollmentById(enrollmentId, tenantId);
  if (!enrollment) {
    throw new AppError('Enrollment not found', 404);
  }
  if (enrollment.programType !== 'driver_education' || enrollment.deDeliveryMode !== 'classroom') {
    throw new AppError('This action is only for a classroom driver_education enrollment', 400);
  }
  if (enrollment.completed) {
    throw new AppError('This enrollment is already marked complete', 400);
  }
  refuseUnlessActiveForCertificate(enrollment.status);

  const attendance = await getClassroomAttendanceSummary(enrollmentId, tenantId);
  if (!attendance.isComplete) {
    throw new AppError(
      `Cannot complete and issue - only ${attendance.attendedCurriculumDays.length}/4 curriculum days attended`,
      400
    );
  }

  // Same guardian gate markEnrollmentCompleted enforces - Constraint C is
  // person-scoped, not program-specific, so a DE completion needs the
  // identical minor-has-a-guardian check BTW completion already runs.
  const guardianCheck = await query(
    `SELECT
       s.date_of_birth,
       (SELECT COUNT(*) FROM student_guardians sg WHERE sg.student_id = s.id AND sg.tenant_id = $2) AS guardian_count
     FROM students s WHERE s.id = $1 AND s.tenant_id = $2`,
    [enrollment.studentId, tenantId]
  );
  if (guardianCheck.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }
  // student-dob-optional: completion+certificate is blocked without a
  // known DOB - checked before the guardian gate below so the more
  // fundamental problem surfaces first.
  requireDateOfBirth(guardianCheck.rows[0].date_of_birth);
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);
  const age = calculateAge(guardianCheck.rows[0].date_of_birth, timezone);
  const isMinor = age === null || age < 18;
  const guardianCount = parseInt(guardianCheck.rows[0].guardian_count, 10);
  if (isMinor && guardianCount === 0) {
    throw new AppError('Cannot mark program complete: this minor student has no linked guardian', 400);
  }

  const serialInUse = await query(
    `SELECT id FROM certificates WHERE tenant_id = $1 AND serial_number = $2`,
    [tenantId, data.serialNumber]
  );
  if (serialInUse.rows.length > 0) {
    throw new AppError('This serial number has already been recorded', 400);
  }

  let issuedByInstructorId = data.issuedByInstructorId ?? null;
  if (issuedByInstructorId) {
    const instructorCheck = await query(
      `SELECT id FROM instructors WHERE id = $1 AND tenant_id = $2`,
      [issuedByInstructorId, tenantId]
    );
    if (instructorCheck.rows.length === 0) {
      throw new AppError('Instructor not found', 404);
    }
  } else {
    // Classroom DE has no lessons - the cohort's own teacher is the
    // sensible default, same fallback order resolveDefaultIssuingInstructor
    // and the worklist use.
    const cohortResult = await query(
      `SELECT dc.teacher_instructor_id FROM de_cohort_enrollments dce
       JOIN de_cohorts dc ON dc.id = dce.cohort_id
       WHERE dce.enrollment_id = $1 AND dc.tenant_id = $2
       LIMIT 1`,
      [enrollmentId, tenantId]
    );
    issuedByInstructorId = cohortResult.rows[0]?.teacher_instructor_id
      ?? enrollment.assignedInstructorId
      ?? null;
  }

  const work = async (db: Queryable) => {
    // Re-checked under the lock: still not complete, and still active.
    const locked = await lockProgram(db, tenantId, enrollmentId);
    if (!locked) {
      throw new AppError('Enrollment not found', 404);
    }
    if (locked.enrollment.completed) {
      throw new AppError('This enrollment is already marked complete', 400);
    }
    refuseUnlessActiveForCertificate(locked.enrollment.status);
    const completed = await completeLockedProgram(db, tenantId, locked.enrollment, 'All 4 curriculum days attended', userId);

    // The same single certificate write as recordCertificate (salt,
    // fingerprint, who prepared/approved - §73), on this transaction.
    const certificate = await insertIssuedCertificateRow(db, tenantId, {
      enrollment: completed,
      serialNumber: data.serialNumber,
      issueDate: data.issueDate,
      issuedByInstructorId,
      recordedBy: userId || null,
      preparedBy: provenance.preparedBy !== undefined ? provenance.preparedBy : userId || null,
      approvedBy: provenance.approvedBy !== undefined ? provenance.approvedBy : userId || null,
      approvalRequestId: provenance.approvalRequestId ?? null,
      reissueOfCertificateId: provenance.reissueOfCertificateId ?? null,
    });
    return { enrollment: completed, certificate };
  };
  try {
    const result = await (provenance.db ? work(provenance.db) : withTransaction(work));
    logger.info('Successfully completed and issued DE certificate', {
      tenantId,
      enrollmentId,
      certificateId: result.certificate.id,
    });
    return result;
  } catch (error) {
    logger.error('Failed to complete and issue DE certificate', error as Error, { tenantId, enrollmentId });
    throw error;
  }
};

export interface CreateEnrollmentInput {
  programType: ProgramType;
  hoursRequired?: number;
  licenseType?: 'car' | 'motorcycle' | 'commercial';
  assignedInstructorId?: string;
  totalCost?: number;
  // driver_education only, per Constraint D - manually entered, no lesson tracking
  manualCompletedHours?: number;
  // driver_education only, required at creation (Phase 3) - classroom vs
  // online, feeds the certificate form-type mapper (certificateService).
  deDeliveryMode?: 'classroom' | 'online';
}

/**
 * Create a new enrollment for a student. For driver_training, the partial
 * unique index enforces at most one ACTIVE row at a time at the DB level -
 * this function additionally pre-checks so a caller gets a clean 400
 * instead of a raw constraint-violation error.
 */
export const createEnrollment = async (
  studentId: string,
  tenantId: string,
  data: CreateEnrollmentInput,
  userId?: string
): Promise<Enrollment> => {
  logger.info('Creating enrollment', { tenantId, studentId, programType: data.programType });

  const studentCheck = await query('SELECT id FROM students WHERE id = $1 AND tenant_id = $2', [studentId, tenantId]);
  if (studentCheck.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }

  if (data.programType === 'driver_training') {
    const existingActive = await getActiveDriverTrainingEnrollment(studentId, tenantId);
    if (existingActive) {
      refuseExtra(existingActive, EXTRA_IS_RUNNING_ADD);
      throw new AppError('Student already has an active driver_training enrollment', 400);
    }
  }

  if (data.programType === 'driver_education') {
    if (data.deDeliveryMode !== 'classroom' && data.deDeliveryMode !== 'online') {
      throw new AppError('deDeliveryMode ("classroom" or "online") is required for a driver_education enrollment', 400);
    }
  }

  if (data.totalCost !== undefined && data.totalCost !== null && data.totalCost < 0) {
    throw new AppError('totalCost must be a non-negative number', 400);
  }

  const tenantSettings = await getTenantSettings(tenantId);
  // California classroom DE is a 30-hour course, distinct from BTW's
  // 6-hour default - driver_education never falls back to
  // defaultHoursRequired (see tenant_settings.default_de_hours_required).
  // Vestigial for display (DE completion is attendance/manual-hours
  // driven, never gated on this value) but kept honest regardless.
  const hoursRequired = data.hoursRequired ?? (
    data.programType === 'driver_education'
      ? tenantSettings?.defaultDeHoursRequired ?? 30
      : tenantSettings?.defaultHoursRequired ?? 6
  );
  const licenseType = data.licenseType ?? 'car';
  // Driver Education is billed as one flat course fee at enrollment (not
  // per-lesson like BTW) - classroom and online default to their own
  // tenant-configurable price, admin-overridable via data.totalCost, the
  // same "prefill only, never enforced as-is" relationship BTW's
  // defaultLessonCost has to lessons.cost. BTW enrollments are unaffected
  // (totalCost stays null unless explicitly set, exactly as before) -
  // BTW's own cost accumulates from summed lesson.cost instead
  // (computePaymentSummary).
  const totalCost = data.totalCost ?? (
    data.programType === 'driver_education'
      ? data.deDeliveryMode === 'classroom'
        ? tenantSettings?.defaultDeClassroomCost ?? 150
        : tenantSettings?.defaultDeOnlineCost ?? 150
      : null
  );

  const result = await query(
    `INSERT INTO enrollments (
       tenant_id, student_id, program_type, hours_required, license_type,
       assigned_instructor_id, total_cost, manual_completed_hours, de_delivery_mode, created_by, updated_by, enrollment_date
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10, $11)
     RETURNING *`,
    [
      tenantId,
      studentId,
      data.programType,
      hoursRequired,
      licenseType,
      data.assignedInstructorId || null,
      totalCost,
      data.manualCompletedHours ?? null,
      data.deDeliveryMode ?? null,
      userId || null,
      tenantToday(resolveTenantTimezone(tenantSettings?.timezone)),
    ]
  );

  logger.info('Successfully created enrollment', { tenantId, studentId, enrollmentId: result.rows[0].id });
  return keysToCamel(result.rows[0]) as Enrollment;
};

/** Only an active program can be marked complete, as the student's record already shows it. */
function refuseUnlessActive(enrollment: Enrollment): void {
  if (enrollment.status === 'active') return;
  throw new AppError(
    `This program ${enrollment.status === 'withdrawn' ? 'was withdrawn' : 'is not active'}, so it can't be marked complete.`,
    409
  );
}

/** How a completed program's facts are written and hashed (§125). A change to them, or to their form, is a new version. */
const COMPLETION_VERSION = 'bdp.completion.v2';

/**
 * The one write that completes a program. The caller holds the lock
 * (lockProgram), has made every check, and passes the row as locked. The hours,
 * the completion and its audit line are one transaction.
 *
 * completion_hash is the SHA-256 of the facts as canonical JSON: ids, a time
 * and the hours really done, nothing personal. The facts go into the audit log,
 * so the hash can be checked later (docs/ARCHITECTURE.md §125). ledger_txid is
 * never written.
 */
async function completeLockedProgram(
  db: Queryable,
  tenantId: string,
  enrollment: Enrollment,
  completionReason: string | null,
  userId: string | undefined
): Promise<Enrollment> {
  const hours = await loadProgramHours(db, tenantId, enrollment);
  // Postgres's own now(), as text, and written back as that text: a JS Date
  // would be stored in the Node process's zone (timezone-audit).
  const nowResult = await db.query(
    `SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS completed_at_iso`
  );
  const completedAt: string = nowResult.rows[0].completed_at_iso;
  const facts = { v: COMPLETION_VERSION, enrollmentId: enrollment.id, programType: enrollment.programType, completedAt, ...hours };
  const completionHash = snapshotHash(facts);
  const result = await db.query(
    `UPDATE enrollments
     SET completed = true,
         completed_at = $1::timestamp,
         completed_by = $2,
         completion_reason = $3,
         status = 'completed',
         completion_hash = $4
     WHERE id = $5 AND tenant_id = $6
     RETURNING *`,
    [completedAt, userId || null, completionReason, completionHash, enrollment.id, tenantId]
  );
  await recordAudit(
    {
      tenantId,
      actorUserId: userId,
      action: 'enrollment.completed',
      subjectType: 'enrollment',
      subjectId: enrollment.id,
      oldValue: null,
      newValue: { completionHash, version: COMPLETION_VERSION, facts },
    },
    db
  );
  return keysToCamel(result.rows[0]) as Enrollment;
}

/**
 * Mark an enrollment's program complete. Guardian gate resolves the PERSON
 * via this enrollment's student_id FK (Constraint C: guardians stay
 * person-scoped, so completion must check the person, not the enrollment).
 *
 * A completion is written once, because certificates use its date: if the
 * enrollment is already complete, nothing changes and the stored record comes
 * back with alreadyComplete true. Only a reopen makes a new completion possible.
 * Of two requests at once, the second waits for the first one's lock and then
 * finds the program complete.
 */
export const markEnrollmentCompleted = async (
  id: string,
  tenantId: string,
  data: { completionReason?: string },
  userId?: string
): Promise<{ enrollment: Enrollment; alreadyComplete: boolean }> => {
  logger.info('Marking enrollment complete', { tenantId, enrollmentId: id });

  // Before the transaction: it must not ask the pool for a second connection.
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);

  const result = await withTransaction(async (db) => {
    const locked = await lockProgram(db, tenantId, id);
    if (!locked) {
      throw new AppError('Enrollment not found', 404);
    }
    const { student, enrollment } = locked;
    refuseExtra(enrollment, EXTRA_ENDS_ITSELF);
    if (enrollment.completed) {
      return { enrollment, alreadyComplete: true };
    }
    refuseUnlessActive(enrollment);

    // student-dob-optional: completion is blocked without a known DOB -
    // checked before the guardian gate below so the more fundamental
    // problem surfaces first.
    requireDateOfBirth(student.dateOfBirth);
    const age = calculateAge(student.dateOfBirth, timezone);
    if (age === null || age < 18) {
      const guardians = await db.query(`SELECT 1 FROM student_guardians WHERE student_id = $1 AND tenant_id = $2 LIMIT 1`, [student.id, tenantId]);
      if (guardians.rows.length === 0) {
        throw new AppError('Cannot mark program complete: this minor student has no linked guardian', 400);
      }
    }
    return { enrollment: await completeLockedProgram(db, tenantId, enrollment, data.completionReason || null, userId), alreadyComplete: false };
  });

  if (!result.alreadyComplete) logger.info('Successfully marked enrollment complete', { tenantId, enrollmentId: id });
  return result;
};

const ACTIVE_OF_THIS_KIND = 'This student already has an active program of this kind.';

/** The one unique index on active programs (driver training) refused a second one. */
const isSecondActiveProgram = (error: unknown): boolean => {
  const { code, constraint } = (error ?? {}) as { code?: unknown; constraint?: unknown };
  return code === '23505' && constraint === 'idx_enrollments_one_active_driver_training';
};

/**
 * Makes a completed or a withdrawn program active again (docs/ARCHITECTURE.md
 * §11). A guarded write: owner/admin and a reason (route layer), decided under
 * the lock, with who/when/why in reopened_at/reopened_by/reopened_reason and a
 * line in the audit log, in one transaction.
 *
 * Reopening is a new event, not an erasure: completion_hash, and of a withdrawn
 * program withdrawn_at/_by/_reason and close_out_id, stay as they were. So
 * whether a program is withdrawn is read from its status, never from those.
 * Lessons, payments, write-offs and certificates are not touched.
 *
 * certificateExists is scoped to THIS enrollment (certificates.enrollment_id).
 */
export const reopenEnrollment = async (
  id: string,
  tenantId: string,
  data: { reason: string },
  userId?: string
): Promise<Enrollment & { certificateExists: boolean }> => {
  logger.info('Reopening enrollment', { tenantId, enrollmentId: id });

  const reopened = await withTransaction(async (db) => {
    const locked = await lockProgram(db, tenantId, id, 'FOR NO KEY UPDATE');
    if (!locked) {
      throw new AppError('Enrollment not found', 404);
    }
    const { student, enrollment } = locked;
    refuseExtra(enrollment, enrollment.status === 'completed' ? EXTRA_IS_OVER : EXTRA_ENDS_ITSELF);
    if (enrollment.status !== 'completed' && enrollment.status !== 'withdrawn') {
      throw new AppError(enrollment.status === 'active' ? 'This program is already active.' : "This program can't be reopened.", 409);
    }
    if (enrollment.status === 'withdrawn' && student.archivedAt) {
      throw new AppError('This student is archived. Restore them first.', 409);
    }
    const sameKind = await db.query(
      `SELECT is_extra FROM enrollments WHERE student_id = $1 AND tenant_id = $2 AND program_type = $3 AND status = 'active' LIMIT 1`,
      [student.id, tenantId, enrollment.programType]
    );
    if (sameKind.rows.length > 0) {
      refuseExtra({ isExtra: sameKind.rows[0].is_extra }, EXTRA_IS_RUNNING_REOPEN);
      throw new AppError(ACTIVE_OF_THIS_KIND, 409);
    }

    const certificates = await db.query(
      `SELECT COUNT(*) AS count FROM certificates WHERE enrollment_id = $1 AND tenant_id = $2 AND status = 'issued'`,
      [id, tenantId]
    );
    // As text, in the form 'enrollment.completed' has it.
    const before = await db.query(
      `SELECT to_char(completed_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS completed_at_iso FROM enrollments WHERE id = $1 AND tenant_id = $2`,
      [id, tenantId]
    );
    const completedAt: string | null = before.rows[0].completed_at_iso;

    const result = await db.query(
      `UPDATE enrollments
       SET completed = false,
           completed_at = NULL,
           completed_by = NULL,
           status = 'active',
           reopened_at = NOW(),
           reopened_by = $1,
           reopened_reason = $2
       WHERE id = $3 AND tenant_id = $4
       RETURNING *`,
      [userId || null, data.reason, id, tenantId]
    );
    await recordAudit(
      {
        tenantId,
        actorUserId: userId,
        action: 'enrollment.reopened',
        subjectType: 'enrollment',
        subjectId: id,
        oldValue: { status: enrollment.status, ...((enrollment.status === 'completed' || completedAt) && { completedAt }) },
        newValue: { status: 'active' },
      },
      db
    );
    return { ...(keysToCamel(result.rows[0]) as Enrollment), certificateExists: parseInt(certificates.rows[0].count, 10) > 0 };
  }).catch((error: unknown) => {
    // A new driver training program was being saved at the same moment.
    throw isSecondActiveProgram(error) ? new AppError(ACTIVE_OF_THIS_KIND, 409) : error;
  });

  logger.info('Successfully reopened enrollment', { tenantId, enrollmentId: id, certificateExists: reopened.certificateExists });
  return reopened;
};

/**
 * A minor who leaves before completing their program is entitled under
 * 13 CCR §340.27 to a transcript of training received - see
 * transcriptService.generateWithdrawalTranscript. Withdrawal is a guarded
 * write: requires a reason (enforced at the route layer via
 * validateRequired), for the office (§135), records who/when/why via
 * withdrawn_at/withdrawn_by/withdrawn_reason. Only callable
 * on an active enrollment - completed and withdrawn are mutually
 * exclusive outcomes for a program, matching the existing terminal-
 * status-transition-guard pattern lessons use for their own status
 * transitions.
 */
export const withdrawEnrollment = async (
  id: string,
  tenantId: string,
  data: { reason: string },
  userId?: string
): Promise<Enrollment> => {
  logger.info('Withdrawing enrollment', { tenantId, enrollmentId: id });

  const enrollment = await getEnrollmentById(id, tenantId);
  if (!enrollment) {
    throw new AppError('Enrollment not found', 404);
  }
  refuseExtra(enrollment, EXTRA_ENDS_ITSELF);
  if (enrollment.status !== 'active') {
    throw new AppError(`Cannot withdraw an enrollment with status '${enrollment.status}' - only an active enrollment can be withdrawn`, 409);
  }

  const [withdrawn] = await withTransaction((db) =>
    markEnrollmentsWithdrawn(db, tenantId, [id], { userId: userId || null, reason: data.reason, closeOutId: null })
  );
  // Completed, dropped or withdrawn since the look above: nothing was written.
  if (!withdrawn) {
    throw new AppError('This program changed in the meantime. Look at it again.', 409);
  }

  logger.info('Successfully withdrew enrollment', { tenantId, enrollmentId: id });
  return withdrawn;
};

/**
 * The one withdraw write, shared by the plain Withdraw button above and by
 * Close out (closeOutService, inside its transaction). Records who, when
 * and why (withdrawn_by/withdrawn_at/withdrawn_reason); a close-out also
 * links each enrollment to its close-out record. Only 'active' rows change
 * - the status guard is in the WHERE clause, so an enrollment completed or
 * withdrawn meanwhile is never overwritten. Each one that changed writes its
 * line in audit_log, so the caller must be in a transaction.
 */
export async function markEnrollmentsWithdrawn(
  db: Queryable,
  tenantId: string,
  enrollmentIds: string[],
  audit: { userId: string | null; reason: string; closeOutId: string | null }
): Promise<Enrollment[]> {
  if (enrollmentIds.length === 0) return [];
  const result = await db.query(
    `UPDATE enrollments
     SET status = 'withdrawn',
         withdrawn_at = NOW(),
         withdrawn_by = $1,
         withdrawn_reason = $2,
         close_out_id = $3
     WHERE id = ANY($4::uuid[]) AND tenant_id = $5 AND status = 'active' AND NOT is_extra
     RETURNING *`,
    [audit.userId, audit.reason, audit.closeOutId, enrollmentIds, tenantId]
  );
  for (const row of result.rows) {
    await recordAudit(
      {
        tenantId,
        actorUserId: audit.userId,
        action: 'enrollment.withdrawn',
        subjectType: 'enrollment',
        subjectId: row.id,
        oldValue: { status: 'active' },
        newValue: { status: 'withdrawn', closeOutId: audit.closeOutId },
      },
      db
    );
  }
  return result.rows.map(keysToCamel) as Enrollment[];
}

export interface UpdateEnrollmentInput {
  hoursRequired?: number;
  licenseType?: 'car' | 'motorcycle' | 'commercial';
  assignedInstructorId?: string | null;
  totalCost?: number | null;
  trackOverride?: 'hours' | 'lessons' | null;
  externalDeCompleted?: boolean;
  externalDeCompletedDate?: Date | null;
  externalDeProvider?: string | null;
  manualCompletedHours?: number | null;
}

export const updateEnrollment = async (
  id: string,
  tenantId: string,
  data: UpdateEnrollmentInput,
  userId?: string
): Promise<Enrollment> => {
  const fields: string[] = [];
  const values: any[] = [];
  let paramCount = 1;

  if (data.hoursRequired !== undefined) {
    fields.push(`hours_required = $${paramCount++}`);
    values.push(data.hoursRequired);
  }
  if (data.licenseType !== undefined) {
    fields.push(`license_type = $${paramCount++}`);
    values.push(data.licenseType);
  }
  if (data.assignedInstructorId !== undefined) {
    fields.push(`assigned_instructor_id = $${paramCount++}`);
    values.push(data.assignedInstructorId);
  }
  if (data.totalCost !== undefined) {
    if (data.totalCost !== null && data.totalCost < 0) {
      throw new AppError('totalCost must be a non-negative number', 400);
    }
    fields.push(`total_cost = $${paramCount++}`);
    values.push(data.totalCost);
  }
  if (data.trackOverride !== undefined) {
    fields.push(`track_override = $${paramCount++}`);
    values.push(data.trackOverride);
  }
  if (data.externalDeCompleted !== undefined) {
    fields.push(`external_de_completed = $${paramCount++}`);
    values.push(data.externalDeCompleted);
  }
  if (data.externalDeCompletedDate !== undefined) {
    fields.push(`external_de_completed_date = $${paramCount++}`);
    values.push(data.externalDeCompletedDate);
  }
  if (data.externalDeProvider !== undefined) {
    fields.push(`external_de_provider = $${paramCount++}`);
    values.push(data.externalDeProvider);
  }
  if (data.manualCompletedHours !== undefined) {
    fields.push(`manual_completed_hours = $${paramCount++}`);
    values.push(data.manualCompletedHours);
  }
  if (userId) {
    fields.push(`updated_by = $${paramCount++}`);
    values.push(userId);
  }

  if (fields.length === 0) {
    throw new AppError('No fields to update', 400);
  }

  values.push(id, tenantId);

  const result = await query(
    `UPDATE enrollments SET ${fields.join(', ')} WHERE id = $${paramCount} AND tenant_id = $${paramCount + 1} AND NOT is_extra RETURNING *`,
    values
  );

  if (result.rows.length === 0) {
    if ((await getEnrollmentById(id, tenantId))?.isExtra) throw new AppError(EXTRA_HAS_NO_HOURS, 409);
    throw new AppError('Enrollment not found', 404);
  }

  return keysToCamel(result.rows[0]) as Enrollment;
};
