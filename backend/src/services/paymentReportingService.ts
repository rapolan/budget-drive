/**
 * Payment Reporting Service
 *
 * Payments Phase 1 (additive only - no migrations, no changes to how
 * payments are created, refunded, or deleted). Everything here READS
 * existing `payments`/`enrollments`/`lessons` data and derives new
 * reporting views on top of it - paymentService.ts's own create/update/
 * refund/delete functions are never called or modified from this file.
 *
 * Kept as its own file (not added to paymentService.ts) specifically so
 * that boundary is structurally obvious, not just a convention to
 * remember: nothing here can accidentally touch write paths because this
 * file imports no write function from paymentService at all.
 */

import { query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { computeReceiptNumber } from './receiptService';
import { balancesOf, loadEnrollmentBalances, feeKindJoinSql, lessonMoneySql } from './balanceService';
import type { FeeKind } from '../utils/feeKind';
import {
  closeOutFactsColumnsSql,
  closeOutFactsFromRow,
  closeOutUnavailableReasonFor,
  writeOffUnavailableReasonFor,
  studentLifecycleFor,
} from './closeOutRecords';
import { StudentLifecycleStatus } from '../types';
import { getTenantSettings } from './tenantService';
import {
  resolveTenantTimezone,
  tenantLocalDateSql,
  tenantLocalTimestampSql,
  tenantToday,
  daysBetweenTenantDates,
} from '../utils/tenantTime';
import { PAYMENTS_NEWEST_FIRST_SQL, momentTextSql, byPaymentOrder, type InPaymentOrder } from '../utils/paymentOrder';

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export interface CollectedByMethod {
  paymentMethod: string;
  amount: number;
  count: number;
}

/**
 * What a payment report covers: a dated period (both dates, inclusive), or
 * all time (both null).
 */
export type ReportingPeriod = { start: string; end: string } | { start: null; end: null };

/**
 * True for all time, false for a dated period. One date without the other
 * is refused rather than guessed at: a missing date must never quietly turn
 * a report into a longer one.
 */
function isAllTime(start: string | null, end: string | null): boolean {
  if (start === null && end === null) return true;
  if (!start || !end) throw new AppError('A report period needs both a start and an end date', 400);
  return false;
}

export interface PaymentPeriodSummary {
  // Both null for all time (fix/payments-all-time, section 98).
  start: string | null;
  end: string | null;
  collected: { amount: number; count: number };
  refunded: { amount: number; count: number };
  net: number;
  // Point-in-time balance, not period-scoped - "the existing combined
  // logic" per the task, i.e. the same across-all-enrollments total every
  // student's own paymentSummary.outstandingBalance already sums to when
  // added up tenant-wide. Deliberately NOT filtered by the period's date
  // range (a balance owed doesn't reset at a period boundary).
  outstanding: number;
  // Same point-in-time-not-period-scoped reasoning as outstanding above -
  // the sum of every positive creditBalance across every enrollment in
  // the tenant right now.
  paidNotYetScheduled: number;
  collectedByMethod: CollectedByMethod[];
}

/**
 * Collected/Refunded/Net for confirmed-status payments dated within
 * [start, end] (inclusive, tenant's own calendar dates - the caller is
 * responsible for resolving "today"/"this week"/"this month"/a custom
 * range into start/end strings via tenantTime.ts helpers; this function
 * does no timezone work itself, matching daysBetweenTenantDates's own
 * "pure calendar-day arithmetic on two already-unambiguous strings"
 * convention).
 *
 * start and end both null means all time: the same queries and the same
 * rules, with only the date conditions left out - never a made-up far-away
 * date.
 */
export async function getPaymentPeriodSummary(
  tenantId: string,
  start: string | null,
  end: string | null
): Promise<PaymentPeriodSummary> {
  const allTime = isAllTime(start, end);
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);

  // "Collected" stays the gross amount of confirmed payments DATED in the
  // period - what actually came in that day, unaffected by a later
  // refund/void (which is its own dated event, accounted for separately
  // below). A payment refunded/voided after the period it was collected
  // in still correctly shows as collected in that earlier period.
  // `payments.date` is a plain calendar date with no time component, set
  // directly from the school-local date the user chose when recording
  // the payment (PaymentModal's own EMPTY_FORM default, payment-form-v2)
  // - already tenant-local by construction, no AT TIME ZONE conversion
  // needed, unlike created_at below (a real instant).
  const paymentDateLimit = allTime ? '' : 'AND date >= $2 AND date <= $3';
  const paymentParams = allTime ? [tenantId] : [tenantId, start, end];
  const collectedResult = await query(
    `SELECT COALESCE(SUM(amount), 0) AS amount, COUNT(*) AS count
     FROM payments
     WHERE tenant_id = $1 AND status = 'confirmed' ${paymentDateLimit}`,
    paymentParams
  );
  // "Refunded" (payments-adjustments) now counts by the ADJUSTMENT's own
  // created_at date, not the original payment's date - a refund issued
  // today against a payment collected last month is a THIS period event
  // for reporting purposes, per the task's explicit instruction. Covers
  // both adjustment_type values (refund AND void - both return/cancel
  // money the same way for this figure) PLUS any legacy payment row the
  // old flip-status-in-place flow already marked status = 'refunded'
  // before this migration - counted by that payment's own `date` column,
  // since no adjustment row exists for it to carry a separate date
  // (migration 007's own comment: legacy rows are never backfilled with
  // a matching adjustment).
  //
  // payment_adjustments.created_at is a real UTC instant (see
  // database.ts's pool-level `options: '-c timezone=UTC'`) - resolved to
  // the TENANT's own school-local calendar date via tenantLocalDateSql
  // before comparing against start/end (themselves already tenant-local
  // date strings, from tenantTime.ts's own month-boundary helpers), never
  // a bare `created_at::date` (which answers "what date in UTC," not "what
  // date for this school" - two different, frequently disagreeing
  // answers for a tenant whose timezone isn't UTC).
  const adjustmentDateLimit = allTime
    ? ''
    : `AND ${tenantLocalDateSql('created_at', 4)} >= $2 AND ${tenantLocalDateSql('created_at', 4)} <= $3`;
  const legacyRefundDateLimit = allTime ? '' : 'AND date >= $2::date AND date <= $3::date';
  const refundedResult = await query(
    // $2/$3 are cast explicitly on BOTH sides of this UNION ALL - without
    // the ::date cast in the second branch, Postgres infers $2/$3's type
    // from whichever branch it resolves first (here, text - the first
    // branch's tenantLocalDateSql fragment is already ::text), then fails
    // with "operator does not exist: date >= text" when that same
    // inferred type collides with the second branch's plain `date`
    // column - confirmed by direct probe against a real Postgres
    // instance, not a hypothetical.
    `SELECT COALESCE(SUM(amount), 0) AS amount, COALESCE(COUNT(*), 0) AS count FROM (
       SELECT amount FROM payment_adjustments
       WHERE tenant_id = $1 ${adjustmentDateLimit}
       UNION ALL
       SELECT amount FROM payments
       WHERE tenant_id = $1 AND status = 'refunded' ${legacyRefundDateLimit}
     ) refunded_events`,
    allTime ? [tenantId] : [tenantId, start, end, timezone]
  );
  const byMethodResult = await query(
    `SELECT payment_method, COALESCE(SUM(amount), 0) AS amount, COUNT(*) AS count
     FROM payments
     WHERE tenant_id = $1 AND status = 'confirmed' ${paymentDateLimit}
     GROUP BY payment_method
     ORDER BY amount DESC`,
    paymentParams
  );

  // Point-in-time, tenant-wide outstanding/credit totals from the ONE
  // shared balance calculation (balanceService.ts, docs/ARCHITECTURE.md
  // §67) - net paid after refunds/voids, minus write-offs.
  //
  // Scoped to students still in the working lists (archived_at IS NULL),
  // matching getAllStudents exactly, so this total and the Payments page's
  // student-list total are always the same number (a seeded archived
  // student with a $150 balance once made them drift).
  const balances = await loadEnrollmentBalances(tenantId, { notArchived: true });
  let outstandingTotal = 0;
  let creditTotal = 0;
  for (const b of balances.values()) {
    outstandingTotal += b.summary.outstandingBalance ?? 0;
    creditTotal += b.summary.creditBalance ?? 0;
  }

  return {
    start,
    end,
    collected: {
      amount: round2(parseFloat(collectedResult.rows[0].amount)),
      count: parseInt(collectedResult.rows[0].count, 10),
    },
    refunded: {
      amount: round2(parseFloat(refundedResult.rows[0].amount)),
      count: parseInt(refundedResult.rows[0].count, 10),
    },
    net: round2(
      parseFloat(collectedResult.rows[0].amount) - parseFloat(refundedResult.rows[0].amount)
    ),
    outstanding: round2(outstandingTotal),
    paidNotYetScheduled: round2(creditTotal),
    collectedByMethod: byMethodResult.rows.map((row) => ({
      paymentMethod: row.payment_method,
      amount: round2(parseFloat(row.amount)),
      count: parseInt(row.count, 10),
    })),
  };
}

export interface WhoOwesYouRow {
  studentId: string;
  studentName: string;
  enrollmentId: string;
  amountOwed: number;
  // The oldest unpaid COMPLETED lesson's date - "unpaid" here means the
  // enrollment this lesson belongs to currently has a positive
  // outstanding balance; age buckets are measured from this date, not
  // from when the balance first appeared (there is no row recording
  // that), per the task's instruction to state the derivation in the PR.
  oldestUnpaidLessonDate: string;
  ageBucket: '0-30' | '31-60' | '61+';
  lastPaymentDate: string | null;
  lastPaymentAmount: number | null;
  // Payments-adjustments: when set, the frontend shows an amber "Payment
  // arrangement" badge instead of the red age-bucket badge for this row.
  paymentArrangement: { setAt: string; setByName: string | null; note: string | null } | null;
  // §67: the close-out reason when this enrollment was closed out with the
  // balance kept owed; null otherwise.
  closeOutReasonCode: string | null;
  // The student's whole remaining balance (all enrollments) - what a
  // write-off covers.
  studentAmountOwed: number;
  // Close out / Write off can run for this student right now (the same
  // rules the server enforces).
  closeOutAvailable: boolean;
  writeOffAvailable: boolean;
}

/**
 * "Who owes you": enrollments with a positive outstanding balance, aged by
 * the oldest COMPLETED lesson (lessons that have already happened - a
 * scheduled future lesson's cost doesn't make someone "owe" yet, it just
 * contributes to a quoted total). Each row also carries the date/amount of
 * the student's last payment, so an installment payer (regularly paying
 * something, just not enough yet to clear a large package) doesn't read
 * as identical to someone who has paid nothing in months.
 *
 * Excludes archived students (s.archived_at IS NULL), matching
 * getAllStudents' own scope (studentService.ts) - an archived student
 * should not show up in a live "who owes you" worklist even if their
 * enrollment technically still has a balance.
 */
export async function getWhoOwesYou(tenantId: string): Promise<WhoOwesYouRow[]> {
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);

  // Who owes what comes from the ONE shared balance calculation
  // (balanceService.ts, docs/ARCHITECTURE.md §67) - so a write-off removes
  // a row here exactly as it lowers the student's own balance. The query
  // below only adds the row details (ages, last payment, arrangement).
  const balances = await loadEnrollmentBalances(tenantId, { notArchived: true });
  const owingEnrollmentIds = [...balances.values()]
    .filter((b) => (b.summary.outstandingBalance ?? 0) > 0)
    .map((b) => b.enrollmentId);
  if (owingEnrollmentIds.length === 0) return [];

  const result = await query(
    `WITH oldest_unpaid_completed AS (
       SELECT enrollment_id, MIN(date) AS oldest_date
       FROM lessons
       WHERE tenant_id = $1 AND status = 'completed'
       GROUP BY enrollment_id
     ),
     last_payment AS (
       SELECT DISTINCT ON (enrollment_id) enrollment_id, date, amount
       FROM payments
       WHERE tenant_id = $1 AND status = 'confirmed' AND ${lessonMoneySql('id')}
       ORDER BY enrollment_id, date DESC, created_at DESC, id DESC
     )
     SELECT
       e.id AS enrollment_id,
       e.student_id,
       s.full_name AS student_name,
       -- lessons.date/payments.date are plain calendar dates (no time
       -- component), already tenant-local by construction - cast to
       -- ::text in SQL so the value is never handed to pg's own
       -- JS-side Date parser (confirmed by direct probe: parsing a
       -- plain date column into a JS Date interprets midnight in the
       -- NODE PROCESS's own local timezone, not UTC - a correctly
       -- stored date can come back as the wrong calendar day entirely
       -- under a hostile process TZ).
       -- A closed-out enrollment (§67) is listed even with no completed
       -- lesson (e.g. a package price), aged from its close-out date - a
       -- student kept owing at close-out must always appear here.
       COALESCE(ouc.oldest_date::text, ${tenantLocalDateSql('co.created_at', 2)}) AS oldest_date,
       co.reason_code AS close_out_reason_code,
       lp.date::text AS last_payment_date,
       lp.amount AS last_payment_amount,
       -- payment_arrangement_set_at IS a real UTC instant (set via
       -- NOW() in adjustmentService.setPaymentArrangement) - resolved to
       -- the tenant's own school-local date/time via tenantLocalTimestampSql,
       -- never a bare column read that pg would parse into a JS Date.
       ${tenantLocalTimestampSql('e.payment_arrangement_set_at', 2)} AS payment_arrangement_set_at_local,
       e.payment_arrangement_note,
       arr_user.full_name AS payment_arrangement_set_by_name${closeOutFactsColumnsSql('s')}
     FROM enrollments e
     JOIN students s ON s.id = e.student_id
     LEFT JOIN oldest_unpaid_completed ouc ON ouc.enrollment_id = e.id
     LEFT JOIN last_payment lp ON lp.enrollment_id = e.id
     LEFT JOIN users arr_user ON arr_user.id = e.payment_arrangement_set_by
     LEFT JOIN student_close_outs co
       ON co.id = e.close_out_id AND co.tenant_id = e.tenant_id AND e.status = 'withdrawn'
     WHERE e.tenant_id = $1
       AND s.archived_at IS NULL
       AND e.id = ANY($3::uuid[])
       AND (ouc.oldest_date IS NOT NULL OR co.id IS NOT NULL)`,
    [tenantId, timezone, owingEnrollmentIds]
  );

  // Age buckets are measured against the TENANT's own "today," never the
  // server process's UTC/local date - a lesson that happened "today" in
  // the school's timezone must never register as 1+ days old just
  // because it's already tomorrow in UTC (or vice versa).
  const todayIso = tenantToday(timezone);

  // A write-off covers the student's whole remaining balance (every
  // enrollment), so each row also carries that student-level total.
  const owedByStudent = new Map<string, number>();
  for (const b of balances.values()) {
    owedByStudent.set(b.studentId, round2((owedByStudent.get(b.studentId) ?? 0) + (b.summary.outstandingBalance ?? 0)));
  }

  return result.rows
    .map((row) => {
      const amountOwed = balances.get(row.enrollment_id)?.summary.outstandingBalance ?? 0;
      // Close out / Write off are offered only where the server would
      // accept them - the same rules it enforces (closeOutRecords.ts).
      // Archived students never reach this list (s.archived_at IS NULL).
      const facts = closeOutFactsFromRow(row, false);
      const oldestDate: string = row.oldest_date;
      const ageDays = daysBetweenTenantDates(oldestDate, todayIso);
      const ageBucket: WhoOwesYouRow['ageBucket'] =
        ageDays <= 30 ? '0-30' : ageDays <= 60 ? '31-60' : '61+';

      return {
        studentId: row.student_id,
        studentName: row.student_name,
        enrollmentId: row.enrollment_id,
        amountOwed,
        oldestUnpaidLessonDate: oldestDate,
        ageBucket,
        lastPaymentDate: row.last_payment_date,
        lastPaymentAmount: row.last_payment_amount !== null ? round2(parseFloat(row.last_payment_amount)) : null,
        // §67: set when a close-out withdrew this enrollment and the
        // balance was kept owed - the row reads "Dropped - owes $X".
        closeOutReasonCode: row.close_out_reason_code ?? null,
        studentAmountOwed: owedByStudent.get(row.student_id) ?? amountOwed,
        closeOutAvailable: closeOutUnavailableReasonFor(facts) === null,
        writeOffAvailable: writeOffUnavailableReasonFor(facts) === null,
        // Payments-adjustments: a row on an agreed arrangement shows an
        // amber "Payment arrangement" badge instead of the red age-bucket
        // badge (ageBucket is still computed/returned above regardless -
        // the frontend decides which badge to render based on this flag,
        // so the underlying age data is never lost even when hidden).
        paymentArrangement: row.payment_arrangement_set_at_local
          ? {
              setAt: row.payment_arrangement_set_at_local,
              setByName: row.payment_arrangement_set_by_name,
              note: row.payment_arrangement_note,
            }
          : null,
      };
    })
    .sort((a, b) => b.amountOwed - a.amountOwed);
}

export interface CreditToRefundPayment {
  paymentId: string;
  date: string; // the payment's own calendar date (YYYY-MM-DD)
  paymentMethod: string;
  amount: number;
  alreadyRefunded: number;
  // What can still be refunded on this payment (amount - refunds/voids).
  remaining: number;
}

export interface CreditToRefundEnrollment {
  enrollmentId: string;
  programType: 'driver_training' | 'driver_education';
  // Extra lessons after finishing (§135): beside the finished program of the same type.
  isExtra: boolean;
  credit: number;
  // Confirmed payments on THIS enrollment with something left, newest
  // first - the Refund credit dialog's rows.
  payments: CreditToRefundPayment[];
}

export interface CreditToRefundRow {
  studentId: string;
  studentName: string;
  lifecycleStatus: StudentLifecycleStatus;
  // The student's whole credit (every enrollment).
  credit: number;
  enrollments: CreditToRefundEnrollment[];
}

/**
 * "Credits to refund" (Payments page, docs/ARCHITECTURE.md §67): every
 * Dropped or Completed student whose credit is above $0, with each
 * enrollment's credit and the payments it can be refunded from - the same
 * students the Archive page counts as "waiting on a refund". An ACTIVE
 * student's credit is money paid ahead for lessons still to come, not a
 * refund to make, so the list leaves them out. The credit is the ONE shared
 * balance calculation (balanceService) - after a drop, an unknown cost
 * counts as $0, so money prepaid for cancelled lessons is listed here.
 * Archived students are not listed (the same scope as Who owes you);
 * restore one to refund it.
 *
 * With studentId it feeds the Refund credit dialog for that one student,
 * whatever their status: Refund credit stays available for an active
 * student who has paid ahead (the Balance box offers it). A studentId that
 * is not a student of this tenant (another school's, or made up) is 404,
 * the same answer for both - never an empty 200 that would let a caller
 * tell them apart.
 */
export async function getCreditsToRefund(tenantId: string, studentId?: string): Promise<CreditToRefundRow[]> {
  if (studentId) {
    const exists = await query('SELECT 1 FROM students WHERE id = $1 AND tenant_id = $2', [studentId, tenantId]);
    if (exists.rows.length === 0) throw new AppError('Student not found', 404);
  }
  const balances = await loadEnrollmentBalances(
    tenantId,
    studentId ? { studentId } : { notArchived: true }
  );
  const creditEnrollments = [...balances.values()].filter((b) => (b.summary.creditBalance ?? 0) > 0);
  if (creditEnrollments.length === 0) return [];
  const enrollmentIds = creditEnrollments.map((b) => b.enrollmentId);

  const studentsResult = await query(
    `SELECT DISTINCT s.id, s.full_name, s.archived_at${closeOutFactsColumnsSql('s')}
     FROM students s
     JOIN enrollments e ON e.student_id = s.id AND e.tenant_id = s.tenant_id
     WHERE s.tenant_id = $1 AND e.id = ANY($2::uuid[]) AND s.archived_at IS NULL`,
    [tenantId, enrollmentIds]
  );

  // payments.date is a plain calendar date - cast to text so pg never
  // turns it into a JS Date (same reason as getWhoOwesYou).
  const paymentsResult = await query(
    `SELECT p.id, p.enrollment_id, p.date::text AS date, p.payment_method, p.amount,
            COALESCE(adj.total_adjusted, 0) AS total_adjusted
     FROM payments p
     LEFT JOIN (
       SELECT payment_id, SUM(amount) AS total_adjusted
       FROM payment_adjustments
       WHERE tenant_id = $1
       GROUP BY payment_id
     ) adj ON adj.payment_id = p.id
     WHERE p.tenant_id = $1 AND p.enrollment_id = ANY($2::uuid[]) AND p.status = 'confirmed' AND ${lessonMoneySql('p.id')}
     ORDER BY ${PAYMENTS_NEWEST_FIRST_SQL}`,
    [tenantId, enrollmentIds]
  );
  const paymentsByEnrollment = new Map<string, CreditToRefundPayment[]>();
  for (const row of paymentsResult.rows) {
    const amount = round2(Number(row.amount));
    const alreadyRefunded = round2(Number(row.total_adjusted));
    const remaining = round2(amount - alreadyRefunded);
    if (remaining <= 0) continue;
    const list = paymentsByEnrollment.get(row.enrollment_id) ?? [];
    list.push({
      paymentId: row.id,
      date: row.date,
      paymentMethod: row.payment_method,
      amount,
      alreadyRefunded,
      remaining,
    });
    paymentsByEnrollment.set(row.enrollment_id, list);
  }

  const rows: CreditToRefundRow[] = [];
  for (const s of studentsResult.rows) {
    const lifecycleStatus = studentLifecycleFor(closeOutFactsFromRow(s, false));
    // The list is the refund worklist: never an active student's paid-ahead money.
    if (!studentId && lifecycleStatus === 'active') continue;
    const enrollments = creditEnrollments
      .filter((b) => b.studentId === s.id)
      .map((b) => ({
        enrollmentId: b.enrollmentId,
        programType: b.programType,
        isExtra: b.isExtra,
        credit: b.summary.creditBalance ?? 0,
        payments: paymentsByEnrollment.get(b.enrollmentId) ?? [],
      }));
    rows.push({
      studentId: s.id,
      studentName: s.full_name,
      lifecycleStatus,
      credit: round2(enrollments.reduce((sum, e) => sum + e.credit, 0)),
      enrollments,
    });
  }
  return rows.sort((a, b) => b.credit - a.credit || a.studentName.localeCompare(b.studentName));
}

export interface ReceiptAdjustmentLine {
  adjustmentType: 'refund' | 'void';
  amount: number;
  reasonCode: string;
  // The adjustment's TENANT-local calendar date (YYYY-MM-DD), resolved
  // server-side in SQL (payments-dates-and-cards) - no longer a full ISO
  // instant string. The frontend renders this directly; never re-derive
  // or re-parse it with new Date(...), which would read the browser's
  // own local timezone instead of the school's.
  createdAt: string;
  createdByName: string | null;
}

export interface PaymentReceiptData {
  paymentId: string;
  receiptNumber: string;
  date: string;
  studentId: string;
  studentName: string;
  amount: number;
  paymentMethod: string;
  referenceNumber: string | null;
  // "Applied to" is the enrollment/program only - there is no reliable,
  // cheap way to attribute a payment to specific lessons today (see
  // docs/ARCHITECTURE.md's payments-phase1 section: related_lesson_ids/
  // invoice_id exist as columns but are never read or written anywhere in
  // this codebase). Never guess at specific lessons here.
  appliedToProgramType: string;
  // The fee it paid; null for lessons or a course. The figures of the program
  // below never count a fee.
  feeKind: FeeKind | null;
  // The enrollment's running totals AT READ TIME (not frozen at the
  // moment this payment was made) - "remaining credit" per the task. Both
  // now reflect NET paid (payments-adjustments) across the enrollment.
  enrollmentTotalPaid: number;
  enrollmentOutstandingBalance: number | null;
  enrollmentCreditBalance: number | null;
  // Payments-adjustments: this payment's own refund/void lines (empty for
  // an unadjusted payment, which renders exactly as it did before this
  // phase) and its own net paid after them. The receipt number is never
  // recomputed or changed by an adjustment - it is derived from the
  // payment's own immutable id, unaffected by anything that happens to it
  // later.
  adjustments: ReceiptAdjustmentLine[];
  netPaid: number;
}

/**
 * Everything a printable receipt needs for one payment. Looked up by
 * (paymentId, tenantId) together - the derived receiptNumber is a display
 * label, never a lookup key on its own (see receiptService.ts's own doc
 * comment on tenant-scoping).
 */
export async function getPaymentReceiptData(
  tenantId: string,
  paymentId: string
): Promise<PaymentReceiptData | null> {
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);

  const paymentResult = await query(
    // p.date is a plain calendar date (no time component), already
    // tenant-local by construction (set directly from the school-local
    // date the user chose in PaymentModal) - cast to ::text so it's
    // never handed to pg's own JS-side Date parser (see getWhoOwesYou's
    // own comment on this exact same pattern for the full why).
    `SELECT p.id, p.date::text AS date, p.amount, p.payment_method, p.reference_number, p.enrollment_id,
            e.student_id, e.program_type, e.total_cost,
            s.full_name AS student_name, fee.kind AS fee_kind
     FROM payments p
     ${feeKindJoinSql('p.id', 2)}
     JOIN enrollments e ON e.id = p.enrollment_id
     JOIN students s ON s.id = e.student_id
     WHERE p.id = $1 AND p.tenant_id = $2`,
    [paymentId, tenantId]
  );

  if (paymentResult.rows.length === 0) {
    return null;
  }

  const row = paymentResult.rows[0];
  const paymentAmount = round2(parseFloat(row.amount));

  // The enrollment's running totals from the ONE shared balance
  // calculation (balanceService.ts, docs/ARCHITECTURE.md §67).
  const enrollmentBalance = (await loadEnrollmentBalances(tenantId, { enrollmentIds: [row.enrollment_id] }))
    .get(row.enrollment_id);

  // This payment's OWN adjustment lines - shown on the receipt in order,
  // with who made each one (for the owner's own records; never shown as
  // a claim about what the student was told). created_at is a real UTC
  // instant - resolved to the tenant's own school-local date here in
  // SQL, never a JS-side new Date(...) parse (same reasoning as
  // getWhoOwesYou's payment_arrangement_set_at - see that function's
  // own comment).
  const adjustmentsResult = await query(
    `SELECT pa.adjustment_type, pa.amount, pa.reason_code,
            ${tenantLocalDateSql('pa.created_at', 3)} AS created_at_date_local,
            u.full_name AS created_by_name
     FROM payment_adjustments pa
     LEFT JOIN users u ON u.id = pa.created_by
     WHERE pa.tenant_id = $1 AND pa.payment_id = $2
     ORDER BY pa.created_at ASC, pa.id ASC`,
    [tenantId, paymentId, timezone]
  );

  const totalPaid = enrollmentBalance?.summary.totalPaid ?? 0;
  const outstandingBalance = enrollmentBalance?.summary.outstandingBalance ?? null;
  const creditBalance = enrollmentBalance?.summary.creditBalance ?? null;

  const adjustments: ReceiptAdjustmentLine[] = adjustmentsResult.rows.map((a) => ({
    adjustmentType: a.adjustment_type,
    amount: round2(parseFloat(a.amount)),
    reasonCode: a.reason_code,
    createdAt: a.created_at_date_local,
    createdByName: a.created_by_name,
  }));
  const totalAdjustedForThisPayment = round2(adjustments.reduce((sum, a) => sum + a.amount, 0));
  const netPaidForThisPayment = round2(Math.max(0, paymentAmount - totalAdjustedForThisPayment));

  return {
    paymentId: row.id,
    receiptNumber: computeReceiptNumber(tenantId, row.id),
    date: row.date,
    studentId: row.student_id,
    studentName: row.student_name,
    amount: paymentAmount,
    paymentMethod: row.payment_method,
    referenceNumber: row.reference_number,
    appliedToProgramType: row.program_type,
    feeKind: row.fee_kind,
    enrollmentTotalPaid: totalPaid,
    enrollmentOutstandingBalance: outstandingBalance,
    enrollmentCreditBalance: creditBalance,
    adjustments,
    netPaid: netPaidForThisPayment,
  };
}

export interface RunningBalanceEvent {
  // Lets the caller line this timeline back up against the payment,
  // adjustment or write-off row it belongs to.
  eventType: 'payment' | 'adjustment' | 'write_off';
  id: string; // payments.id, payment_adjustments.id or balance_write_offs.id
  // The student's combined (across every enrollment they've ever had)
  // outstanding balance immediately AFTER this event, so it lines up
  // exactly with the Payments page table's own Balance column - computed
  // with balanceService.computeBalance, never a second definition.
  balanceAfter: number;
}

/**
 * Payment history list-table rows, each showing a running balance AFTER it
 * (payments-list-and-history-ux, item 9). The balance at every step is
 * balanceService.computeBalance (the ONE shared formula, docs/ARCHITECTURE.md
 * §67) for each enrollment, summed across every enrollment the student has
 * ever had - so the last event's figure equals the student's own balance.
 *
 * Walks every payment, refund/void and write-off/reversal in the one order of
 * payments (utils/paymentOrder.ts), the same as every list, so the balance
 * beside a payment is the one after the payments listed below it. A refund,
 * void or write-off has the school's day it was made on, but a refund never
 * comes before its own payment (one dated ahead), so what was paid never goes
 * below 0 on the way and the last figure doesn't depend on the order. Each enrollment's total cost is a live snapshot
 * (today's lessons/override), applied uniformly at every step - this is a
 * running total of what was PAID or WRITTEN OFF, not a reconstruction of
 * what was owed at each past moment.
 */
export async function getPaymentHistoryRunningBalance(
  tenantId: string,
  studentId: string
): Promise<Map<string, RunningBalanceEvent>> {
  const byEventId = new Map<string, RunningBalanceEvent>();

  const balances = await loadEnrollmentBalances(tenantId, { studentId });
  if (balances.size === 0) {
    return byEventId;
  }
  const enrollmentIds = [...balances.keys()];
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);

  const paymentsResult = await query(
    `SELECT p.id, p.enrollment_id, p.amount, p.status = 'confirmed' AND ${lessonMoneySql('p.id')} AS counts,
            p.date::text AS day, ${momentTextSql('p.created_at')} AS moment
     FROM payments p
     WHERE p.tenant_id = $1 AND p.enrollment_id = ANY($2::uuid[])`,
    [tenantId, enrollmentIds]
  );
  const adjustmentsResult = await query(
    `SELECT pa.id, pa.amount, p.enrollment_id, p.status = 'confirmed' AND ${lessonMoneySql('p.id')} AS counts,
            GREATEST(p.date::text, ${tenantLocalDateSql('pa.created_at', 3)}) AS day, ${momentTextSql('pa.created_at')} AS moment
     FROM payment_adjustments pa
     JOIN payments p ON p.id = pa.payment_id AND p.tenant_id = pa.tenant_id
     WHERE pa.tenant_id = $1 AND p.enrollment_id = ANY($2::uuid[])`,
    [tenantId, enrollmentIds, timezone]
  );
  const writeOffsResult = await query(
    `SELECT id, enrollment_id, entry_type, amount, ${tenantLocalDateSql('created_at', 3)} AS day, ${momentTextSql('created_at')} AS moment
     FROM balance_write_offs
     WHERE tenant_id = $1 AND enrollment_id = ANY($2::uuid[])`,
    [tenantId, enrollmentIds, timezone]
  );

  type TimelineEvent = InPaymentOrder & {
    eventType: RunningBalanceEvent['eventType'];
    enrollmentId: string;
    paidDelta: number;
    writtenOffDelta: number;
  };

  const timeline: TimelineEvent[] = [
    ...paymentsResult.rows.map((row): TimelineEvent => ({
      eventType: 'payment',
      kind: 0,
      id: row.id,
      day: row.day,
      moment: row.moment,
      enrollmentId: row.enrollment_id,
      // Only a confirmed payment for lessons or a course counts toward a balance.
      paidDelta: row.counts ? Number(row.amount) : 0,
      writtenOffDelta: 0,
    })),
    ...adjustmentsResult.rows.map((row): TimelineEvent => ({
      eventType: 'adjustment',
      kind: 1,
      id: row.id,
      day: row.day,
      moment: row.moment,
      enrollmentId: row.enrollment_id,
      paidDelta: row.counts ? -Number(row.amount) : 0,
      writtenOffDelta: 0,
    })),
    ...writeOffsResult.rows.map((row): TimelineEvent => ({
      eventType: 'write_off',
      kind: 2,
      id: row.id,
      day: row.day,
      moment: row.moment,
      enrollmentId: row.enrollment_id,
      paidDelta: 0,
      writtenOffDelta: row.entry_type === 'write_off' ? Number(row.amount) : -Number(row.amount),
    })),
  ].sort(byPaymentOrder);

  const paidByEnrollment = new Map<string, number>(enrollmentIds.map((id) => [id, 0]));
  const writtenOffByEnrollment = new Map<string, number>(enrollmentIds.map((id) => [id, 0]));

  for (const event of timeline) {
    paidByEnrollment.set(
      event.enrollmentId,
      Math.max(0, (paidByEnrollment.get(event.enrollmentId) ?? 0) + event.paidDelta)
    );
    writtenOffByEnrollment.set(
      event.enrollmentId,
      Math.max(0, (writtenOffByEnrollment.get(event.enrollmentId) ?? 0) + event.writtenOffDelta)
    );

    const then = balancesOf(
      [...balances.values()].map(({ enrollmentId, isExtra, totalCost }) => ({
        id: enrollmentId,
        studentId,
        isExtra,
        totalCost,
        totalPaid: paidByEnrollment.get(enrollmentId) ?? 0,
        writtenOff: writtenOffByEnrollment.get(enrollmentId) ?? 0,
      }))
    );
    let balanceAfter = 0;
    for (const { summary } of then.values()) balanceAfter += summary.outstandingBalance ?? 0;

    byEventId.set(event.id, {
      eventType: event.eventType,
      id: event.id,
      balanceAfter: round2(balanceAfter),
    });
  }

  return byEventId;
}

export interface PaymentExportRow {
  // 'payment' for an original payment row, 'adjustment' for a refund/void
  // line (payments-adjustments) - included in the same export per the
  // task's own instruction, each on its own line, never merged into the
  // payment's row (an adjustment has its own date, reason, and amount
  // that don't fit the payment-row shape without losing information).
  rowType: 'payment' | 'adjustment';
  date: string;
  studentName: string;
  amount: number;
  paymentMethod: string | null;
  status: string;
  reasonCode: string | null;
  referenceNumber: string | null;
  receiptNumber: string;
  // The fee it paid, also on the line of its refund or void; null for lessons or a course.
  feeKind: FeeKind | null;
}

/**
 * Payments within [start, end] (inclusive), for CSV export. Every status
 * is included (not just confirmed) - an export for reconciliation needs
 * to show refunded/pending/failed rows too, not silently drop them.
 *
 * Adjustment (refund/void) lines dated within the SAME range (by the
 * adjustment's own created_at, matching getPaymentPeriodSummary's own
 * "refunded counted by the adjustment's date" rule) are included as
 * their own rows, carrying the ORIGINAL payment's receipt number (an
 * adjustment has no receipt number of its own - it corrects a specific
 * payment, identified by that payment's number) and student name.
 *
 * start and end both null means all time: every payment and adjustment of
 * this tenant, by the same rules without the date conditions.
 */
export async function getPaymentsForExport(
  tenantId: string,
  start: string | null,
  end: string | null
): Promise<PaymentExportRow[]> {
  const allTime = isAllTime(start, end);
  const tenantSettings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(tenantSettings?.timezone);

  // p.date is a plain calendar date (no time component), already
  // tenant-local by construction - cast to ::text so it's never handed
  // to pg's own JS-side Date parser (see getWhoOwesYou's own comment on
  // this exact pattern for the full why).
  const result = await query(
    `SELECT p.id, p.date::text AS date, p.amount, p.payment_method, p.status, p.reference_number,
            s.full_name AS student_name, fee.kind AS fee_kind, ${momentTextSql('p.created_at')} AS moment
     FROM payments p
     ${feeKindJoinSql('p.id')}
     JOIN enrollments e ON e.id = p.enrollment_id
     JOIN students s ON s.id = e.student_id
     WHERE p.tenant_id = $1 ${allTime ? '' : 'AND p.date >= $2 AND p.date <= $3'}`,
    allTime ? [tenantId] : [tenantId, start, end]
  );

  type Placed = { place: InPaymentOrder; line: PaymentExportRow };
  const paymentRows = result.rows.map((row): Placed => ({ place: { day: row.date, moment: row.moment, kind: 0, id: row.id }, line: {
    rowType: 'payment',
    date: row.date,
    studentName: row.student_name,
    amount: round2(parseFloat(row.amount)),
    paymentMethod: row.payment_method,
    status: row.status,
    reasonCode: null,
    referenceNumber: row.reference_number,
    receiptNumber: computeReceiptNumber(tenantId, row.id),
    feeKind: row.fee_kind,
  } }));

  // pa.created_at is a real UTC instant - resolved to the TENANT's own
  // school-local calendar date via tenantLocalDateSql, both for the
  // range filter (start/end are themselves tenant-local date strings)
  // and for the exported date column itself - never a bare
  // created_at::date (answers "what date in UTC") and never a JS-side
  // new Date(...) parse (reads the server process's own local timezone).
  const adjustmentDaySql = tenantLocalDateSql('pa.created_at', 2);
  const adjustmentsResult = await query(
    `SELECT pa.id, pa.payment_id, pa.adjustment_type, pa.amount, pa.reason_code,
            ${adjustmentDaySql} AS created_at_date_local, ${momentTextSql('pa.created_at')} AS moment,
            p.id AS original_payment_id, s.full_name AS student_name, fee.kind AS fee_kind
     FROM payment_adjustments pa
     JOIN payments p ON p.id = pa.payment_id
     ${feeKindJoinSql('p.id')}
     JOIN enrollments e ON e.id = p.enrollment_id
     JOIN students s ON s.id = e.student_id
     WHERE pa.tenant_id = $1
       ${allTime ? '' : `AND ${adjustmentDaySql} >= $3 AND ${adjustmentDaySql} <= $4`}`,
    allTime ? [tenantId, timezone] : [tenantId, timezone, start, end]
  );
  const adjustmentRows = adjustmentsResult.rows.map((row): Placed => ({ place: { day: row.created_at_date_local, moment: row.moment, kind: 1, id: row.id }, line: {
    rowType: 'adjustment',
    date: row.created_at_date_local,
    studentName: row.student_name,
    amount: round2(parseFloat(row.amount)),
    paymentMethod: null,
    status: row.adjustment_type,
    reasonCode: row.reason_code,
    referenceNumber: null,
    receiptNumber: computeReceiptNumber(tenantId, row.original_payment_id),
    feeKind: row.fee_kind,
  } }));

  return [...paymentRows, ...adjustmentRows].sort((a, b) => byPaymentOrder(a.place, b.place)).map(({ line }) => line);
}
