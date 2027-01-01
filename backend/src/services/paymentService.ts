/**
 * Payment Service
 * Business logic for payment management
 * CRITICAL: All queries filtered by tenant_id for multi-tenant security
 */

import { query } from '../config/database';
import { Payment } from '../types';
import { AppError } from '../middleware/errorHandler';
import { createLogger } from '../utils/logger';
import { ledger } from './Ledger';
import { getActiveDriverTrainingEnrollment, getEnrollmentById } from './enrollmentService';
import { computePaymentSummary, feeKindJoinSql, lessonMoneySql, loadEnrollmentBalances, Queryable } from './balanceService';
import { keysToCamel } from '../utils/caseConversion';
import { isStudentCostCountedStatus } from '../utils/lessonCostFilter';
import { logPaymentChanged, logPaymentRecorded, PAYMENT_DATE_TEXT_SQL, type PaymentRow } from './paymentAudit';
import { getTenantSettings } from './tenantService';
import { isLockedPayment, PAYMENT_LOCKED_MESSAGE } from '../utils/paymentLock';
import { PAYMENTS_NEWEST_FIRST_SQL } from '../utils/paymentOrder';
import { resolveTenantTimezone, tenantToday } from '../utils/tenantTime';
import { holdStudentOf, settleExtraLessons } from './extraLessons';
import { withTransactionAndAfter, type AfterCommit, type OpenTransaction } from './transaction';

const logger = createLogger('PaymentService');

/** A row read with PAYMENT_DATE_TEXT_SQL: the payment as the app answers it, and the row for the logbook. */
const toAudited = (row: PaymentRow) => {
  const { date_text: _onlyForTheLogbook, ...columns } = row;
  return { payment: keysToCamel(columns) as Payment, row };
};

/** Anchors BDP_PAY through the ledger seam (noop unless BSV_ENABLED), once the payment is saved. */
const recordInLedger = (tenantId: string, payment: Payment, afterCommit: AfterCommit): void =>
  afterCommit(async () => {
    try {
      await ledger.recordPayment({
        tenantId,
        paymentId: payment.id,
        amountCents: Math.round(Number(payment.amount) * 100),
        method: payment.paymentMethod,
      });
    } catch (ledgerError) {
      logger.warn('Ledger anchor failed (non-blocking)', {
        tenantId,
        paymentId: payment.id,
        error: ledgerError instanceof Error ? ledgerError.message : String(ledgerError),
      });
    }
  });

export const getAllPayments = async (
  tenantId: string,
  page: number = 1,
  limit: number = 50
): Promise<{ payments: Payment[]; total: number; page: number; totalPages: number }> => {
  logger.info('Fetching all payments', { tenantId, page, limit });

  const offset = (page - 1) * limit;

  // Get total count
  const countResult = await query(
    'SELECT COUNT(*) FROM payments WHERE tenant_id = $1',
    [tenantId]
  );
  const total = parseInt(countResult.rows[0].count);
  const totalPages = Math.ceil(total / limit);

  // Get paginated payments
  const result = await query(
    `SELECT p.*, fee.kind AS fee_kind, e.student_id AS student_id
     FROM payments p
     JOIN enrollments e ON e.id = p.enrollment_id
     ${feeKindJoinSql('p.id')}
     WHERE p.tenant_id = $1
     ORDER BY ${PAYMENTS_NEWEST_FIRST_SQL}
     LIMIT $2 OFFSET $3`,
    [tenantId, limit, offset]
  );

  logger.info('Successfully fetched payments', {
    tenantId,
    count: result.rows.length,
    total,
    page,
  });

  return {
    payments: result.rows.map(keysToCamel) as Payment[],
    total,
    page,
    totalPages,
  };
};

export const getPaymentById = async (
  id: string,
  tenantId: string
): Promise<Payment | null> => {
  logger.debug('Fetching payment by ID', { tenantId, paymentId: id });

  const result = await query(
    `SELECT p.*, fee.kind AS fee_kind, e.student_id AS student_id
     FROM payments p
     JOIN enrollments e ON e.id = p.enrollment_id
     ${feeKindJoinSql('p.id', 2)}
     WHERE p.id = $1 AND p.tenant_id = $2`,
    [id, tenantId]
  );

  if (result.rows.length === 0) {
    logger.debug('Payment not found', { tenantId, paymentId: id });
    return null;
  }

  return keysToCamel(result.rows[0]) as Payment;
};

export const getPaymentsByStudent = async (
  tenantId: string,
  studentId: string
): Promise<Payment[]> => {
  logger.debug('Fetching payments for student', { tenantId, studentId });

  // A person's payment history spans every enrollment they've ever had,
  // not just their current active one. program_type is included
  // (payments-phase1) so the history modal can show "Applied to:
  // <program>" per payment at zero extra cost - a plain additive column
  // on an already-joined table, not a new query or a new link.
  // created_by_name (payments-list-and-history-ux, item 10) is the staff
  // user who recorded this payment, from the existing created_by column -
  // same LEFT JOIN users pattern adjustmentService.ts already uses for an
  // adjustment's own created_by_name, since created_by is nullable (a
  // payment with no recording user attached, or a user later deleted -
  // users.id ON DELETE SET NULL).
  const result = await query(
    `SELECT p.*, fee.kind AS fee_kind, e.student_id AS student_id, e.program_type AS program_type, u.full_name AS created_by_name
     FROM payments p
     JOIN enrollments e ON e.id = p.enrollment_id
     ${feeKindJoinSql('p.id')}
     LEFT JOIN users u ON u.id = p.created_by
     WHERE p.tenant_id = $1 AND e.student_id = $2
     ORDER BY ${PAYMENTS_NEWEST_FIRST_SQL}`,
    [tenantId, studentId]
  );

  logger.debug('Successfully fetched student payments', {
    tenantId,
    studentId,
    count: result.rows.length,
  });

  return result.rows.map(keysToCamel) as Payment[];
};

export const getPaymentsByStatus = async (
  tenantId: string,
  status: 'pending' | 'completed' | 'failed' | 'refunded'
): Promise<Payment[]> => {
  logger.debug('Fetching payments by status', { tenantId, status });

  const result = await query(
    `SELECT p.*, fee.kind AS fee_kind, e.student_id AS student_id
     FROM payments p
     JOIN enrollments e ON e.id = p.enrollment_id
     ${feeKindJoinSql('p.id')}
     WHERE p.tenant_id = $1 AND p.status = $2
     ORDER BY ${PAYMENTS_NEWEST_FIRST_SQL}`,
    [tenantId, status]
  );

  logger.debug('Successfully fetched payments by status', {
    tenantId,
    status,
    count: result.rows.length,
  });

  return result.rows.map(keysToCamel) as Payment[];
};

export const getPaymentsByPaymentMethod = async (
  tenantId: string,
  paymentMethod: string
): Promise<Payment[]> => {
  logger.debug('Fetching payments by payment method', { tenantId, paymentMethod });

  const result = await query(
    `SELECT p.*, fee.kind AS fee_kind, e.student_id AS student_id
     FROM payments p
     JOIN enrollments e ON e.id = p.enrollment_id
     ${feeKindJoinSql('p.id')}
     WHERE p.tenant_id = $1 AND p.payment_method = $2
     ORDER BY ${PAYMENTS_NEWEST_FIRST_SQL}`,
    [tenantId, paymentMethod]
  );

  logger.debug('Successfully fetched payments by payment method', {
    tenantId,
    paymentMethod,
    count: result.rows.length,
  });

  return result.rows.map(keysToCamel) as Payment[];
};

/**
 * Resolves which enrollment a new payment for this student should attach
 * to - extracted from createPayment's own former inline logic (payment-
 * form-v2) so the quick-amounts endpoint powering the new Record Payment
 * form's chips can resolve the SAME enrollment createPayment itself will
 * actually use, instead of guessing or re-deriving a second definition.
 * Behavior is byte-for-byte unchanged from before the extraction - see
 * createPayment's own call site below, which now just calls this.
 *
 * Payments attach to the student's active driver_training enrollment when
 * one exists (Constraint A/D - at most one exists, and this is required
 * whenever a lessonId is given, since a lesson only ever belongs to a
 * driver_training enrollment). A DE-only student - no driver_training
 * enrollment at all - can be paid against their driver_education
 * enrollment instead, since DE has its own real course-fee balance (see
 * enrollmentService.createEnrollment's DE cost defaulting). A student
 * with NEITHER program throws - there is genuinely nothing to record a
 * payment against.
 */
export const resolveTargetEnrollmentForPayment = async (
  tenantId: string,
  studentId: string,
  hasLessonId: boolean,
  // Only used for the DE-branch "no genuine outstanding balance" warning
  // log below - undefined is fine for a caller (like the quick-amounts
  // endpoint) that only needs the resolved enrollment id, never the
  // insert-time amount.
  amount: number | undefined = undefined,
  dbQuery: typeof query = query
): Promise<string> => {
  const db = { query: dbQuery } as unknown as Queryable;
  const activeEnrollment = await getActiveDriverTrainingEnrollment(studentId, tenantId, db);
  if (activeEnrollment) {
    return activeEnrollment.id;
  }
  if (hasLessonId) {
    // A lesson-linked payment has nowhere to attach without a
    // driver_training enrollment - fall through to the same error rather
    // than silently attaching to an unrelated DE enrollment.
    throw new AppError('Student has no active driver_training enrollment', 400);
  }

  // Prefer a DE enrollment with a genuine outstanding balance (total_cost
  // minus confirmed payments so far) over just the most recent one - a
  // student with an old, already-paid-off DE enrollment and a newer one
  // still owing should attach to the one that's actually unpaid.
  // total_paid here is NET paid (payments-adjustments) - a DE enrollment
  // whose only payment was fully refunded/voided must be re-selected as
  // "genuinely outstanding" again, the same as if it had never been paid,
  // so a new payment doesn't silently attach to a DIFFERENT,
  // already-settled DE enrollment instead.
  const deEnrollmentResult = await dbQuery(
    `SELECT e.id,
            e.status,
            e.total_cost,
            COALESCE((
              SELECT SUM(GREATEST(0, p.amount - COALESCE(adj.total_adjusted, 0)))
              FROM payments p
              LEFT JOIN (
                SELECT payment_id, SUM(amount) AS total_adjusted
                FROM payment_adjustments GROUP BY payment_id
              ) adj ON adj.payment_id = p.id
              WHERE p.enrollment_id = e.id AND p.tenant_id = e.tenant_id AND p.status = 'confirmed'
                AND ${lessonMoneySql('p.id', 2)}
            ), 0) AS total_paid
     FROM enrollments e
     WHERE e.student_id = $1 AND e.tenant_id = $2 AND e.program_type = 'driver_education'
     ORDER BY (e.total_cost IS NOT NULL AND e.total_cost > COALESCE((
                SELECT SUM(GREATEST(0, p2.amount - COALESCE(adj2.total_adjusted, 0)))
                FROM payments p2
                LEFT JOIN (
                  SELECT payment_id, SUM(amount) AS total_adjusted
                  FROM payment_adjustments GROUP BY payment_id
                ) adj2 ON adj2.payment_id = p2.id
                WHERE p2.enrollment_id = e.id AND p2.tenant_id = e.tenant_id AND p2.status = 'confirmed'
                  AND ${lessonMoneySql('p2.id', 2)}
              ), 0)) DESC,
              e.created_at DESC
     LIMIT 1`,
    [studentId, tenantId]
  );
  const deRow = deEnrollmentResult.rows[0];

  // §67: a closed-out student (every enrollment withdrawn) can still owe
  // money they were allowed to keep owing. With no active DE enrollment to
  // take the payment, it goes to the enrollment that actually owes - the
  // largest outstanding balance from the ONE shared calculation - never to
  // an already-settled enrollment where it would only become credit.
  if (!deRow || deRow.status !== 'active') {
    const balances = await loadEnrollmentBalances(tenantId, { studentId }, db);
    const owing = [...balances.values()]
      .filter((b) => (b.summary.outstandingBalance ?? 0) > 0)
      .sort((a, b) => (b.summary.outstandingBalance ?? 0) - (a.summary.outstandingBalance ?? 0))[0];
    if (owing) {
      return owing.enrollmentId;
    }
  }

  if (!deRow) {
    throw new AppError('Student has no active driver_training or driver_education enrollment', 400);
  }
  const deTotalCost = deRow.total_cost !== null ? Number(deRow.total_cost) : null;
  const deOutstanding = deTotalCost !== null ? deTotalCost - Number(deRow.total_paid) : null;
  if (deOutstanding !== null && deOutstanding <= 0 && amount !== undefined && amount > 0) {
    logger.warn('Recording a payment against a DE enrollment with no outstanding balance', {
      tenantId,
      studentId,
      enrollmentId: deRow.id,
    });
  }
  return deRow.id;
};

export interface PaymentQuickAmounts {
  // Cost of the single soonest scheduled lesson, net of credit already on
  // account (max(0, cost - credit)) - null when there is no scheduled
  // lesson at all. nextLessonDate is the raw lesson date (the frontend
  // formats it), also null in that case.
  nextLesson: { amount: number; date: string } | null;
  // Sum of ALL scheduled lessons' cost not yet covered by credit
  // (completed-unpaid lessons are covered first - see the comment on
  // getPaymentQuickAmounts below for why), plus how many of them are
  // still uncovered. 0/null when every scheduled lesson is already
  // covered or none exist.
  scheduledLessons: { amount: number; count: number } | null;
  // Sum of completed lessons' cost not yet covered by credit, plus how
  // many. 0/null when every completed lesson is already paid or none
  // exist.
  completedUnpaidLessons: { amount: number; count: number } | null;
  // The enrollment's own outstandingBalance (computePaymentSummary) -
  // "pay off everything owed on this course," independent of the
  // lesson-by-lesson breakdown above. null when not computable (matches
  // computePaymentSummary's own null case).
  remainingCourse: number | null;
}

/**
 * Powers the new Record Payment form's quick-amount chips (payment-form-
 * v2) - never a second definition of "paid"/"owed": totalPaid/
 * outstandingBalance come from enrollmentService's own computePaymentSummary,
 * and which lessons count at all comes from the one shared
 * utils/lessonCostFilter.ts (cancelled and no_show excluded, same as
 * every other student-cost figure in this app).
 *
 * Resolves the SAME enrollment createPayment itself would attach a new
 * payment to (resolveTargetEnrollmentForPayment above), so the chips a
 * staff member sees always describe the enrollment their payment will
 * actually land on - never a different, guessed-at one.
 *
 * Credit allocation model: this app has no per-lesson payment link
 * (payments attach to an ENROLLMENT, never a lesson - Constraint stays
 * unchanged here), so "what's still needed" per bucket is a derived
 * allocation, not a stored fact. Net paid is walked against cost-counted
 * lessons in a fixed priority order - completed-but-unpaid lessons first
 * (oldest date first, since they already happened and are the most
 * overdue), then scheduled lessons (soonest first) - consuming the paid
 * pool lesson-by-lesson. Whatever portion of a lesson's cost the pool
 * doesn't reach is "still needed" for that lesson; summed per bucket,
 * this gives scheduledLessons/completedUnpaidLessons their amounts.
 * nextLesson is the single soonest scheduled lesson specifically, using
 * the SAME running pool (so if completed-unpaid lessons and earlier
 * scheduled lessons have already exhausted the credit by the time the
 * walk reaches it, its own "still needed" amount is its full cost, not
 * a double-counted fresh allocation).
 */
export async function getPaymentQuickAmounts(tenantId: string, studentId: string): Promise<PaymentQuickAmounts> {
  const studentCheck = await query('SELECT id FROM students WHERE id = $1 AND tenant_id = $2', [studentId, tenantId]);
  if (studentCheck.rows.length === 0) {
    throw new AppError('Student not found or does not belong to this organization', 404);
  }

  const enrollmentId = await resolveTargetEnrollmentForPayment(tenantId, studentId, false);
  const enrollment = await getEnrollmentById(enrollmentId, tenantId);
  if (!enrollment) {
    throw new AppError('Enrollment not found', 404);
  }

  const lessonsResult = await query(
    `SELECT id, date, cost, status FROM lessons WHERE tenant_id = $1 AND enrollment_id = $2 ORDER BY date ASC, start_time ASC`,
    [tenantId, enrollmentId]
  );
  const allLessons = lessonsResult.rows.map((row) => ({
    id: row.id as string,
    date: row.date as string,
    cost: parseFloat(row.cost),
    status: row.status as 'scheduled' | 'completed' | 'cancelled' | 'no_show',
  }));
  const costCountedLessons = allLessons.filter((l) => isStudentCostCountedStatus(l.status));

  // The enrollment's balance from the ONE shared calculation
  // (balanceService.ts, docs/ARCHITECTURE.md §67). Net paid feeds the
  // lesson-by-lesson walk below; remainingCourse is its outstanding
  // balance (already net of any write-off).
  const balance = (await loadEnrollmentBalances(tenantId, { enrollmentIds: [enrollmentId] })).get(enrollmentId);
  const netPaid = balance?.summary.totalPaid ?? 0;
  const paymentSummary = balance?.summary
    ?? computePaymentSummary({ totalCost: enrollment.totalCost }, costCountedLessons, netPaid, 0);

  // Oldest-first for completed (most overdue first), soonest-first for
  // scheduled (already the sort order from the query above) - completed
  // lessons are never re-sorted since the query already orders by date
  // ascending for everything.
  const completedLessons = costCountedLessons.filter((l) => l.status === 'completed');
  const scheduledLessons = costCountedLessons.filter((l) => l.status === 'scheduled');

  // A write-off forgives the oldest debt first, exactly like a payment, so
  // the chips never ask for money that was written off.
  // Credit from the finished program pays for extra lessons too (§135).
  let pool = netPaid + (balance?.summary.writtenOff ?? 0) + (balance?.creditShared ?? 0);
  let completedUncoveredAmount = 0;
  let completedUncoveredCount = 0;
  for (const lesson of completedLessons) {
    const covered = Math.min(pool, lesson.cost);
    pool -= covered;
    const stillNeeded = round2(lesson.cost - covered);
    if (stillNeeded > 0) {
      completedUncoveredAmount = round2(completedUncoveredAmount + stillNeeded);
      completedUncoveredCount += 1;
    }
  }

  let scheduledUncoveredAmount = 0;
  let scheduledUncoveredCount = 0;
  let nextLesson: { amount: number; date: string } | null = null;
  for (const lesson of scheduledLessons) {
    const covered = Math.min(pool, lesson.cost);
    pool -= covered;
    const stillNeeded = round2(lesson.cost - covered);
    if (stillNeeded > 0) {
      scheduledUncoveredAmount = round2(scheduledUncoveredAmount + stillNeeded);
      scheduledUncoveredCount += 1;
    }
    if (nextLesson === null) {
      nextLesson = { amount: stillNeeded, date: lesson.date };
    }
  }

  return {
    nextLesson,
    scheduledLessons: scheduledUncoveredCount > 0
      ? { amount: scheduledUncoveredAmount, count: scheduledUncoveredCount }
      : null,
    completedUnpaidLessons: completedUncoveredCount > 0
      ? { amount: completedUncoveredAmount, count: completedUncoveredCount }
      : null,
    remainingCourse: paymentSummary.outstandingBalance,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Powers the new Record Payment form's "already recorded today" warning
 * (payment-form-v2) - a gentle, non-blocking nudge, never a hard block
 * (the task's own wording: "the user can still proceed"). Deliberately
 * server-side rather than a JS-side Date comparison against an already-
 * fetched payments list: this app just finished fixing a real bug class
 * where a `timestamp without time zone` column (payments.created_at) read
 * back into a JS Date and compared against "now" computed client-side can
 * silently land on the wrong side of a day/hour boundary under a
 * mismatched process/session timezone (see
 * adjustmentServiceRealDb.integration.test.ts's hostile-clock tests) -
 * letting Postgres compare created_at against its own now() avoids that
 * whole class of bug entirely, rather than re-introducing it here for a
 * brand new feature.
 *
 * "Last 24 hours" is a rolling window (not a calendar-day boundary), so
 * it is NOT timezone-sensitive the way a calendar-day comparison would
 * be - a rolling window is the same real duration regardless of which
 * zone is doing the looking. "School-local time" in the task's own
 * wording is satisfied for free here: Postgres's `now()` is the one true
 * instant regardless of timezone, and a rolling 24h window never needs
 * to ask "which calendar day is this" at all.
 */
export async function checkDuplicatePayment(
  tenantId: string,
  studentId: string,
  amount: number,
  paymentMethod: string
): Promise<{ isDuplicate: boolean; amount: number | null }> {
  const result = await query(
    `SELECT p.amount
     FROM payments p
     JOIN enrollments e ON e.id = p.enrollment_id
     WHERE p.tenant_id = $1
       AND e.student_id = $2
       AND p.status = 'confirmed'
       AND p.amount = $3
       AND p.payment_method = $4
       AND p.created_at >= now() - interval '24 hours'
     ORDER BY p.created_at DESC
     LIMIT 1`,
    [tenantId, studentId, amount, paymentMethod]
  );

  if (result.rows.length === 0) {
    return { isDuplicate: false, amount: null };
  }
  return { isDuplicate: true, amount: parseFloat(result.rows[0].amount) };
}

/** The caller's open transaction, for a payment that is saved together with something else (§127). */
export interface PaymentInTransaction extends OpenTransaction {
  /** The lesson's own program, so both always go to the same one. */
  enrollmentId?: string;
}

/**
 * Records a payment, with its line in audit_log (§107): both or neither. On
 * the caller's transaction when there is one, else on its own. Everything is
 * read and written through that one client.
 */
export const createPayment = async (
  tenantId: string,
  data: any,
  userId?: string,
  // Its own argument and not part of `data`, which POST /payments fills from the request.
  tx?: PaymentInTransaction
): Promise<Payment> =>
  tx ? insertPayment(tenantId, data, userId, tx) : withTransactionAndAfter((own) => insertPayment(tenantId, data, userId, own));

const insertPayment = async (
  tenantId: string,
  data: any,
  userId: string | undefined,
  { db, enrollmentId, afterCommit }: PaymentInTransaction
): Promise<Payment> => {
  const dbQuery = db.query.bind(db) as unknown as typeof query;
  logger.info('Creating new payment', {
    tenantId,
    studentId: data.studentId,
    amount: data.amount,
    paymentMethod: data.paymentMethod || 'cash',
  });

  try {
    // Validate that student belongs to tenant
    // (and hold them: this payment may be what ends their extra lessons, §135)
    const studentCheck = await dbQuery(
      'SELECT id FROM students WHERE id = $1 AND tenant_id = $2 FOR NO KEY UPDATE',
      [data.studentId, tenantId]
    );
    if (studentCheck.rows.length === 0) {
      logger.error('Student not found for payment', undefined, {
        tenantId,
        studentId: data.studentId,
      });
      throw new AppError('Student not found or does not belong to this organization', 404);
    }

    const targetEnrollmentId = enrollmentId ?? await resolveTargetEnrollmentForPayment(
      tenantId,
      data.studentId,
      Boolean(data.lessonId),
      Number(data.amount),
      dbQuery
    );

    // If lesson_id provided, validate it belongs to tenant and student
    if (data.lessonId) {
      const lessonCheck = await dbQuery(
        `SELECT l.id FROM lessons l
         JOIN enrollments e ON e.id = l.enrollment_id
         WHERE l.id = $1 AND l.tenant_id = $2 AND e.student_id = $3`,
        [data.lessonId, tenantId, data.studentId]
      );
      if (lessonCheck.rows.length === 0) {
        logger.error('Lesson not found for payment', undefined, {
          tenantId,
          lessonId: data.lessonId,
          studentId: data.studentId,
        });
        throw new AppError('Lesson not found or does not belong to this student', 404);
      }
    }

    // payments-dates-and-cards: defaults to the TENANT's own school-local
    // "today" (tenantToday), never new Date() - a JS Date written into
    // this plain `date` column stores whatever calendar date
    // new Date()'s real UTC instant falls on, which is a day AHEAD of
    // the tenant's own date for several hours each evening in any US
    // timezone (e.g. 9pm Pacific = already past midnight UTC). The vast
    // majority of callers already pass an explicit data.date (every
    // frontend entry point does, via PaymentModal's own tenantNow.today
    // default - see that component's own fix for the identical bug) -
    // this fallback exists only for callers that omit it entirely (e.g.
    // this file's own tests, or a future direct API caller).
    const paymentDate = data.date || await (async () => {
      const tenantSettings = await getTenantSettings(tenantId, db);
      return tenantToday(resolveTenantTimezone(tenantSettings?.timezone));
    })();

    const result = await dbQuery(
      `INSERT INTO payments (
        tenant_id, enrollment_id, amount, payment_method, payment_type,
        date, status, bsv_transaction_id, notes, reference_number, created_by, updated_by
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
      RETURNING *, ${PAYMENT_DATE_TEXT_SQL}, $12 AS student_id`,
      [
        tenantId,
        targetEnrollmentId,
        data.amount,
        data.paymentMethod || 'cash',
        data.paymentType || 'lesson_payment',
        paymentDate,
        data.status || 'confirmed',
        data.bsvTransactionId || null,
        data.notes || null,
        data.referenceNumber || null,
        userId || null,
        data.studentId,
      ]
    );

    const { payment, row } = toAudited(result.rows[0]);
    await logPaymentRecorded(db, tenantId, userId, row);
    await settleExtraLessons(db, tenantId, data.studentId, userId);
    logger.info('Successfully created payment', {
      tenantId,
      paymentId: payment.id,
      amount: payment.amount,
      status: payment.status,
    });

    recordInLedger(tenantId, payment, afterCommit);

    return payment;
  } catch (error) {
    logger.error('Failed to create payment', error as Error, {
      tenantId,
      studentId: data.studentId,
      amount: data.amount,
    });
    throw error;
  }
};

// Fields that touch what actually happened and how much - immutable once
// a payment is confirmed (payments-adjustments). Before this, PUT
// /payments/:id let owner/admin/staff flip any of these in place, which
// bypassed both the append-only adjustment model (e.g. setting status to
// 'refunded' directly) and the owner/admin-only gate on refund/void (a
// staff member could lower an amount with no adjustment trail at all).
// pending/failed payments are explicitly exempted - nothing in this
// codebase has ever relied on PUT /payments/:id to transition them
// (markPaymentAsReceived is the dedicated pending-to-confirmed route),
// but the lock only needs to cover the state that actually has money or a
// customer-facing record attached to it, so pending/failed keep the prior
// free-edit behavior unchanged.
const IMMUTABLE_ONCE_CONFIRMED_FIELDS: (keyof Payment)[] = [
  'amount',
  'date',
  'paymentMethod',
  'status',
  'bsvTransactionId',
];

/** The payment as it is, with its row locked until the transaction ends. */
const lockPayment = async (db: Queryable, id: string, tenantId: string): Promise<PaymentRow> => {
  const { rows } = await db.query(
    `SELECT *, ${PAYMENT_DATE_TEXT_SQL} FROM payments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [id, tenantId]
  );
  if (rows.length === 0) {
    logger.warn('Payment not found', { tenantId, paymentId: id });
    throw new AppError('Payment not found', 404);
  }
  return rows[0];
};

export const updatePayment = async (
  id: string,
  tenantId: string,
  data: Partial<Payment>,
  userId?: string
): Promise<Payment> => {
  logger.info('Updating payment', {
    tenantId,
    paymentId: id,
    updateFields: Object.keys(data),
  });

  try {
    const fields: string[] = [];
    const values: any[] = [];
    let paramCount = 1;

    if (data.amount !== undefined) {
      fields.push(`amount = $${paramCount++}`);
      values.push(data.amount);
    }
    if (data.paymentMethod !== undefined) {
      fields.push(`payment_method = $${paramCount++}`);
      values.push(data.paymentMethod);
    }
    if (data.date !== undefined) {
      fields.push(`date = $${paramCount++}`);
      values.push(data.date);
    }
    if (data.status !== undefined) {
      fields.push(`status = $${paramCount++}`);
      values.push(data.status);
    }
    if (data.bsvTransactionId !== undefined) {
      fields.push(`bsv_transaction_id = $${paramCount++}`);
      values.push(data.bsvTransactionId);
    }
    if (data.notes !== undefined) {
      fields.push(`notes = $${paramCount++}`);
      values.push(data.notes);
    }
    if (data.referenceNumber !== undefined) {
      fields.push(`reference_number = $${paramCount++}`);
      values.push(data.referenceNumber);
    }
    if (userId) {
      fields.push(`updated_by = $${paramCount++}`);
      values.push(userId);
    }

    if (fields.length === 0) {
      logger.warn('No fields to update in payment', { tenantId, paymentId: id });
      throw new AppError('No fields to update', 400);
    }

    values.push(id, tenantId);

    // Read with the row locked, so nobody can confirm the payment between the
    // check and the save. The database refuses it too (migration 019).
    return await withTransactionAndAfter(async ({ db }) => {
      const studentId = await holdStudentOf(db, tenantId, 'payment', id);
      const before = await lockPayment(db, id, tenantId);
      const lockedFieldRequested = IMMUTABLE_ONCE_CONFIRMED_FIELDS.some((field) => data[field] !== undefined);
      if (lockedFieldRequested && isLockedPayment(before.status)) {
        logger.warn('Rejected attempt to edit a locked field on a confirmed payment', {
          tenantId,
          paymentId: id,
          requestedFields: Object.keys(data),
        });
        if (before.status !== 'confirmed') throw new AppError(PAYMENT_LOCKED_MESSAGE, 409);
        throw new AppError(
          data.amount !== undefined
            ? "A confirmed payment's amount cannot be changed. Record a new payment for the correct amount, and use Void or Refund to correct this one."
            : "A confirmed payment's date, method, status, and transaction ID cannot be changed once confirmed. Use Void or Refund to correct it.",
          409
        );
      }

      const result = await db.query(
        `UPDATE payments SET ${fields.join(', ')}
         WHERE id = $${paramCount} AND tenant_id = $${paramCount + 1}
         RETURNING *, ${PAYMENT_DATE_TEXT_SQL}, (SELECT e.student_id FROM enrollments e WHERE e.id = payments.enrollment_id) AS student_id`,
        values
      );
      const { payment, row } = toAudited(result.rows[0]);
      await logPaymentChanged(db, tenantId, userId, before, row);
      await settleExtraLessons(db, tenantId, studentId, userId);

      logger.info('Payment updated successfully', {
        tenantId,
        paymentId: id,
        updatedFields: Object.keys(data),
      });
      return payment;
    });
  } catch (error) {
    logger.error('Failed to update payment', error as Error, {
      tenantId,
      paymentId: id,
    });
    throw error;
  }
};

/** Pending to confirmed, once. Two people at the same moment: one does it, the other gets the 409. */
export const markPaymentAsReceived = async (
  id: string,
  tenantId: string,
  bsvTransactionId?: string,
  userId?: string
): Promise<Payment> => {
  logger.info('Marking payment as received', {
    tenantId,
    paymentId: id,
    bsvTransactionId: bsvTransactionId || 'none',
  });

  return withTransactionAndAfter(async ({ db }) => {
    const studentId = await holdStudentOf(db, tenantId, 'payment', id);
    const before = await lockPayment(db, id, tenantId);
    if (before.status !== 'pending') {
      throw new AppError(
        before.status === 'confirmed'
          ? 'This payment was already marked as received. Nothing was changed.'
          : `This payment is ${before.status}. Only a pending payment can be marked as received.`,
        409
      );
    }

    const result = await db.query(
      `UPDATE payments
          SET status = 'confirmed', confirmation_date = NOW(), bsv_transaction_id = COALESCE($3, bsv_transaction_id)
        WHERE id = $1 AND tenant_id = $2
        RETURNING *, ${PAYMENT_DATE_TEXT_SQL}, (SELECT e.student_id FROM enrollments e WHERE e.id = payments.enrollment_id) AS student_id`,
      [id, tenantId, bsvTransactionId || null]
    );
    const { payment, row } = toAudited(result.rows[0]);
    await logPaymentChanged(db, tenantId, userId, before, row);
    await settleExtraLessons(db, tenantId, studentId, userId);

    logger.info('Payment marked as received successfully', {
      tenantId,
      paymentId: id,
    });
    return payment;
  });
};

// refundPayment (flipped payments.status to 'refunded' in place) was
// removed - payments-adjustments replaces it entirely with
// adjustmentService.createAdjustment, which inserts an append-only
// payment_adjustments row rather than mutating the original payment.
// POST /payments/:id/refund now requires a body (amount, reasonCode,
// note) and calls that function directly from the controller - there is
// no longer a paymentService-level refund function to call with just an
// id, since a refund is no longer representable as a single id-only
// operation.

/**
 * The corrected payment of a payment correction (§73), on the caller's
 * transaction: a NEW confirmed payment on the SAME enrollment as the
 * original, pointing back at it (corrects_payment_id). The caller voids the
 * original in the same transaction - the original row itself is never
 * edited, and writes the one line for both (logPaymentCorrected).
 */
export async function insertCorrectedPaymentTx(
  db: Queryable,
  tenantId: string,
  original: { id: string; enrollmentId: string; paymentType: string | null; notes: string | null },
  corrected: { amount: number; date: string; paymentMethod: string; referenceNumber: string | null },
  userId: string,
  afterCommit: AfterCommit
): Promise<{ payment: Payment; row: PaymentRow }> {
  const result = await db.query(
    `INSERT INTO payments (
       tenant_id, enrollment_id, amount, payment_method, payment_type, date, status,
       notes, reference_number, created_by, updated_by, corrects_payment_id
     ) VALUES ($1, $2, $3, $4, $5, $6, 'confirmed', $7, $8, $9, $9, $10)
     RETURNING *, ${PAYMENT_DATE_TEXT_SQL}, (SELECT e.student_id FROM enrollments e WHERE e.id = payments.enrollment_id) AS student_id`,
    [
      tenantId,
      original.enrollmentId,
      corrected.amount,
      corrected.paymentMethod,
      original.paymentType || 'lesson_payment',
      corrected.date,
      original.notes,
      corrected.referenceNumber,
      userId,
      original.id,
    ]
  );
  const saved = toAudited(result.rows[0]);
  recordInLedger(tenantId, saved.payment, afterCommit);
  return saved;
}

/**
 * Hard delete on a payment is permanently removed - an append-only
 * correction model (payment_adjustments) is incompatible with a payment
 * row ever disappearing outright. Always 409s, pointing the caller at
 * Void (which still leaves a full, permanent record of both the original
 * payment and the correction) as the real way to "undo" a payment now.
 */
export const deletePayment = async (
  _id: string,
  _tenantId: string
): Promise<never> => {
  throw new AppError(
    'Payments can no longer be deleted. Use Void instead - it keeps a permanent record of the correction.',
    409
  );
};
