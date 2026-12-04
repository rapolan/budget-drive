/**
 * Balance Service - the ONE place an enrollment's balance is calculated.
 *
 * Balances are derived, never stored. Per enrollment:
 *
 *   total cost  = enrollments.total_cost if set (a quoted package price),
 *                 else the sum of its student-cost-counted lessons
 *                 (utils/lessonCostFilter.ts - cancelled and no_show are
 *                 excluded), else null ("not computable yet", never 0)
 *   net paid    = sum over confirmed payments of
 *                 max(0, payment amount - that payment's refunds/voids)
 *   written off = sum of balance_write_offs write-offs minus reversals
 *   outstanding = max(0, total cost - net paid - written off)
 *   credit      = max(0, net paid - total cost)   (a write-off never creates
 *                 credit - it only forgives money that was owed)
 *
 * Every screen that shows a balance reads it through this file: the
 * student record (enrollmentService.attachProgressAndPayments), the
 * Students and Payments lists (studentService.attachProgress), the
 * Payments period summary, Who owes you, receipts and the payment-history
 * running balance (paymentReportingService), the Record Payment quick
 * amounts (paymentService), the booking payment reminder
 * (paymentStatusService), Close out and the Archive worklist. The SQL
 * inputs come from loadEnrollmentBalanceInputs and the arithmetic from
 * computeBalance - there is no second copy of either.
 * See docs/ARCHITECTURE.md §67.
 */

import { PoolClient } from 'pg';
import { query } from '../config/database';
import { EnrollmentPaymentSummary } from '../types';
import { isStudentCostCountedStatus, STUDENT_COST_SQL_CONDITION } from '../utils/lessonCostFilter';

/** Anything that can run a query: the pool helper or a transaction client. */
export type Queryable = Pick<PoolClient, 'query'>;

/** The pool, shaped like a client, for callers outside a transaction. */
export const poolQueryable: Queryable = { query: query as unknown as PoolClient['query'] };

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Postgres numeric arrives as a string; null stays null. */
function toNumberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Total cost, priority order: the override, else the sum of cost-counted
 * lesson costs when at least one such lesson exists, else null.
 */
export function deriveTotalCost(
  totalCostOverride: number | string | null | undefined,
  costCountedLessonSum: number,
  costCountedLessonCount: number
): number | null {
  const override = toNumberOrNull(totalCostOverride);
  if (override !== null) return round2(override);
  return costCountedLessonCount > 0 ? round2(costCountedLessonSum) : null;
}

/** The balance formula. Pure, no I/O. */
export function computeBalance(input: {
  totalCost: number | null;
  totalPaid: number;
  writtenOff: number;
}): EnrollmentPaymentSummary {
  const totalPaid = round2(input.totalPaid);
  const writtenOff = round2(Math.max(0, input.writtenOff));

  if (input.totalCost === null) {
    return { totalPaid, outstandingBalance: null, paymentStatus: 'unknown', creditBalance: null, writtenOff };
  }

  const totalCost = round2(input.totalCost);
  const outstandingBalance = round2(Math.max(0, totalCost - totalPaid - writtenOff));
  const creditBalance = round2(Math.max(0, totalPaid - totalCost));

  let paymentStatus: EnrollmentPaymentSummary['paymentStatus'] = 'unpaid';
  if (outstandingBalance === 0 && writtenOff > 0) {
    // Nothing left to collect because the rest was forgiven.
    paymentStatus = 'written_off';
  } else if (outstandingBalance === 0 && totalPaid > 0) {
    paymentStatus = 'paid';
  } else if (totalPaid > 0 && outstandingBalance > 0) {
    paymentStatus = 'partial';
  }

  return { totalPaid, outstandingBalance, paymentStatus, creditBalance, writtenOff };
}

/**
 * Same formula, from an enrollment and its lessons (the form the student
 * record and Students list already have loaded for progress).
 */
export function computePaymentSummary(
  enrollment: { totalCost: number | string | null | undefined },
  lessons: { status: string; cost: number | string }[],
  totalPaid: number,
  writtenOff: number
): EnrollmentPaymentSummary {
  const counted = lessons.filter((l) => isStudentCostCountedStatus(l.status));
  const sum = counted.reduce((acc, l) => acc + Number(l.cost), 0);
  return computeBalance({
    totalCost: deriveTotalCost(enrollment.totalCost, sum, counted.length),
    totalPaid,
    writtenOff,
  });
}

/**
 * A combined summary across several enrollments of one student (BTW + DE
 * on the Students and Payments lists). Never recomputes a balance - only
 * sums already-computed ones. 'unknown'/null only when NO enrollment has a
 * computable cost.
 */
export function combinePaymentSummaries(
  summaries: (EnrollmentPaymentSummary | null | undefined)[]
): EnrollmentPaymentSummary | undefined {
  const present = summaries.filter((s): s is EnrollmentPaymentSummary => !!s);
  if (present.length === 0) return undefined;

  const totalPaid = round2(present.reduce((acc, s) => acc + s.totalPaid, 0));
  const writtenOff = round2(present.reduce((acc, s) => acc + (s.writtenOff ?? 0), 0));
  const computable = present.filter((s) => s.outstandingBalance !== null);
  if (computable.length === 0) {
    return { totalPaid, outstandingBalance: null, paymentStatus: 'unknown', creditBalance: null, writtenOff };
  }

  const outstandingBalance = round2(computable.reduce((acc, s) => acc + (s.outstandingBalance ?? 0), 0));
  const creditBalance = round2(computable.reduce((acc, s) => acc + (s.creditBalance ?? 0), 0));

  let paymentStatus: EnrollmentPaymentSummary['paymentStatus'] = 'unpaid';
  if (outstandingBalance === 0 && writtenOff > 0) {
    paymentStatus = 'written_off';
  } else if (outstandingBalance === 0 && totalPaid > 0) {
    paymentStatus = 'paid';
  } else if (totalPaid > 0 && outstandingBalance > 0) {
    paymentStatus = 'partial';
  }

  return { totalPaid, outstandingBalance, paymentStatus, creditBalance, writtenOff };
}

export interface EnrollmentBalance {
  enrollmentId: string;
  studentId: string;
  programType: 'driver_training' | 'driver_education';
  /** The derived total cost (null = not computable yet). */
  totalCost: number | null;
  summary: EnrollmentPaymentSummary;
}

export type BalanceScope =
  | { enrollmentIds: string[] }
  | { studentId: string }
  | { studentIds: string[] }
  /** Every enrollment of every student still in the working lists. */
  | { notArchived: true };

/**
 * The SQL inputs for computeBalance, per enrollment, tenant-scoped on every
 * table it reads. Pass a transaction client to read inside a transaction
 * (Close out does, with the enrollment rows locked).
 *
 * options.excludeLessonIds: lessons to leave out of the cost, as though
 * already cancelled. Close out uses it to show and check the balance as it
 * will stand AFTER it cancels the student's future lessons - a scheduled
 * lesson counts toward cost until it is cancelled, so without this the
 * dialog would ask to keep owed (or write off) money for lessons it is
 * about to cancel. Same formula, same query - only the lesson set differs.
 */
export async function loadEnrollmentBalances(
  tenantId: string,
  scope: BalanceScope,
  db: Queryable = poolQueryable,
  options: { excludeLessonIds?: string[] } = {}
): Promise<Map<string, EnrollmentBalance>> {
  const params: unknown[] = [tenantId];
  let scopeSql: string;
  if ('enrollmentIds' in scope) {
    if (scope.enrollmentIds.length === 0) return new Map();
    params.push(scope.enrollmentIds);
    scopeSql = 'AND e.id = ANY($2::uuid[])';
  } else if ('studentId' in scope) {
    params.push(scope.studentId);
    scopeSql = 'AND e.student_id = $2';
  } else if ('studentIds' in scope) {
    if (scope.studentIds.length === 0) return new Map();
    params.push(scope.studentIds);
    scopeSql = 'AND e.student_id = ANY($2::uuid[])';
  } else {
    scopeSql = 'AND s.archived_at IS NULL';
  }

  let excludeSql = '';
  if (options.excludeLessonIds && options.excludeLessonIds.length > 0) {
    params.push(options.excludeLessonIds);
    excludeSql = `AND NOT (id = ANY($${params.length}::uuid[]))`;
  }

  const result = await db.query(
    `SELECT e.id AS enrollment_id, e.student_id, e.program_type, e.total_cost AS total_cost_override,
            COALESCE(lt.lesson_cost_sum, 0) AS lesson_cost_sum,
            COALESCE(lt.lesson_count, 0) AS lesson_count,
            COALESCE(pt.total_paid, 0) AS total_paid,
            COALESCE(wt.written_off, 0) AS written_off
     FROM enrollments e
     JOIN students s ON s.id = e.student_id AND s.tenant_id = e.tenant_id
     LEFT JOIN (
       SELECT enrollment_id, SUM(cost) AS lesson_cost_sum, COUNT(*) AS lesson_count
       FROM lessons
       WHERE tenant_id = $1 AND ${STUDENT_COST_SQL_CONDITION} ${excludeSql}
       GROUP BY enrollment_id
     ) lt ON lt.enrollment_id = e.id
     LEFT JOIN (
       SELECT p.enrollment_id, SUM(GREATEST(0, p.amount - COALESCE(adj.total_adjusted, 0))) AS total_paid
       FROM payments p
       LEFT JOIN (
         SELECT payment_id, SUM(amount) AS total_adjusted
         FROM payment_adjustments
         WHERE tenant_id = $1
         GROUP BY payment_id
       ) adj ON adj.payment_id = p.id
       WHERE p.tenant_id = $1 AND p.status = 'confirmed'
       GROUP BY p.enrollment_id
     ) pt ON pt.enrollment_id = e.id
     LEFT JOIN (
       SELECT enrollment_id,
              SUM(CASE WHEN entry_type = 'write_off' THEN amount ELSE -amount END) AS written_off
       FROM balance_write_offs
       WHERE tenant_id = $1
       GROUP BY enrollment_id
     ) wt ON wt.enrollment_id = e.id
     WHERE e.tenant_id = $1 ${scopeSql}`,
    params
  );

  const map = new Map<string, EnrollmentBalance>();
  for (const row of result.rows) {
    const totalCost = deriveTotalCost(row.total_cost_override, Number(row.lesson_cost_sum), Number(row.lesson_count));
    const summary = computeBalance({
      totalCost,
      totalPaid: Number(row.total_paid),
      writtenOff: Number(row.written_off),
    });
    map.set(row.enrollment_id, {
      enrollmentId: row.enrollment_id,
      studentId: row.student_id,
      programType: row.program_type,
      totalCost,
      summary,
    });
  }
  return map;
}

/** One student's total outstanding across every enrollment they have. */
export function totalOutstanding(balances: Iterable<EnrollmentBalance>): number {
  let total = 0;
  for (const b of balances) total += b.summary.outstandingBalance ?? 0;
  return round2(total);
}
