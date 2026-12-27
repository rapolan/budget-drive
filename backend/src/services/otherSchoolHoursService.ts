/**
 * Driving hours a student did at another school (docs/ARCHITECTURE.md §123).
 *
 * They count toward the required hours and toward nothing else: they are no
 * lessons, and no money, instructor or car goes with them. An entry is added
 * with the proof in hand and is never changed; a wrong one is marked removed
 * and added again. Both are only possible while the program is active, and both
 * are in the audit log, in the same transaction.
 */

import { AppError } from '../middleware/errorHandler';
import type { OtherSchoolHours, ProofKind } from '../types';
import { createLogger } from '../utils/logger';
import { resolveTenantTimezone, tenantToday } from '../utils/tenantTime';
import { recordAudit } from './auditService';
import type { Queryable } from './balanceService';
import { withTransaction } from './bookingLocks';
import { queueStudentCalendarResync } from './googleCalendarSyncService';
import { loadOtherSchoolHours } from './otherSchoolHoursReads';
import { progressTrackOf } from './studentProgressService';
import { getTenantSettings } from './tenantService';

const logger = createLogger('OtherSchoolHoursService');

const isUniqueViolation = (err: unknown): boolean =>
  (err as { code?: string }).code === '23505' && (err as { constraint?: string }).constraint === 'other_school_hours_no_copies';

interface LockedProgram {
  studentId: string;
  dateOfBirth: Date | null;
  trackOverride: 'hours' | 'lessons' | null;
}

/**
 * Holds the student and the program for the rest of the transaction, so that
 * nobody completes, drops, archives or deletes them in between, and refuses
 * when these hours can't change any more. Student first, then enrollment: the
 * order of studentService and closeOutService.
 */
async function lockActiveProgram(db: Queryable, tenantId: string, enrollmentId: string): Promise<LockedProgram> {
  const student = await db.query(
    `SELECT s.id, s.date_of_birth, s.archived_at
       FROM students s
      WHERE s.tenant_id = $2
        AND s.id = (SELECT e.student_id FROM enrollments e WHERE e.id = $1 AND e.tenant_id = $2)
        FOR SHARE`,
    [enrollmentId, tenantId]
  );
  const enrollment = await db.query(
    `SELECT program_type, status, completed, track_override FROM enrollments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [enrollmentId, tenantId]
  );
  if (student.rows.length === 0 || enrollment.rows.length === 0) throw new AppError('Enrollment not found', 404);
  const program = enrollment.rows[0];
  if (program.program_type !== 'driver_training') {
    throw new AppError('Hours from another school are only for a behind-the-wheel program.', 400);
  }
  if (student.rows[0].archived_at !== null) throw new AppError("This student is archived. Their hours can't change any more.", 409);
  if (program.completed || program.status === 'completed') {
    throw new AppError("This program is completed. Its hours can't change unless it is reopened first.", 409);
  }
  if (program.status !== 'active') throw new AppError("This program isn't active. Its hours can't change.", 409);
  return { studentId: student.rows[0].id, dateOfBirth: student.rows[0].date_of_birth, trackOverride: program.track_override };
}

/** What the audit log keeps of an entry. */
const auditValue = (enrollmentId: string, row: { id: string; school_name: string; minutes: number; proof_date: string; proof_kind: string }) => ({
  entryId: row.id,
  enrollmentId,
  schoolName: row.school_name,
  minutes: row.minutes,
  proofDate: row.proof_date,
  proofKind: row.proof_kind,
});

/** The instructors' calendar events say how many hours are done (§93). Afterwards, and never in the way. */
const updateCalendarNotes = (tenantId: string, studentId: string) => void queueStudentCalendarResync(tenantId, studentId);

export interface NewOtherSchoolHours {
  schoolName: string;
  hours: number;
  /** YYYY-MM-DD */
  proofDate: string;
  proofKind: ProofKind;
}

/** The route has checked the values; what depends on the school or the student is checked here. */
export const addOtherSchoolHours = async (tenantId: string, enrollmentId: string, data: NewOtherSchoolHours, userId: string): Promise<OtherSchoolHours> => {
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  try {
    const { entryId, studentId } = await withTransaction(async (db) => {
      const program = await lockActiveProgram(db, tenantId, enrollmentId);
      if (progressTrackOf(program, timezone) !== 'hours') {
        throw new AppError("This student's progress isn't counted in hours, so there is nothing to add them to.", 409);
      }
      if (data.proofDate > tenantToday(timezone)) throw new AppError("The date on the proof can't be in the future.", 400);
      const { rows } = await db.query(
        `INSERT INTO other_school_hours (tenant_id, enrollment_id, school_name, minutes, proof_date, proof_kind, added_by)
         SELECT e.tenant_id, e.id, $3, $4, $5::date, $6, $7
           FROM enrollments e WHERE e.id = $1 AND e.tenant_id = $2
         RETURNING id, school_name, minutes, proof_date::text AS proof_date, proof_kind`,
        [enrollmentId, tenantId, data.schoolName.trim(), Math.round(data.hours * 60), data.proofDate, data.proofKind, userId]
      );
      await recordAudit(
        { tenantId, actorUserId: userId, action: 'other_school_hours.added', subjectType: 'student', subjectId: program.studentId, oldValue: null, newValue: auditValue(enrollmentId, rows[0]) },
        db
      );
      return { entryId: rows[0].id as string, studentId: program.studentId };
    });
    logger.info('Hours from another school added', { tenantId, enrollmentId, entryId });
    updateCalendarNotes(tenantId, studentId);
    return await entryOf(tenantId, enrollmentId, entryId);
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError('These hours are already here.', 409);
    throw err;
  }
};

export const removeOtherSchoolHours = async (tenantId: string, enrollmentId: string, entryId: string, userId: string): Promise<OtherSchoolHours> => {
  const studentId = await withTransaction(async (db) => {
    const program = await lockActiveProgram(db, tenantId, enrollmentId);
    const { rows } = await db.query(
      `UPDATE other_school_hours SET removed_by = $4, removed_at = now()
        WHERE id = $1 AND enrollment_id = $2 AND tenant_id = $3 AND removed_at IS NULL
        RETURNING id, school_name, minutes, proof_date::text AS proof_date, proof_kind`,
      [entryId, enrollmentId, tenantId, userId]
    );
    if (rows.length === 0) {
      const there = await db.query(`SELECT 1 FROM other_school_hours WHERE id = $1 AND enrollment_id = $2 AND tenant_id = $3`, [entryId, enrollmentId, tenantId]);
      throw there.rows.length > 0 ? new AppError('These hours were already removed.', 409) : new AppError('Hours not found', 404);
    }
    await recordAudit(
      { tenantId, actorUserId: userId, action: 'other_school_hours.removed', subjectType: 'student', subjectId: program.studentId, oldValue: auditValue(enrollmentId, rows[0]), newValue: null },
      db
    );
    return program.studentId;
  });
  logger.info('Hours from another school removed', { tenantId, enrollmentId, entryId });
  updateCalendarNotes(tenantId, studentId);
  return entryOf(tenantId, enrollmentId, entryId);
};

const entryOf = async (tenantId: string, enrollmentId: string, entryId: string): Promise<OtherSchoolHours> =>
  (await loadOtherSchoolHours(tenantId, [enrollmentId])).get(enrollmentId)!.find((entry) => entry.id === entryId)!;
