/**
 * Certificate Service
 *
 * Certificate issuance tracking (13 CCR §340.27). Certificates attach to an
 * ENROLLMENT, not a person - a student can hold a driver_education and a
 * driver_training certificate on two different DMV form types.
 *
 * Real workflow, not an idealized one: instructors hold physical
 * certificates and hand one to a student at their final lesson, writing
 * the serial on the student's paper record sheet. Sheets come back to the
 * admin, who enters the serial against the student afterward - this
 * service is a reconciliation system of record, not a live-issuance
 * system. Recording is gated by whether a certificate was ISSUED, never by
 * age; age only decides what surfaces on the awaiting-certificate worklist.
 */

import { query, getClient } from '../config/database';
import { recordAudit } from './auditService';
import { Certificate, Enrollment, OtherSchoolHours } from '../types';
import { AppError } from '../middleware/errorHandler';
import { keysToCamel } from '../utils/caseConversion';
import { createLogger } from '../utils/logger';
import { EXTRA_HAS_NO_CERTIFICATE, refuseExtra } from './extraLessons';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone, tenantLocalDateSql, tenantToday, zonedWallClockToUtc } from '../utils/tenantTime';
import { countsAsDrivingSql } from '../utils/drivingLessons';
import { getClassroomAttendanceSummaries } from './classroomAttendanceService';
import { loadOtherSchoolHours, minutesThatCount } from './otherSchoolHoursReads';
import { requireDateOfBirth } from '../utils/dobRequired';
import { Queryable } from './balanceService';
import { withTransaction } from './bookingLocks';
import { loadProgramHours } from './programRecords';
import { CERTIFICATE_VERSION, certificateFacts, factsFingerprint } from '../utils/canonicalCertificate';
import {
  BlankVoidStockDetails,
  checkStockBeforeBlankVoid,
  checkStockBeforeIssue,
  markStockBlankVoided,
  markStockIssued,
  markStockIssuedCertificateVoided,
} from './certificateStockHooks';
import crypto from 'crypto';

const logger = createLogger('CertificateService');

/**
 * A certificate row as the API returns it: certificates.salt is NEVER sent
 * to any client (§73 - the salt is what keeps a fingerprint from being
 * guessed back from public facts). Every certificate read or write in this
 * service goes through here.
 */
export function publicCertificate(row: Record<string, unknown>): Certificate {
  const { salt: _salt, ...rest } = row;
  return keysToCamel(rest) as Certificate;
}

/** A fresh 32-byte random salt, hex (the column default uses the same size). */
export function newCertificateSalt(): string {
  return crypto.randomBytes(32).toString('hex');
}

/**
 * A withdrawn program never gets a certificate (docs/ARCHITECTURE.md §13):
 * whoever wants one reopens the program first. The same words everywhere.
 */
export function refuseIfWithdrawn(status: string | null | undefined): void {
  if (status !== 'withdrawn') return;
  throw new AppError('This program was withdrawn, so no certificate can be issued. Reopen the program first.', 409);
}

/** "Complete and issue" also completes the program, and only an active one can be completed. */
export function refuseUnlessActiveForCertificate(status: string | null | undefined): void {
  refuseIfWithdrawn(status);
  if (status !== 'active') throw new AppError('This program is not active, so no certificate can be issued.', 409);
}

/** users.identity_id for a user id (stable, never a name); null if none. */
async function identityIdFor(db: Queryable, userId: string | null | undefined): Promise<string | null> {
  if (!userId) return null;
  const result = await db.query(`SELECT identity_id FROM users WHERE id = $1`, [userId]);
  return result.rows[0]?.identity_id ?? null;
}

export interface InsertIssuedCertificateInput {
  // The row as the caller locked it, so its hours are the current ones.
  enrollment: Pick<Enrollment, 'id' | 'programType' | 'deDeliveryMode' | 'hoursRequired' | 'manualCompletedHours'>;
  serialNumber: string;
  issueDate: string;
  issuedByInstructorId: string | null;
  // Who entered it (recorded_by), who prepared it and who approved it -
  // the same person for a direct issue (§73: allowed, recorded plainly).
  recordedBy: string | null;
  preparedBy: string | null;
  approvedBy: string | null;
  approvalRequestId: string | null;
  reissueOfCertificateId: string | null;
}

async function assertSerialUnused(db: Queryable, tenantId: string, serialNumber: string): Promise<void> {
  const serialInUse = await db.query(
    `SELECT id FROM certificates WHERE tenant_id = $1 AND serial_number = $2`,
    [tenantId, serialNumber]
  );
  if (serialInUse.rows.length > 0) {
    throw new AppError('This serial number has already been recorded', 400);
  }
}

/**
 * Writes ONE issued certificate row on the caller's transaction, with a
 * fresh salt and its fingerprint, in a single INSERT. The caller has locked
 * the enrollment and checked that it is completed and has no issued
 * certificate; the partial unique index (one issued per enrollment) and the
 * serial's unique index are the database's own backstop. The last gate for a
 * withdrawn program is here: it is refused whatever the caller checked.
 *
 * Every certificate is issued here, so its line in the audit log is written
 * here too, with the facts that were hashed: with them and the salt the
 * fingerprint can be made again later, whatever has changed since (§125).
 */
export async function insertIssuedCertificateRow(
  db: Queryable,
  tenantId: string,
  data: InsertIssuedCertificateInput,
  // The caller already checked the serial on this transaction.
  options: { serialChecked?: boolean } = {}
): Promise<Certificate> {
  if (!options.serialChecked) {
    await assertSerialUnused(db, tenantId, data.serialNumber);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data.issueDate)) {
    throw new AppError('Enter the issue date (YYYY-MM-DD)', 400);
  }

  const formType = resolveFormType(data.enrollment);
  // Certificate stock (§74): a serial the school's stock covers must be
  // unused and of this certificate's form type; it is written as the stock
  // spells it. A serial no batch covers records exactly as before.
  const stockRow = await checkStockBeforeIssue(db, tenantId, data.serialNumber, formType);
  const serialNumber = stockRow ? stockRow.serial_number : data.serialNumber;

  const certificateId = crypto.randomUUID();
  // Legacy, unsalted completion_hash - same payload as before §73, kept so
  // existing rows and new rows stay comparable.
  const completionHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({
      certificateId,
      serialNumber,
      enrollmentId: data.enrollment.id,
      issueDate: data.issueDate,
    }))
    .digest('hex');
  const salt = newCertificateSalt();

  // The canonical record's enrollment facts, resolved in the tenant's zone.
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const enrollmentFacts = await db.query(
    `SELECT e.program_type, e.status, e.is_extra,
            CASE WHEN e.completed_at IS NULL THEN NULL ELSE ${tenantLocalDateSql('e.completed_at', 3)} END AS completion_date
       FROM enrollments e WHERE e.id = $1 AND e.tenant_id = $2`,
    [data.enrollment.id, tenantId, timezone]
  );
  const program = enrollmentFacts.rows[0] ?? {};
  refuseExtra({ isExtra: program.is_extra }, EXTRA_HAS_NO_CERTIFICATE);
  refuseIfWithdrawn(program.status);
  const hours = await loadProgramHours(db, tenantId, data.enrollment);
  const preparedByIdentityId = await identityIdFor(db, data.preparedBy);
  const approvedByIdentityId =
    data.approvedBy === data.preparedBy ? preparedByIdentityId : await identityIdFor(db, data.approvedBy);
  const facts = certificateFacts({
    certificateId,
    tenantId,
    serialNumber,
    formType,
    status: 'issued',
    issueDate: data.issueDate,
    enrollmentId: data.enrollment.id,
    programType: program.program_type ?? data.enrollment.programType ?? null,
    completionDate: program.completion_date ?? null,
    ...hours,
    issuedByInstructorId: data.issuedByInstructorId,
    preparedByIdentityId,
    approvedByIdentityId,
    reissueOfCertificateId: data.reissueOfCertificateId,
    voidedOn: null,
  });
  const fingerprint = factsFingerprint(salt, facts);

  const result = await db.query(
    `INSERT INTO certificates (
       id, tenant_id, enrollment_id, serial_number, form_type, issue_date,
       issued_by_instructor_id, recorded_by, completion_hash, salt, fingerprint,
       prepared_by, approved_by, approval_request_id, reissue_of_certificate_id
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     RETURNING *`,
    [
      certificateId,
      tenantId,
      data.enrollment.id,
      serialNumber,
      formType,
      data.issueDate,
      data.issuedByInstructorId,
      data.recordedBy,
      completionHash,
      salt,
      fingerprint,
      data.preparedBy,
      data.approvedBy,
      data.approvalRequestId,
      data.reissueOfCertificateId,
    ]
  );
  if (stockRow) {
    await markStockIssued(
      db,
      stockRow,
      { id: certificateId, issueDate: data.issueDate, issuedByInstructorId: data.issuedByInstructorId },
      data.recordedBy
    );
  }
  await recordAudit(
    {
      tenantId,
      actorUserId: data.recordedBy,
      action: 'certificate.issued',
      subjectType: 'certificate',
      subjectId: certificateId,
      oldValue: null,
      newValue: {
        enrollmentId: data.enrollment.id,
        serialNumber,
        fingerprint,
        ...(data.reissueOfCertificateId && { reissueOfCertificateId: data.reissueOfCertificateId }),
        preparedBy: data.preparedBy,
        approvedBy: data.approvedBy,
        samePerson: data.preparedBy === data.approvedBy,
        approvalRequestId: data.approvalRequestId,
        version: CERTIFICATE_VERSION,
        facts,
      },
    },
    db
  );
  return publicCertificate(result.rows[0]);
}

// DMV form type a certificate is recorded on. driver_training always
// resolves to DL_400D. driver_education splits by delivery mode (Phase 3):
// classroom -> DL_400B, online -> DL_400C - a distinction program_type
// alone can't resolve, hence the second field. Exported for reuse by
// enrollmentService.completeAndIssueDeCertificate, which inlines its own
// certificate INSERT (see that function's doc comment for why it can't
// just call recordCertificate directly) but must resolve the same form
// type recordCertificate would, not a second calculation.
export function resolveFormType(enrollment: Pick<Enrollment, 'programType' | 'deDeliveryMode'>): string {
  if (enrollment.programType === 'driver_training') {
    return 'DL_400D';
  }
  if (enrollment.deDeliveryMode === 'classroom') {
    return 'DL_400B';
  }
  if (enrollment.deDeliveryMode === 'online') {
    return 'DL_400C';
  }
  throw new AppError(
    `No DMV form type mapping for program type "${enrollment.programType}" (delivery mode not set)`,
    400
  );
}

// A void certificate was never issued to a student - it has no enrollment
// and no program type, so no real DMV form applies. This sentinel keeps
// form_type NOT NULL (no silent default) while being honest that a void
// carries no form-type opinion of its own.
const VOID_FORM_TYPE = 'NOT_APPLICABLE';

export interface AwaitingCertificateEntry {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  // The SCHOOL's calendar day of completion, YYYY-MM-DD, resolved in SQL in
  // the tenant's timezone (never the UTC day of completed_at). Null only for
  // a legacy row marked completed with no completed_at.
  completedAt: string | null;
  suggestedInstructorId: string | null;
  suggestedInstructorName: string | null;
}

/**
 * Completed driver_training enrollments with no certificate row yet,
 * filtered to students who were MINORS as of their enrollment's
 * completion date (not today's date - a student who has since turned 18
 * must still surface if they were a minor when they completed). This is a
 * pure surfacing rule, not a gate - recordCertificate below is callable on
 * any completed enrollment regardless of age (see Item 3).
 *
 * Sorted oldest-completed-first: the longest-waiting paper sheets surface
 * first, matching the admin's actual "work down the stack" workflow.
 */
export const getAwaitingCertificateWorklist = async (
  tenantId: string
): Promise<AwaitingCertificateEntry[]> => {
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);

  // completion_date: the school's day, as text (tenantTime.ts).
  // age_at_completion: whole years from date_of_birth to that same school
  // day, in SQL - the same answer calculateAge gave against the completion
  // instant in the school's zone (birthday on the school day = that age),
  // but independent of the Node process's zone, which calculateAge is not
  // (its date-only parse is process-local). NULL (no date of birth, or a
  // legacy completed row with no completed_at) surfaces, as before.
  const result = await query(
    `SELECT
       e.id AS enrollment_id,
       e.student_id,
       ${tenantLocalDateSql('e.completed_at', 2)} AS completion_date,
       EXTRACT(YEAR FROM age((${tenantLocalDateSql('e.completed_at', 2)})::date, s.date_of_birth))::int AS age_at_completion,
       s.full_name AS student_name,
       (SELECT l.instructor_id FROM lessons l
        WHERE l.enrollment_id = e.id AND l.tenant_id = e.tenant_id AND l.status = 'completed'
        ORDER BY l.date DESC, l.start_time DESC
        LIMIT 1) AS last_lesson_instructor_id,
       (SELECT dc.teacher_instructor_id FROM de_cohort_enrollments dce
        JOIN de_cohorts dc ON dc.id = dce.cohort_id AND dc.tenant_id = dce.tenant_id
        WHERE dce.enrollment_id = e.id AND dce.tenant_id = e.tenant_id
        LIMIT 1) AS cohort_teacher_instructor_id,
       e.assigned_instructor_id
     FROM enrollments e
     JOIN students s ON s.id = e.student_id AND s.tenant_id = e.tenant_id
     LEFT JOIN certificates c ON c.enrollment_id = e.id AND c.tenant_id = e.tenant_id AND c.status = 'issued'
     WHERE e.tenant_id = $1
       AND (
         e.program_type = 'driver_training'
         OR (e.program_type = 'driver_education' AND e.de_delivery_mode IS NOT NULL)
       )
       AND e.completed = true
       AND NOT e.is_extra
       AND e.status <> 'withdrawn'
       AND c.id IS NULL
     ORDER BY e.completed_at ASC`,
    [tenantId, timezone]
  );

  const minorRows = result.rows.filter((row: any) => {
    const age: number | null = row.age_at_completion;
    return age === null || age < 18;
  });

  const instructorIds = Array.from(
    new Set(
      minorRows
        .map(
          (row: any) =>
            row.last_lesson_instructor_id || row.cohort_teacher_instructor_id || row.assigned_instructor_id
        )
        .filter((id: string | null) => id !== null)
    )
  ) as string[];

  const instructorNames = new Map<string, string>();
  if (instructorIds.length > 0) {
    const instructorResult = await query(
      `SELECT id, full_name FROM instructors WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, instructorIds]
    );
    for (const row of instructorResult.rows) {
      instructorNames.set(row.id, row.full_name);
    }
  }

  return minorRows.map((row: any) => {
    const suggestedInstructorId =
      row.last_lesson_instructor_id || row.cohort_teacher_instructor_id || row.assigned_instructor_id || null;
    return {
      enrollmentId: row.enrollment_id,
      studentId: row.student_id,
      studentName: row.student_name,
      completedAt: row.completion_date ?? null,
      suggestedInstructorId,
      suggestedInstructorName: suggestedInstructorId ? instructorNames.get(suggestedInstructorId) ?? null : null,
    };
  });
};

export interface DeReadyForIssuanceEntry {
  enrollmentId: string;
  studentId: string;
  studentName: string;
  deDeliveryMode: 'classroom' | 'online';
  // 'attendance_complete': classroom, 4/4 curriculum days attended, NOT
  // yet marked complete - the "Complete & issue certificate" combined
  // action applies (enrollmentService.completeAndIssueDeCertificate).
  // 'completed': already completed (online's plain manual completion, or
  // a classroom student completed via the ordinary "Mark complete"
  // fallback) with no certificate yet - the plain recordCertificate path
  // applies, exactly like the BTW worklist.
  readyReason: 'attendance_complete' | 'completed';
  // The date to default the issue-date field to, YYYY-MM-DD, the SCHOOL's
  // calendar day: the completion day for the 'completed' case (mirrors the
  // BTW worklist's own default-to-completion-date behavior); the most
  // recent attended session's date (a plain date, unshifted) for
  // 'attendance_complete', since there is no completion yet. Null only for
  // a legacy row marked completed with no completed_at.
  readyAt: string | null;
  suggestedInstructorId: string | null;
  suggestedInstructorName: string | null;
  cohortName: string | null;
}

/**
 * Driver Education's "ready for issuance" worklist - DE is immediate
 * issuance (the school issues the certificate right when a cohort
 * finishes), not the paper-sheet reconciliation the BTW worklist models,
 * so this is a genuinely different query, not a filtered view of
 * getAwaitingCertificateWorklist. Two ways a DE enrollment lands here,
 * discriminated by `readyReason` (see above) - reuses the exact same
 * completion signals the rest of the app already computes, never a new
 * one: classroom completion is getClassroomAttendanceSummary's isComplete
 * (4/4 days, the Phase 3 attendance source of truth), and the plain
 * completed-with-no-cert case is the identical shape
 * getAwaitingCertificateWorklist already uses for BTW. Unlike the BTW
 * worklist, this one is NOT minors-only - §340.27's minor-consent
 * surfacing rule is specific to BTW's own worklist purpose, and DE
 * certificates (DL 400B/400C) have no such restriction: adults take DE
 * too, and recordCertificate has never been age-gated for any program.
 * An earlier version of this function wrongly inherited the BTW
 * worklist's minors filter by pattern-matching its shape, which made
 * every adult DE completion permanently invisible here with no error -
 * fixed by simply never filtering on age.
 */
export const getDeReadyForIssuanceWorklist = async (
  tenantId: string
): Promise<DeReadyForIssuanceEntry[]> => {
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);

  // Branch 1: completed DE enrollments (any delivery mode) with no
  // certificate yet - identical shape to the BTW worklist's own query,
  // scoped to driver_education. ready_date is the school's day as text;
  // ready_instant (a timestamptz) is only the sort key.
  const completedResult = await query(
    `SELECT
       e.id AS enrollment_id,
       e.student_id,
       e.de_delivery_mode,
       ${tenantLocalDateSql('e.completed_at', 2)} AS ready_date,
       (e.completed_at AT TIME ZONE 'UTC') AS ready_instant,
       s.full_name AS student_name,
       (SELECT dc.teacher_instructor_id FROM de_cohort_enrollments dce
        JOIN de_cohorts dc ON dc.id = dce.cohort_id AND dc.tenant_id = dce.tenant_id
        WHERE dce.enrollment_id = e.id AND dce.tenant_id = e.tenant_id
        LIMIT 1) AS cohort_teacher_instructor_id,
       (SELECT dc.name FROM de_cohort_enrollments dce
        JOIN de_cohorts dc ON dc.id = dce.cohort_id AND dc.tenant_id = dce.tenant_id
        WHERE dce.enrollment_id = e.id AND dce.tenant_id = e.tenant_id
        LIMIT 1) AS cohort_name,
       e.assigned_instructor_id
     FROM enrollments e
     JOIN students s ON s.id = e.student_id AND s.tenant_id = e.tenant_id
     LEFT JOIN certificates c ON c.enrollment_id = e.id AND c.tenant_id = e.tenant_id AND c.status = 'issued'
     WHERE e.tenant_id = $1
       AND e.program_type = 'driver_education'
       AND e.de_delivery_mode IS NOT NULL
       AND e.completed = true
       AND e.status <> 'withdrawn'
       AND c.id IS NULL`,
    [tenantId, timezone]
  );

  // Branch 2: classroom DE enrollments with 4/4 attendance, not yet
  // completed (so NOT already covered by branch 1) - the
  // attendance-complete case the combined action handles. Only active ones:
  // that action refuses any other.
  const classroomCandidatesResult = await query(
    `SELECT
       e.id AS enrollment_id,
       e.student_id,
       s.full_name AS student_name,
       (SELECT dc.teacher_instructor_id FROM de_cohort_enrollments dce
        JOIN de_cohorts dc ON dc.id = dce.cohort_id AND dc.tenant_id = dce.tenant_id
        WHERE dce.enrollment_id = e.id AND dce.tenant_id = e.tenant_id
        LIMIT 1) AS cohort_teacher_instructor_id,
       (SELECT dc.name FROM de_cohort_enrollments dce
        JOIN de_cohorts dc ON dc.id = dce.cohort_id AND dc.tenant_id = dce.tenant_id
        WHERE dce.enrollment_id = e.id AND dce.tenant_id = e.tenant_id
        LIMIT 1) AS cohort_name,
       e.assigned_instructor_id
     FROM enrollments e
     JOIN students s ON s.id = e.student_id AND s.tenant_id = e.tenant_id
     WHERE e.tenant_id = $1
       AND e.program_type = 'driver_education'
       AND e.de_delivery_mode = 'classroom'
       AND e.completed = false
       AND e.status = 'active'`,
    [tenantId]
  );

  type RawRow = {
    enrollment_id: string;
    student_id: string;
    de_delivery_mode?: 'classroom' | 'online';
    ready_date?: string | null;
    ready_instant?: Date | null;
    student_name: string;
    cohort_teacher_instructor_id: string | null;
    cohort_name: string | null;
    assigned_instructor_id: string | null;
  };

  const classroomEnrollmentIds = (classroomCandidatesResult.rows as RawRow[]).map((row) => row.enrollment_id);
  const attendanceByEnrollment = await getClassroomAttendanceSummaries(classroomEnrollmentIds, tenantId);

  // Most recent attended session's date, for the attendance-complete
  // case's readyAt default (no completedAt exists yet) - one small query,
  // only for the enrollments that actually reached 4/4.
  const readyClassroomIds = (classroomCandidatesResult.rows as RawRow[])
    .filter((row) => attendanceByEnrollment.get(row.enrollment_id)?.isComplete)
    .map((row) => row.enrollment_id);

  // session_date is a plain `date` (already the school's day): read as
  // text, never parsed into a JS Date, so it cannot shift.
  const lastSessionDateByEnrollment = new Map<string, string>();
  if (readyClassroomIds.length > 0) {
    const lastSessionResult = await query(
      `SELECT a.enrollment_id, MAX(s.session_date)::text AS last_session_date
       FROM de_attendance a
       JOIN de_cohort_sessions s ON s.id = a.session_id AND s.tenant_id = a.tenant_id
       WHERE a.enrollment_id = ANY($1::uuid[]) AND a.tenant_id = $2 AND a.present = true
       GROUP BY a.enrollment_id`,
      [readyClassroomIds, tenantId]
    );
    for (const row of lastSessionResult.rows as { enrollment_id: string; last_session_date: string }[]) {
      lastSessionDateByEnrollment.set(row.enrollment_id, row.last_session_date);
    }
  }

  // Sort key: the real completion instant for a completed row (a legacy
  // row with no completed_at sorts first, as before). An attendance-
  // complete row has no completion time, only a school day - it sorts at
  // the start of that day in the school's zone, so the list always reads in
  // the order of the dates it shows.
  const completedEntries = (completedResult.rows as RawRow[]).map((row) => ({
    row,
    readyReason: 'completed' as const,
    deDeliveryMode: row.de_delivery_mode as 'classroom' | 'online',
    readyAt: row.ready_date ?? null,
    sortKey: row.ready_instant ? new Date(row.ready_instant).getTime() : 0,
  }));

  const attendanceCompleteEntries = (classroomCandidatesResult.rows as RawRow[])
    .filter((row) => attendanceByEnrollment.get(row.enrollment_id)?.isComplete)
    .map((row) => {
      // 4/4 attended always has attendance rows; the school's today is
      // only a defensive fallback.
      const readyAt = lastSessionDateByEnrollment.get(row.enrollment_id) ?? tenantToday(timezone);
      return {
        row,
        readyReason: 'attendance_complete' as const,
        deDeliveryMode: 'classroom' as const,
        readyAt,
        sortKey: zonedWallClockToUtc(readyAt, '00:00', timezone).getTime(),
      };
    });

  const allEntries = [...completedEntries, ...attendanceCompleteEntries];

  const instructorIds = Array.from(
    new Set(
      allEntries
        .map(({ row }) => row.cohort_teacher_instructor_id || row.assigned_instructor_id)
        .filter((id): id is string => id !== null)
    )
  );

  const instructorNames = new Map<string, string>();
  if (instructorIds.length > 0) {
    const instructorResult = await query(
      `SELECT id, full_name FROM instructors WHERE tenant_id = $1 AND id = ANY($2::uuid[])`,
      [tenantId, instructorIds]
    );
    for (const row of instructorResult.rows) {
      instructorNames.set(row.id, row.full_name);
    }
  }

  return allEntries
    .sort((a, b) => a.sortKey - b.sortKey)
    .map(({ row, readyReason, deDeliveryMode, readyAt }) => {
      const suggestedInstructorId = row.cohort_teacher_instructor_id || row.assigned_instructor_id || null;
      return {
        enrollmentId: row.enrollment_id,
        studentId: row.student_id,
        studentName: row.student_name,
        deDeliveryMode,
        readyReason,
        readyAt,
        suggestedInstructorId,
        suggestedInstructorName: suggestedInstructorId ? instructorNames.get(suggestedInstructorId) ?? null : null,
        cohortName: row.cohort_name,
      };
    });
};

export interface CertificateCounts {
  issued: number;
  void: number;
}

export const getIssuedVoidCounts = async (tenantId: string): Promise<CertificateCounts> => {
  const result = await query(
    `SELECT status, COUNT(*) AS count FROM certificates WHERE tenant_id = $1 GROUP BY status`,
    [tenantId]
  );
  const counts: CertificateCounts = { issued: 0, void: 0 };
  for (const row of result.rows) {
    if (row.status === 'issued') counts.issued = parseInt(row.count, 10);
    if (row.status === 'void') counts.void = parseInt(row.count, 10);
  }
  return counts;
};

export interface CertificateLogEntry {
  id: string;
  serialNumber: string;
  status: 'issued' | 'void';
  // Always present, even for a void (VOID_FORM_TYPE, 'NOT_APPLICABLE') -
  // the discriminator the frontend's program tab filters this ONE unified
  // log by (DE: DL_400B/DL_400C, BTW: DL_400D), never a split dataset.
  formType: string;
  issueDate: Date;
  voidReason: string | null;
  studentId: string | null;
  studentName: string | null;
  instructorId: string | null;
  instructorName: string | null;
  // §73: an ISSUED certificate that was later voided keeps its student and
  // enrollment (voidedOn is the school day it was voided); a blank that was
  // spoiled/lost before issue has neither and voidedOn null.
  enrollmentId: string | null;
  voidedOn: string | null;
  // The certificate this one was reissued in place of, and the one that
  // replaced this one (serials), when there is a void + reissue.
  reissueOfSerialNumber: string | null;
  reissuedAsSerialNumber: string | null;
}

/**
 * Every certificate record (issued and void), newest-issue-date-first, for
 * the audit/browse log (item 2). A void record has no enrollment and no
 * issuing instructor by construction (recordVoid inserts both NULL) - it
 * always carries studentId/studentName/instructorId/instructorName as null,
 * which the frontend uses to decide void behavior under an instructor
 * filter (shown under "All", hidden once a specific instructor is picked -
 * a void isn't attributable to one). ONE unified log across every form
 * type/program - formType is the filter discriminator, the dataset itself
 * is never split by program (see docs/ARCHITECTURE.md's Certificates-page
 * section: one certificates table, one register, filtered views only).
 */
export const getIssuedLog = async (tenantId: string): Promise<CertificateLogEntry[]> => {
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const result = await query(
    `SELECT
       c.id, c.serial_number, c.status, c.form_type, c.issue_date, c.void_reason, c.enrollment_id,
       CASE WHEN c.voided_at IS NULL THEN NULL ELSE (c.voided_at AT TIME ZONE $2)::date::text END AS voided_on,
       prev.serial_number AS reissue_of_serial_number,
       (SELECT nxt.serial_number FROM certificates nxt
         WHERE nxt.reissue_of_certificate_id = c.id AND nxt.tenant_id = c.tenant_id
         ORDER BY nxt.created_at ASC LIMIT 1) AS reissued_as_serial_number,
       s.id AS student_id, s.full_name AS student_name,
       i.id AS instructor_id, i.full_name AS instructor_name
     FROM certificates c
     LEFT JOIN enrollments e ON e.id = c.enrollment_id AND e.tenant_id = c.tenant_id
     LEFT JOIN students s ON s.id = e.student_id AND s.tenant_id = c.tenant_id
     LEFT JOIN instructors i ON i.id = c.issued_by_instructor_id AND i.tenant_id = c.tenant_id
     LEFT JOIN certificates prev ON prev.id = c.reissue_of_certificate_id AND prev.tenant_id = c.tenant_id
     WHERE c.tenant_id = $1
     ORDER BY c.issue_date DESC, c.created_at DESC`,
    [tenantId, timezone]
  );

  return result.rows.map((row: any) => ({
    id: row.id,
    serialNumber: row.serial_number,
    status: row.status,
    formType: row.form_type,
    issueDate: row.issue_date,
    voidReason: row.void_reason,
    studentId: row.student_id,
    studentName: row.student_name,
    instructorId: row.instructor_id,
    instructorName: row.instructor_name,
    enrollmentId: row.enrollment_id,
    voidedOn: row.voided_on,
    reissueOfSerialNumber: row.reissue_of_serial_number,
    reissuedAsSerialNumber: row.reissued_as_serial_number,
  }));
};

export interface CertificateDetail {
  id: string;
  serialNumber: string;
  formType: string;
  status: 'issued' | 'void';
  issueDateLocal: string;
  school: {
    businessName: string;
    licenseNumber: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    zipCode: string | null;
    phone: string | null;
  };
  student: {
    fullName: string;
    dateOfBirthLocal: string | null;
  };
  completionDateLocal: string | null;
  instructor: {
    fullName: string;
    licenseNumber: string | null;
  } | null;
}

/**
 * Formats a school calendar day, YYYY-MM-DD text read straight from SQL
 * (a `date` column as `::text`, or a timestamp already resolved to the
 * school's day with tenantLocalDateSql), as e.g. "August 20, 2026". Pure
 * string work: never `new Date(...)`, which would read the day back through
 * the Node process's own zone (a `date` parsed by pg is local midnight - the
 * previous UTC day in any zone east of UTC) or the UTC day of a timestamp
 * (the next day for any US evening).
 */
function formatWallClockDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    throw new AppError('Unexpected certificate date format', 500);
  }
  const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];
  return `${MONTHS[Number(match[2]) - 1]} ${Number(match[3])}, ${match[1]}`;
}

/**
 * The full assembled content of a single ISSUED certificate, for the
 * digital certificate view (Phase 2 of the compliance-records arc). A void
 * certificate was never handed to a student - it has no enrollment, no
 * completion, no form_type worth rendering (see VOID_FORM_TYPE) - so it has
 * no document to assemble; callers must not offer a "view" action for one,
 * and this throws if asked to render one anyway rather than returning a
 * document with blank/nonsensical fields.
 *
 * All dates resolved server-side in the tenant's timezone - the frontend
 * only ever receives ready-to-render strings, per the tenant-timezone
 * authority rule (backend/src/utils/tenantTime.ts).
 */
export const getCertificateDetail = async (
  certificateId: string,
  tenantId: string
): Promise<CertificateDetail> => {
  // The school's timezone is needed by the query itself (completion_date),
  // so settings are read first.
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);

  // Every date comes back as YYYY-MM-DD text: issue_date and date_of_birth
  // are plain dates (never shifted); completion_date is the school's day of
  // completed_at (a UTC timestamp).
  const result = await query(
    `SELECT
       c.id, c.serial_number, c.form_type, c.status, c.issue_date::text AS issue_date,
       s.full_name AS student_name, s.date_of_birth::text AS date_of_birth,
       ${tenantLocalDateSql('e.completed_at', 3)} AS completion_date,
       i.full_name AS instructor_name, i.instructor_license_number
     FROM certificates c
     LEFT JOIN enrollments e ON e.id = c.enrollment_id AND e.tenant_id = c.tenant_id
     LEFT JOIN students s ON s.id = e.student_id AND s.tenant_id = c.tenant_id
     LEFT JOIN instructors i ON i.id = c.issued_by_instructor_id AND i.tenant_id = c.tenant_id
     WHERE c.id = $1 AND c.tenant_id = $2`,
    [certificateId, tenantId, timezone]
  );

  if (result.rows.length === 0) {
    throw new AppError('Certificate not found', 404);
  }

  const row = result.rows[0];
  if (row.status !== 'issued') {
    throw new AppError('A void certificate has no document to view', 400);
  }

  return {
    id: row.id,
    serialNumber: row.serial_number,
    formType: row.form_type,
    status: row.status,
    issueDateLocal: formatWallClockDate(row.issue_date),
    school: {
      businessName: tenantSettings?.businessName ?? '',
      licenseNumber: tenantSettings?.licenseNumber ?? null,
      addressLine1: tenantSettings?.addressLine1 ?? null,
      addressLine2: tenantSettings?.addressLine2 ?? null,
      city: tenantSettings?.city ?? null,
      state: tenantSettings?.state ?? null,
      zipCode: tenantSettings?.zipCode ?? null,
      phone: tenantSettings?.supportPhone ?? null,
    },
    student: {
      fullName: row.student_name,
      dateOfBirthLocal: row.date_of_birth ? formatWallClockDate(row.date_of_birth) : null,
    },
    completionDateLocal: row.completion_date ? formatWallClockDate(row.completion_date) : null,
    instructor: row.instructor_name
      ? { fullName: row.instructor_name, licenseNumber: row.instructor_license_number ?? null }
      : null,
  };
};

/**
 * Resolve a sensible default issuing instructor for an enrollment being
 * recorded - the enrollment's own most recent COMPLETED lesson's
 * instructor (enrollment-scoped, not person-scoped: a person can have
 * multiple enrollments with different instructors), falling back to
 * assigned_instructor_id when no completed lesson exists (e.g.
 * driver_education, which has no lesson tracking). Never authoritative -
 * always just a pre-fill the admin can override from the paper sheet.
 */
async function resolveDefaultIssuingInstructor(
  enrollment: Enrollment,
  tenantId: string,
  db: Queryable
): Promise<string | null> {
  const lessonResult = await db.query(
    `SELECT instructor_id FROM lessons
     WHERE enrollment_id = $1 AND tenant_id = $2 AND status = 'completed'
     ORDER BY date DESC, start_time DESC
     LIMIT 1`,
    [enrollment.id, tenantId]
  );
  if (lessonResult.rows.length > 0) {
    return lessonResult.rows[0].instructor_id;
  }
  // Classroom driver_education has no lessons - fall back to the
  // student's home cohort's teacher before the enrollment's generic
  // assigned_instructor_id, matching the worklist's own default order.
  const cohortResult = await db.query(
    `SELECT dc.teacher_instructor_id FROM de_cohort_enrollments dce
     JOIN de_cohorts dc ON dc.id = dce.cohort_id
     WHERE dce.enrollment_id = $1 AND dc.tenant_id = $2
     LIMIT 1`,
    [enrollment.id, tenantId]
  );
  if (cohortResult.rows.length > 0 && cohortResult.rows[0].teacher_instructor_id) {
    return cohortResult.rows[0].teacher_instructor_id;
  }
  return enrollment.assignedInstructorId ?? null;
}

export interface RecordCertificateInput {
  serialNumber: string;
  issueDate: string;
  issuedByInstructorId?: string | null;
}

/**
 * Records a certificate against a completed enrollment. No age check -
 * callable for ANY completed enrollment (an adult's certificate, or one
 * outside the worklist entirely) - the worklist's minors-only filter is
 * purely a surfacing rule, never a gate on this write path.
 */
/**
 * Who prepared and approved a certificate, and the transaction to write it
 * on (§73). Omitted for a direct issue: the recorder prepared and approved
 * it (same person, recorded plainly).
 */
export interface CertificateProvenance {
  db?: Queryable;
  preparedBy?: string | null;
  approvedBy?: string | null;
  approvalRequestId?: string | null;
  reissueOfCertificateId?: string | null;
}

export const recordCertificate = async (
  enrollmentId: string,
  tenantId: string,
  data: RecordCertificateInput,
  userId?: string,
  provenance: CertificateProvenance = {}
): Promise<Certificate> => {
  const { db } = provenance;
  // Always in one transaction: the certificate, its stock serial and its audit line are saved together or not at all.
  if (!db) {
    return withTransaction((client) => recordCertificate(enrollmentId, tenantId, data, userId, { ...provenance, db: client }));
  }
  logger.info('Recording certificate', { tenantId, enrollmentId, serialNumber: data.serialNumber });
  if (typeof data?.serialNumber !== 'string' || !data.serialNumber.trim()) {
    throw new AppError('Enter the certificate serial number', 400);
  }

  const enrollmentResult = await db.query(
    `SELECT * FROM enrollments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [enrollmentId, tenantId]
  );
  if (enrollmentResult.rows.length === 0) {
    throw new AppError('Enrollment not found', 404);
  }
  const enrollment = keysToCamel(enrollmentResult.rows[0]) as Enrollment;

  refuseExtra(enrollment, EXTRA_HAS_NO_CERTIFICATE);
  refuseIfWithdrawn(enrollment.status);
  if (!enrollment.completed) {
    throw new AppError('Cannot record a certificate for an enrollment that is not completed', 400);
  }

  // student-dob-optional: this is still "never gated by age" (the doc
  // comment above) - this checks only that a DOB is ON FILE, not what it
  // is. In practice unreachable via the normal flow (completion itself
  // already requires a DOB - see enrollmentService's own
  // requireDateOfBirth calls), but DOB can be cleared again afterward via
  // updateStudent, so this is checked directly here too rather than
  // trusting that upstream gate alone.
  const studentDobCheck = await db.query(
    `SELECT date_of_birth FROM students WHERE id = $1 AND tenant_id = $2`,
    [enrollment.studentId, tenantId]
  );
  if (studentDobCheck.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }
  requireDateOfBirth(studentDobCheck.rows[0].date_of_birth);

  // Only an ISSUED certificate blocks: one voided after issue (§73) leaves
  // the enrollment ready to be reissued.
  const existing = await db.query(
    `SELECT id FROM certificates WHERE enrollment_id = $1 AND tenant_id = $2 AND status = 'issued'`,
    [enrollmentId, tenantId]
  );
  if (existing.rows.length > 0) {
    throw new AppError('A certificate has already been recorded for this enrollment', 409);
  }

  const serialNumber = data.serialNumber.trim();
  await assertSerialUnused(db, tenantId, serialNumber);

  let issuedByInstructorId = data.issuedByInstructorId ?? null;
  if (issuedByInstructorId) {
    const instructorCheck = await db.query(
      `SELECT id FROM instructors WHERE id = $1 AND tenant_id = $2`,
      [issuedByInstructorId, tenantId]
    );
    if (instructorCheck.rows.length === 0) {
      throw new AppError('Instructor not found', 404);
    }
  } else {
    issuedByInstructorId = await resolveDefaultIssuingInstructor(enrollment, tenantId, db);
  }

  const certificate = await insertIssuedCertificateRow(db, tenantId, {
    enrollment,
    serialNumber,
    issueDate: data.issueDate,
    issuedByInstructorId,
    recordedBy: userId || null,
    preparedBy: provenance.preparedBy !== undefined ? provenance.preparedBy : userId || null,
    approvedBy: provenance.approvedBy !== undefined ? provenance.approvedBy : userId || null,
    approvalRequestId: provenance.approvalRequestId ?? null,
    reissueOfCertificateId: provenance.reissueOfCertificateId ?? null,
  }, { serialChecked: true });

  logger.info('Successfully recorded certificate', { tenantId, enrollmentId, certificateId: certificate.id });
  return certificate;
};

/**
 * Voids an ISSUED certificate (§73) on the caller's transaction: the row
 * keeps its serial, student and enrollment; status becomes 'void' with the
 * reason, who and when. Never an edit of what was issued - the database
 * guard (migration 015) refuses anything else. A correction is this void
 * plus a NEW certificate (recordCertificate with reissueOfCertificateId).
 */
export async function voidIssuedCertificateTx(
  db: Queryable,
  tenantId: string,
  certificateId: string,
  actorUserId: string,
  reason: string
): Promise<Certificate> {
  const trimmed = typeof reason === 'string' ? reason.trim() : '';
  if (!trimmed) {
    throw new AppError('A reason is required to void a certificate', 400);
  }
  const locked = await db.query(
    `SELECT id, status FROM certificates WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [certificateId, tenantId]
  );
  if (locked.rows.length === 0) {
    throw new AppError('Certificate not found', 404);
  }
  if (locked.rows[0].status !== 'issued') {
    throw new AppError('Only an issued certificate can be voided', 409);
  }
  const result = await db.query(
    `UPDATE certificates
        SET status = 'void', void_reason = $3, voided_at = now(), voided_by = $4, updated_at = now()
      WHERE id = $1 AND tenant_id = $2
      RETURNING *`,
    [certificateId, tenantId, trimmed, actorUserId]
  );
  await markStockIssuedCertificateVoided(
    db,
    tenantId,
    { id: certificateId, serialNumber: result.rows[0].serial_number },
    trimmed,
    actorUserId
  );
  logger.info('Issued certificate voided', { tenantId, certificateId });
  return publicCertificate(result.rows[0]);
}

/**
 * What a staff member checks when PREPARING a certificate (§73), and what
 * the approver sees: completion, dates, hours and lessons, DOB on file,
 * and whether an issued certificate already exists. Read on the given
 * transaction (the approval locks the enrollment first), so it is also the
 * request's snapshot - if any of it changes before approval, the approver
 * must look again.
 */
export interface CertificateChecklist {
  enrollmentId: string;
  studentId: string;
  programType: string;
  deDeliveryMode: string | null;
  completed: boolean;
  completionDate: string | null;     // school day
  hoursRequired: string | null;
  hoursCompleted: string;            // OUR hours: completed driving (BTW, §121) or manual hours (DE), 2 decimals
  hoursElsewhere: string;            // hours from another school that count (§123), 2 decimals
  hoursTotal: string;                // the two together: what is compared with hoursRequired
  otherSchoolHours: OtherSchoolHours[]; // every entry, the removed ones too, oldest first
  lessonsCompleted: number;          // both: only lessons that count as driving
  lessonsStillScheduled: number;
  classroomDaysAttended: number | null;
  dobOnFile: boolean;
  issuedCertificateId: string | null;
}

export async function getCertificateChecklist(
  db: Queryable,
  tenantId: string,
  enrollmentId: string
): Promise<CertificateChecklist> {
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const result = await db.query(
    `SELECT e.id, e.student_id, e.program_type, e.de_delivery_mode, e.completed,
            CASE WHEN e.completed_at IS NULL THEN NULL ELSE ${tenantLocalDateSql('e.completed_at', 3)} END AS completion_date,
            e.hours_required, e.manual_completed_hours,
            (SELECT COALESCE(SUM(l.duration), 0) FROM lessons l
              WHERE l.enrollment_id = e.id AND l.tenant_id = e.tenant_id AND l.status = 'completed' AND ${countsAsDrivingSql('l')}) AS completed_minutes,
            (SELECT count(*) FROM lessons l
              WHERE l.enrollment_id = e.id AND l.tenant_id = e.tenant_id AND l.status = 'completed' AND ${countsAsDrivingSql('l')}) AS lessons_completed,
            (SELECT count(*) FROM lessons l
              WHERE l.enrollment_id = e.id AND l.tenant_id = e.tenant_id AND l.status = 'scheduled' AND ${countsAsDrivingSql('l')}) AS lessons_scheduled,
            (SELECT s.date_of_birth IS NOT NULL FROM students s
              WHERE s.id = e.student_id AND s.tenant_id = e.tenant_id) AS dob_on_file,
            (SELECT c.id FROM certificates c
              WHERE c.enrollment_id = e.id AND c.tenant_id = e.tenant_id AND c.status = 'issued' LIMIT 1) AS issued_certificate_id
       FROM enrollments e
      WHERE e.id = $1 AND e.tenant_id = $2`,
    [enrollmentId, tenantId, timezone]
  );
  if (result.rows.length === 0) {
    throw new AppError('Enrollment not found', 404);
  }
  const row = result.rows[0];
  const isDe = row.program_type === 'driver_education';
  let classroomDaysAttended: number | null = null;
  if (isDe && row.de_delivery_mode === 'classroom') {
    const attendance = (await getClassroomAttendanceSummaries([enrollmentId], tenantId)).get(enrollmentId);
    classroomDaysAttended = attendance ? attendance.attendedCurriculumDays.length : 0;
  }
  const decimal = (v: unknown) => (v === null || v === undefined ? null : (Math.round(Number(v) * 100) / 100).toFixed(2));
  const otherSchoolHours = (await loadOtherSchoolHours(tenantId, [enrollmentId], db)).get(enrollmentId) ?? [];
  const ours = isDe ? Number(row.manual_completed_hours ?? 0) : Number(row.completed_minutes) / 60;
  const elsewhere = minutesThatCount(otherSchoolHours) / 60;
  return {
    enrollmentId: row.id,
    studentId: row.student_id,
    programType: row.program_type,
    deDeliveryMode: row.de_delivery_mode ?? null,
    completed: row.completed === true,
    completionDate: row.completion_date ?? null,
    hoursRequired: decimal(row.hours_required),
    hoursCompleted: decimal(ours)!,
    hoursElsewhere: decimal(elsewhere)!,
    hoursTotal: decimal(ours + elsewhere)!,
    otherSchoolHours,
    lessonsCompleted: Number(row.lessons_completed),
    lessonsStillScheduled: Number(row.lessons_scheduled),
    classroomDaysAttended,
    dobOnFile: row.dob_on_file === true,
    issuedCertificateId: row.issued_certificate_id ?? null,
  };
}

export interface RecordVoidInput {
  serialNumber: string;
  voidReason: string;
  issueDate: string;
}

/**
 * Records a spoiled/lost/stolen certificate that never reached a student -
 * the §340.27/DL 803 accounting. No enrollment, no issuing instructor.
 */
export const recordVoid = async (
  tenantId: string,
  data: RecordVoidInput,
  userId?: string,
  db?: Queryable,
  stockDetails?: BlankVoidStockDetails
): Promise<Certificate> => {
  if (db) return recordVoidOn(db, tenantId, data, userId, stockDetails);
  // Its own transaction: the void and its audit line commit together (§73).
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const certificate = await recordVoidOn(client, tenantId, data, userId, stockDetails);
    await client.query('COMMIT');
    return certificate;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

async function recordVoidOn(
  db: Queryable,
  tenantId: string,
  data: RecordVoidInput,
  userId?: string,
  stockDetails?: BlankVoidStockDetails
): Promise<Certificate> {
  logger.info('Recording void certificate', { tenantId, serialNumber: data.serialNumber });

  const serialInUse = await db.query(
    `SELECT id FROM certificates WHERE tenant_id = $1 AND serial_number = $2`,
    [tenantId, data.serialNumber]
  );
  if (serialInUse.rows.length > 0) {
    throw new AppError('This serial number has already been recorded', 400);
  }
  // Stock (§74): a lost, pre-BDP or already-used serial can't be voided
  // again; a serial no batch covers records exactly as before.
  const stockRow = await checkStockBeforeBlankVoid(db, tenantId, data.serialNumber);
  const serialNumber = stockRow ? stockRow.serial_number : data.serialNumber;

  const certificateId = crypto.randomUUID();
  const completionHash = crypto
    .createHash('sha256')
    .update(JSON.stringify({
      certificateId,
      serialNumber,
      enrollmentId: null,
      issueDate: data.issueDate,
    }))
    .digest('hex');

  // A spoiled blank gets its own salt too (§73), so the record is ready for
  // the later serial inventory / DL 803 reconciliation.
  const result = await db.query(
    `INSERT INTO certificates (
       id, tenant_id, enrollment_id, serial_number, form_type, issue_date, status,
       void_reason, issued_by_instructor_id, recorded_by, completion_hash, salt
     ) VALUES ($1, $2, NULL, $3, $4, $5, 'void', $6, NULL, $7, $8, $9)
     RETURNING *`,
    [
      certificateId,
      tenantId,
      serialNumber,
      VOID_FORM_TYPE,
      data.issueDate,
      data.voidReason,
      userId || null,
      completionHash,
      newCertificateSalt(),
    ]
  );

  await recordAudit(
    {
      tenantId,
      actorUserId: userId ?? null,
      action: 'certificate.blank_voided',
      subjectType: 'certificate',
      subjectId: certificateId,
      oldValue: null,
      newValue: { serialNumber, status: 'void', issueDate: data.issueDate },
    },
    db
  );
  if (stockRow) {
    await markStockBlankVoided(
      db,
      stockRow,
      { id: certificateId, reason: data.voidReason, voidDate: data.issueDate },
      userId ?? null,
      stockDetails
    );
  }

  logger.info('Successfully recorded void certificate', { tenantId, certificateId });
  return publicCertificate(result.rows[0]);
}

/**
 * Batched certificate lookup for the student-record view (Items 3/5) - one
 * query for all of a student's enrollments, not N+1.
 */
export const getCertificatesForEnrollments = async (
  enrollmentIds: string[],
  tenantId: string
): Promise<Map<string, Certificate>> => {
  const map = new Map<string, Certificate>();
  if (enrollmentIds.length === 0) return map;

  // An enrollment can now hold a voided certificate and its reissue (§73):
  // the issued one wins (ordered last), else the newest void.
  const result = await query(
    `SELECT * FROM certificates WHERE tenant_id = $1 AND enrollment_id = ANY($2::uuid[])
     ORDER BY (status = 'issued') ASC, created_at ASC`,
    [tenantId, enrollmentIds]
  );
  for (const row of result.rows) {
    const certificate = publicCertificate(row);
    if (certificate.enrollmentId) {
      map.set(certificate.enrollmentId, certificate);
    }
  }
  return map;
};
