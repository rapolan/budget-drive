/**
 * Fee Flag Service
 *
 * Constraint A: a no-show or late-cancellation fee is a FLAG on the student
 * recording amount and reason - never a payment record, never revenue. The
 * instructor collects the fee in cash for this school and it never reaches
 * the business, so a flag must never appear in school revenue or payments
 * reporting when the tenant's cancellation_fee_payee setting is
 * 'instructor'. This file is deliberately never referenced by, or joined
 * into, instructorService.getInstructorEarnings or any student revenue
 * column - that isolation is structural, not something callers opt into.
 *
 * createFeeFlag is internal - called only from lessonService's no-show/
 * cancel paths as a side effect of a status transition, never a public
 * write endpoint of its own.
 *
 * fee_flags deliberately carries BOTH student_id and enrollment_id, and
 * they are not redundant - unlike lessons.student_id/payments.student_id
 * (dropped in migration 019 as pure duplication, since an enrollment
 * already identifies its student), the two IDs here mean different things:
 * enrollment_id is PROVENANCE (which program's lesson generated this fee -
 * relevant for CVC §11108's cost-of-instruction record) and student_id is
 * WHO OWES IT (the person). Every student-scoped query below
 * (getOutstandingFlagsForStudent, getFeeHistoryForStudent,
 * markStudentFeesPaid) is intentionally person-scoped, not a shortcut that
 * should be "cleaned up" to use enrollment_id instead.
 *
 * A flag stays outstanding until someone marks it (docs/ARCHITECTURE.md
 * §72). It used to be cleared automatically when the student's next lesson
 * was completed ("cash assumed settled"); that guess is gone. Old flags it
 * cleared keep status 'cleared' and read "Cleared (assumed paid)".
 *
 * Who a flag is owed to is the flag's own `payee` (migration 014), taken
 * from tenant_settings.cancellation_fee_payee when the flag is created and
 * never changed afterwards - changing the setting later never flips old
 * flags. Every action below goes by the flag's payee:
 *   - 'school': the office records a real payment (status 'paid');
 *   - 'instructor': the money never reaches the school. The instructor
 *     marks their own flag "Paid to me", or the office marks it paid to
 *     the instructor, with a method and a date (status
 *     'paid_to_instructor'); owner/admin can undo that. Logged in audit_log.
 * Instructors never see a school-payee flag. Of a colleague's instructor-payee
 * flag they see one thing: what to collect, while they teach that student
 * (getFeesToCollect).
 *
 * CRITICAL: All queries filtered by tenant_id for multi-tenant security.
 */

import { query, getClient } from '../config/database';
import { Queryable, poolQueryable } from './balanceService';
import { AppError } from '../middleware/errorHandler';
import { keysToCamel } from '../utils/caseConversion';
import { createLogger } from '../utils/logger';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone, tenantLocalDateSql, tenantToday } from '../utils/tenantTime';
import { recordAudit } from './auditService';
import * as paymentService from './paymentService';
import { withTransactionAndAfter, type OpenTransaction } from './transaction';

const logger = createLogger('FeeFlagService');

export type FeeFlagStatus = 'outstanding' | 'cleared' | 'waived' | 'paid' | 'paid_to_instructor';
export type FeePayee = 'instructor' | 'school';

/** How an instructor was paid a fee (the only methods offered for "Paid to me"). */
export const INSTRUCTOR_PAID_METHODS = ['cash', 'zelle', 'venmo', 'other'] as const;
export type InstructorPaidMethod = (typeof INSTRUCTOR_PAID_METHODS)[number];

export interface FeeFlag {
  id: string;
  tenantId: string;
  studentId: string;
  enrollmentId: string;
  lessonId: string;
  amount: number;
  reason: string;
  status: FeeFlagStatus;
  payee: FeePayee;
  waivedBy: string | null;
  waivedReason: string | null;
  waivedAt: Date | null;
  paidPaymentId: string | null;
  paidAt: Date | null;
  instructorPaidMethod: InstructorPaidMethod | null;
  instructorPaidOn: string | null;
  instructorPaidMarkedBy: string | null;
  instructorPaidMarkedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** An unpaid flag as the office reads it: with whose money it is. */
export interface OutstandingFeeFlag extends FeeFlag {
  // The instructor of the missed lesson, also one who left; null for a fee owed to the school.
  owedToName: string | null;
}

/** A flag with its lesson day, the student's name, and who marked it - for listing. */
export interface FeeFlagWithContext extends OutstandingFeeFlag {
  studentName: string;
  // The lesson's date, and the days it was waived / paid, as the school's
  // own YYYY-MM-DD (resolved in SQL in the tenant's timezone, §7).
  // paidOn = the school payment's day ('paid') or the day the instructor
  // was paid ('paid_to_instructor').
  lessonDate: string;
  waivedOn: string | null;
  paidOn: string | null;
  // Who marked it: waived -> who waived; paid -> who recorded the payment;
  // paid_to_instructor -> who marked it (the instructor or the office).
  // NULL for outstanding and for 'cleared' (that was automatic).
  markedByName: string | null;
  // Only on an instructor's own read (instructorPayeeOnly): the student's
  // phone, so they can chase a fee owed to them. The instructor view drops
  // it once the flag is no longer outstanding (§72 "Owed to you").
  studentPhone?: string | null;
}

/**
 * The user `u` belongs to the flag's school: a membership there (any
 * status), or a role_history row there (kept after a removal, which deletes
 * the membership). users is a global table, so a marker id that isn't one
 * of this school's people gets no name.
 */
const markerInFlagTenantSql = `
  (EXISTS (SELECT 1 FROM user_tenant_memberships m WHERE m.user_id = u.id AND m.tenant_id = ff.tenant_id)
   OR EXISTS (SELECT 1 FROM role_history rh WHERE rh.user_id = u.id AND rh.tenant_id = ff.tenant_id))`;

/** Who an instructor's fee is owed to: whoever the missed lesson `l` is with. No status is asked for, so one who left keeps their name. */
const owedToNameSql = `
  CASE WHEN ff.payee = 'instructor' THEN (SELECT i.full_name FROM instructors i
                                           WHERE i.id = l.instructor_id AND i.tenant_id = ff.tenant_id) END AS "owedToName"`;

/**
 * SELECT list for FeeFlagWithContext; expects `ff` (fee_flags), `l`
 * (lessons), `s` (students), and the timezone at $tzParam.
 */
const withContextColumns = (tzParam: number) => `
  ff.*, s.full_name AS "studentName", ${owedToNameSql},
  l.date::text AS "lessonDate",
  CASE WHEN ff.waived_at IS NULL THEN NULL ELSE ${tenantLocalDateSql('ff.waived_at', tzParam)} END AS "waivedOn",
  CASE
    WHEN ff.status = 'paid_to_instructor' THEN ff.instructor_paid_on::text
    WHEN ff.paid_at IS NULL THEN NULL
    ELSE ${tenantLocalDateSql('ff.paid_at', tzParam)}
  END AS "paidOn",
  CASE ff.status
    WHEN 'waived' THEN (SELECT u.full_name FROM users u WHERE u.id = ff.waived_by AND ${markerInFlagTenantSql})
    WHEN 'paid' THEN (SELECT u.full_name FROM payments p JOIN users u ON u.id = p.created_by
                       WHERE p.id = ff.paid_payment_id AND p.tenant_id = ff.tenant_id)
    WHEN 'paid_to_instructor' THEN (SELECT u.full_name FROM users u
                                     WHERE u.id = ff.instructor_paid_marked_by AND ${markerInFlagTenantSql})
    ELSE NULL
  END AS "markedByName"`;

const tenantTimezone = async (tenantId: string): Promise<string> => {
  const settings = await getTenantSettings(tenantId);
  return resolveTenantTimezone(settings?.timezone);
};

/**
 * Creates an outstanding fee flag for a student, sourced from a specific
 * lesson. Internal - called only from a lesson's no-show or cancellation
 * (lessonService, and Drop student).
 *
 * A lesson has at most one fee that is outstanding or paid, whatever its
 * reason (§107): when it has one, nothing is added and this returns null. A
 * waived fee doesn't count. The caller's transaction must hold the lesson row
 * (FOR UPDATE), or two callers could both find none.
 */
export const createFeeFlag = async (
  tenantId: string,
  studentId: string,
  enrollmentId: string,
  lessonId: string,
  amount: number,
  reason: string,
  // A transaction client (Close out creates its ticked late-cancellation
  // flags inside its own transaction). Defaults to the pool.
  db: Queryable = poolQueryable
): Promise<FeeFlag | null> => {
  logger.info('Creating fee flag', { tenantId, studentId, enrollmentId, lessonId, amount, reason });

  // The payee is fixed now, from the school's setting at this moment (§72);
  // 'instructor' is tenant_settings' own default when there is no row.
  const result = await db.query(
    `INSERT INTO fee_flags (tenant_id, student_id, enrollment_id, lesson_id, amount, reason, status, payee)
     SELECT $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::numeric, $6::text, 'outstanding',
            COALESCE((SELECT ts.cancellation_fee_payee FROM tenant_settings ts WHERE ts.tenant_id = $1), 'instructor')
      WHERE NOT EXISTS (SELECT 1 FROM fee_flags f WHERE f.lesson_id = $4 AND f.tenant_id = $1
                          AND f.status IN ('outstanding', 'paid', 'paid_to_instructor', 'cleared'))
     RETURNING *`,
    [tenantId, studentId, enrollmentId, lessonId, amount, reason]
  );
  if (result.rows.length === 0) {
    logger.info('The lesson already has a fee - none added', { tenantId, lessonId });
    return null;
  }

  return keysToCamel(result.rows[0]) as FeeFlag;
};

/**
 * All outstanding fee flags for a student, oldest first.
 */
export const getOutstandingFlagsForStudent = async (
  tenantId: string,
  studentId: string
): Promise<OutstandingFeeFlag[]> => {
  const result = await query(
    `SELECT ff.*, ${owedToNameSql}
     FROM fee_flags ff
     LEFT JOIN lessons l ON l.id = ff.lesson_id AND l.tenant_id = ff.tenant_id
     WHERE ff.tenant_id = $1 AND ff.student_id = $2 AND ff.status = 'outstanding'
     ORDER BY ff.created_at ASC`,
    [tenantId, studentId]
  );

  return result.rows.map(keysToCamel) as OutstandingFeeFlag[];
};

/**
 * Batched outstanding-flag lookup for a set of students in one query (not
 * N+1) - mirrors studentGuardianService.countGuardiansForStudentsBatch and
 * studentService.attachProgress's existing no-N+1 pattern. Returns a Map of
 * studentId -> that student's outstanding flags; students with none simply
 * aren't present as keys.
 */
export const getOutstandingFlagsForStudentsBatch = async (
  tenantId: string,
  studentIds: string[]
): Promise<Map<string, OutstandingFeeFlag[]>> => {
  const byStudent = new Map<string, OutstandingFeeFlag[]>();
  if (studentIds.length === 0) return byStudent;

  const result = await query(
    `SELECT ff.*, ${owedToNameSql}
     FROM fee_flags ff
     LEFT JOIN lessons l ON l.id = ff.lesson_id AND l.tenant_id = ff.tenant_id
     WHERE ff.tenant_id = $1 AND ff.student_id = ANY($2::uuid[]) AND ff.status = 'outstanding'
     ORDER BY ff.created_at ASC`,
    [tenantId, studentIds]
  );

  for (const row of result.rows) {
    const flag = keysToCamel(row) as OutstandingFeeFlag;
    const existing = byStudent.get(flag.studentId);
    if (existing) {
      existing.push(flag);
    } else {
      byStudent.set(flag.studentId, [flag]);
    }
  }
  return byStudent;
};

/**
 * All fee flags sourced from a given instructor's lessons - read-only,
 * "listed, not totalled" per Constraint A. Never summed here or by any
 * caller. `instructorPayeeOnly` (an instructor reading their own): flags
 * owed to the school are left out entirely, and the student's phone comes
 * along for the "Owed to you" list - every flag from the instructor's own
 * lessons, whether or not the student is on their roster (§72).
 */
export const getFeeFlagsForInstructor = async (
  tenantId: string,
  instructorId: string,
  { instructorPayeeOnly = false }: { instructorPayeeOnly?: boolean } = {}
): Promise<FeeFlagWithContext[]> => {
  const timezone = await tenantTimezone(tenantId);

  const result = await query(
    `SELECT ${withContextColumns(3)}${instructorPayeeOnly ? `, s.phone AS "studentPhone"` : ''}
     FROM fee_flags ff
     JOIN lessons l ON l.id = ff.lesson_id AND l.tenant_id = ff.tenant_id
     JOIN students s ON s.id = ff.student_id AND s.tenant_id = ff.tenant_id
     WHERE ff.tenant_id = $1 AND l.instructor_id = $2
       ${instructorPayeeOnly ? `AND ff.payee = 'instructor'` : ''}
     ORDER BY ff.created_at DESC`,
    [tenantId, instructorId, timezone]
  );

  return result.rows.map(keysToCamel) as FeeFlagWithContext[];
};

/** One line "Please collect $50 for Maria Lopez": all an instructor is told of a colleague's fee. */
export interface FeeToCollect {
  /** The caller's own lesson that it is shown with. */
  lessonId: string;
  amount: number;
  /** Never the flag's text: after a drop that also says why the student left. */
  kind: 'no_show' | 'late_cancellation';
  /** The day of the missed lesson, YYYY-MM-DD. */
  missedOn: string;
  owedToName: string;
}

/**
 * The unpaid fees an instructor is asked to collect for a colleague (§72): of
 * the students of their own lessons that are scheduled, today or later, or that
 * they completed today, by the school's day. Only fees owed to another
 * instructor: their own are in getFeeFlagsForInstructor, and one owed to the
 * school is never shown. A line for each lesson and fee, the oldest missed
 * lesson first.
 */
export const getFeesToCollect = async (tenantId: string, instructorId: string): Promise<FeeToCollect[]> => {
  const today = tenantToday(await tenantTimezone(tenantId));
  const { rows } = await query(
    `SELECT mine.id AS lesson_id, ff.amount, missed.date::text AS missed_on, i.full_name AS owed_to_name,
            CASE WHEN ff.reason ILIKE '%cancel%' THEN 'late_cancellation' ELSE 'no_show' END AS kind
     FROM lessons mine
     JOIN enrollments e ON e.id = mine.enrollment_id AND e.tenant_id = mine.tenant_id
     JOIN fee_flags ff ON ff.student_id = e.student_id AND ff.tenant_id = mine.tenant_id
                      AND ff.status = 'outstanding' AND ff.payee = 'instructor'
     JOIN lessons missed ON missed.id = ff.lesson_id AND missed.tenant_id = ff.tenant_id
     JOIN instructors i ON i.id = missed.instructor_id AND i.tenant_id = ff.tenant_id
     WHERE mine.tenant_id = $1 AND mine.instructor_id = $2 AND missed.instructor_id <> $2
       AND ((mine.status = 'scheduled' AND mine.date >= $3::date) OR (mine.status = 'completed' AND mine.date = $3::date))
     ORDER BY mine.date, mine.start_time, mine.id, missed.date, ff.created_at, ff.id`,
    [tenantId, instructorId, today]
  );
  return rows.map((row) => ({
    lessonId: row.lesson_id,
    amount: Number(row.amount),
    kind: row.kind,
    missedOn: row.missed_on,
    owedToName: row.owed_to_name,
  }));
};

/**
 * A student's whole fee history (every status), newest first, with who
 * marked each one - the office's fee history on the student page (§72).
 */
export const getFeeHistoryForStudent = async (
  tenantId: string,
  studentId: string
): Promise<FeeFlagWithContext[]> => {
  const timezone = await tenantTimezone(tenantId);

  const result = await query(
    `SELECT ${withContextColumns(3)}
     FROM fee_flags ff
     JOIN lessons l ON l.id = ff.lesson_id AND l.tenant_id = ff.tenant_id
     JOIN students s ON s.id = ff.student_id AND s.tenant_id = ff.tenant_id
     WHERE ff.tenant_id = $1 AND ff.student_id = $2
     ORDER BY ff.created_at DESC`,
    [tenantId, studentId, timezone]
  );

  return result.rows.map(keysToCamel) as FeeFlagWithContext[];
};

/** How a fee was paid to the instructor, as given by whoever marks it. */
export interface InstructorPaidInput {
  method: InstructorPaidMethod;
  paidOn: string; // YYYY-MM-DD, the school's own calendar day
}

/**
 * Checks a "paid to instructor" method and date: method from the closed
 * list, a real calendar date, not after today in the school's time zone.
 */
const assertInstructorPaidInput = (input: Partial<InstructorPaidInput> | undefined, timezone: string): InstructorPaidInput => {
  const method = input?.method;
  const paidOn = input?.paidOn;
  if (!method || !(INSTRUCTOR_PAID_METHODS as readonly string[]).includes(method)) {
    throw new AppError(`Choose how it was paid: ${INSTRUCTOR_PAID_METHODS.join(', ')}`, 400);
  }
  if (!paidOn || !/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || Number.isNaN(Date.parse(`${paidOn}T00:00:00Z`))
      || new Date(`${paidOn}T00:00:00Z`).toISOString().slice(0, 10) !== paidOn) {
    throw new AppError('Enter the date it was paid (YYYY-MM-DD)', 400);
  }
  if (paidOn > tenantToday(timezone)) {
    throw new AppError('The paid date cannot be in the future', 400);
  }
  return { method, paidOn };
};

/**
 * Marks ONE outstanding, instructor-payee flag paid to the instructor, in
 * the given transaction, with its audit_log line. Returns null when the
 * flag is not (or no longer) an outstanding instructor-payee flag.
 */
const markFlagPaidToInstructor = async (
  db: Queryable,
  flagId: string,
  tenantId: string,
  actorUserId: string | undefined,
  input: InstructorPaidInput
): Promise<FeeFlag | null> => {
  const result = await db.query(
    `UPDATE fee_flags
        SET status = 'paid_to_instructor', instructor_paid_method = $3, instructor_paid_on = $4,
            instructor_paid_marked_by = $5, instructor_paid_marked_at = NOW(), updated_at = NOW()
      WHERE id = $1 AND tenant_id = $2 AND status = 'outstanding' AND payee = 'instructor'
      RETURNING *`,
    [flagId, tenantId, input.method, input.paidOn, actorUserId ?? null]
  );
  if (result.rows.length === 0) return null;
  await recordAudit(
    {
      tenantId,
      actorUserId,
      action: 'fee_flag.paid_to_instructor',
      subjectType: 'fee_flag',
      subjectId: flagId,
      oldValue: { status: 'outstanding' },
      newValue: { status: 'paid_to_instructor', method: input.method, paidOn: input.paidOn },
    },
    db
  );
  // instructor_paid_on is a DATE: return the school's own YYYY-MM-DD, never a
  // Date shifted by the server's zone.
  return { ...(keysToCamel(result.rows[0]) as FeeFlag), instructorPaidOn: input.paidOn };
};

/**
 * The instructor's "Paid to me" (§72) - their only write on fees. Only
 * their OWN lesson's flag (another instructor's -> 403), only a flag owed
 * to the instructor (a school-payee flag -> 403: instructors never see
 * those), only while it is outstanding (409 otherwise). They cannot undo
 * it; owner/admin can (undoPaidToInstructor).
 */
export const markPaidToMe = async (
  flagId: string,
  tenantId: string,
  caller: { userId: string | undefined; instructorId: string | undefined },
  input: Partial<InstructorPaidInput> | undefined
): Promise<FeeFlag> => {
  const found = await query(
    `SELECT ff.status, ff.payee, l.instructor_id
       FROM fee_flags ff
       JOIN lessons l ON l.id = ff.lesson_id AND l.tenant_id = ff.tenant_id
      WHERE ff.id = $1 AND ff.tenant_id = $2`,
    [flagId, tenantId]
  );
  if (found.rows.length === 0) throw new AppError('Fee not found', 404);
  const flag = found.rows[0] as { status: FeeFlagStatus; payee: FeePayee; instructor_id: string };
  if (!caller.instructorId || flag.instructor_id !== caller.instructorId || flag.payee !== 'instructor') {
    throw new AppError('You can only mark fees from your own lessons that are paid to you', 403);
  }
  if (flag.status !== 'outstanding') {
    throw new AppError('This fee is no longer outstanding', 409);
  }

  const paid = assertInstructorPaidInput(input, await tenantTimezone(tenantId));
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const updated = await markFlagPaidToInstructor(client, flagId, tenantId, caller.userId, paid);
    if (!updated) throw new AppError('This fee is no longer outstanding', 409);
    await client.query('COMMIT');
    logger.info('Instructor marked a fee paid to them', { tenantId, feeFlagId: flagId, method: paid.method });
    return updated;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

/**
 * Owner/admin undo of a "paid to instructor" mark (§72): back to
 * outstanding, method/date/who cleared on the flag; the audit_log keeps
 * what it was.
 */
export const undoPaidToInstructor = async (
  flagId: string,
  tenantId: string,
  actorUserId: string | undefined
): Promise<FeeFlag> => {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const before = await client.query(
      `SELECT status, instructor_paid_method, instructor_paid_on::text AS instructor_paid_on, instructor_paid_marked_by
         FROM fee_flags WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [flagId, tenantId]
    );
    if (before.rows.length === 0) throw new AppError('Fee not found', 404);
    const old = keysToCamel(before.rows[0]) as Pick<FeeFlag, 'status' | 'instructorPaidMethod' | 'instructorPaidOn' | 'instructorPaidMarkedBy'>;
    if (old.status !== 'paid_to_instructor') {
      throw new AppError('Only a fee marked paid to the instructor can be undone here', 409);
    }
    const result = await client.query(
      `UPDATE fee_flags
          SET status = 'outstanding', instructor_paid_method = NULL, instructor_paid_on = NULL,
              instructor_paid_marked_by = NULL, instructor_paid_marked_at = NULL, updated_at = NOW()
        WHERE id = $1 AND tenant_id = $2
        RETURNING *`,
      [flagId, tenantId]
    );
    await recordAudit(
      {
        tenantId,
        actorUserId,
        action: 'fee_flag.paid_to_instructor_undone',
        subjectType: 'fee_flag',
        subjectId: flagId,
        oldValue: {
          status: 'paid_to_instructor',
          method: old.instructorPaidMethod,
          paidOn: old.instructorPaidOn,
          markedBy: old.instructorPaidMarkedBy,
        },
        newValue: { status: 'outstanding' },
      },
      client
    );
    await client.query('COMMIT');
    logger.info('Undid a fee marked paid to the instructor', { tenantId, feeFlagId: flagId });
    return keysToCamel(result.rows[0]) as FeeFlag;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

/**
 * Waives a fee flag with attribution, matching
 * studentService.markStudentCompleted's waive-with-reason shape: userId
 * from req.user?.userId (never the request body), a free-text reason.
 */
export const waiveFeeFlag = async (
  id: string,
  tenantId: string,
  userId: string | undefined,
  reason: string,
  // The approval's transaction (§73); defaults to the pool.
  db: Queryable = poolQueryable
): Promise<FeeFlag> => {
  logger.info('Waiving fee flag', { tenantId, feeFlagId: id });

  const result = await db.query(
    `UPDATE fee_flags
     SET status = 'waived', waived_by = $1, waived_reason = $2, waived_at = NOW()
     WHERE id = $3 AND tenant_id = $4 AND status = 'outstanding'
     RETURNING *`,
    [userId || null, reason, id, tenantId]
  );

  if (result.rows.length === 0) {
    throw new AppError('Outstanding fee flag not found', 404);
  }

  return keysToCamel(result.rows[0]) as FeeFlag;
};

/**
 * Converts a fee flag into a real payment record - only for a flag owed to
 * the SCHOOL (the flag's own payee, §72 - never the current setting),
 * re-checked here server-side (not just hidden client-side). A flag owed to
 * the instructor gets 403 and no payment record is ever created: the money
 * never reaches the school.
 */
export const recordPaymentForFeeFlag = async (
  id: string,
  tenantId: string,
  userId: string | undefined,
  // The caller's transaction, or its own: the payment and the flag are saved
  // together, and a second press waits and then finds the fee already paid.
  tx?: OpenTransaction
): Promise<FeeFlag> => {
  if (!tx) return withTransactionAndAfter((own) => recordPaymentForFeeFlag(id, tenantId, userId, own));
  const { db } = tx;
  const flagResult = await db.query(
    `SELECT * FROM fee_flags WHERE id = $1 AND tenant_id = $2 AND status = 'outstanding' FOR UPDATE`,
    [id, tenantId]
  );
  if (flagResult.rows.length === 0) {
    throw new AppError('Outstanding fee flag not found', 404);
  }
  const flag = keysToCamel(flagResult.rows[0]) as FeeFlag;
  if (flag.payee !== 'school') {
    throw new AppError(
      'This fee is owed to the instructor - no school payment record can be created',
      403
    );
  }

  const payment = await paymentService.createPayment(
    tenantId,
    {
      studentId: flag.studentId,
      lessonId: flag.lessonId,
      amount: flag.amount,
      paymentType: 'cancellation_fee',
      notes: flag.reason,
    },
    userId,
    tx
  );

  const result = await db.query(
    `UPDATE fee_flags
     SET status = 'paid', paid_payment_id = $1, paid_at = NOW()
     WHERE id = $2 AND tenant_id = $3
     RETURNING *`,
    [payment.id, id, tenantId]
  );

  return keysToCamel(result.rows[0]) as FeeFlag;
};

/**
 * One-click "Paid" for every outstanding fee flag a student currently has -
 * the Students list's per-row fee action (and reused by the detail page's
 * actions area, per Constraint A: one source of truth). Marking a fee paid
 * is a single fact, not a partial one, so this always resolves the
 * student's ENTIRE outstanding set, not one flag at a time.
 *
 * Payee-aware per flag, by each flag's OWN payee (§72), exactly matching
 * what each flag's own action would do individually:
 *   - 'school' payee: mirrors recordPaymentForFeeFlag exactly (a real
 *     payments row per flag, flag -> 'paid') - this is real school
 *     revenue, so clearing without a payment record would misstate the
 *     books. The list and the detail page's per-flag Paid action must
 *     produce identical payment records for the same flag - this function
 *     calls recordPaymentForFeeFlag itself for each flag rather than
 *     reimplementing payment creation.
 *   - 'instructor' payee: marked paid to the instructor (flag ->
 *     'paid_to_instructor', no payment row) with the method and date the
 *     office gives - both required (400 without them) - recorded as marked
 *     by the caller and logged in audit_log. The instructor collected the
 *     money and it never reaches the school; a payment record here would
 *     put phantom revenue on the school's books.
 *
 * Wrapped in one real BEGIN/COMMIT (a genuine multi-row money operation -
 * a partial failure with two payments created and a third flag still
 * outstanding is an inconsistent state that has to reconcile for a
 * school's books, and a retry would double-pay the already-recorded
 * flags). recordPaymentForFeeFlag and paymentService.createPayment both take
 * part in this transaction.
 */
export const markStudentFeesPaid = async (
  tenantId: string,
  studentId: string,
  userId: string | undefined,
  instructorPaid?: Partial<InstructorPaidInput>
): Promise<FeeFlag[]> => {
  return withTransactionAndAfter(async (tx) => {
    const outstanding = await tx.db.query(
      `SELECT * FROM fee_flags WHERE tenant_id = $1 AND student_id = $2 AND status = 'outstanding' ORDER BY id FOR UPDATE`,
      [tenantId, studentId]
    );
    if (outstanding.rows.length === 0) return [];

    const flags = outstanding.rows.map((row) => keysToCamel(row) as FeeFlag);
    // Method and date are asked only when a flag is owed to the instructor.
    const paidToInstructor = flags.some((flag) => flag.payee === 'instructor')
      ? assertInstructorPaidInput(instructorPaid, await tenantTimezone(tenantId))
      : null;

    const resolved: FeeFlag[] = [];
    for (const flag of flags) {
      if (flag.payee === 'school') {
        resolved.push(await recordPaymentForFeeFlag(flag.id, tenantId, userId, tx));
      } else {
        const marked = await markFlagPaidToInstructor(tx.db, flag.id, tenantId, userId, paidToInstructor!);
        if (!marked) throw new AppError('A fee changed while it was being marked - try again', 409);
        resolved.push(marked);
      }
    }

    logger.info('Marked all of a student\'s outstanding fees paid', {
      tenantId,
      studentId,
      count: resolved.length,
      toSchool: flags.filter((flag) => flag.payee === 'school').length,
      toInstructor: flags.filter((flag) => flag.payee === 'instructor').length,
    });
    return resolved;
  });
};
