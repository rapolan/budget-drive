/**
 * Balance Service - the ONE place an enrollment's balance is calculated.
 *
 * Balances are derived, never stored. Per enrollment:
 *
 *   total cost  = enrollments.total_cost if set (a quoted package price),
 *                 else the sum of its student-cost-counted lessons
 *                 (utils/lessonCostFilter.ts - cancelled and no_show are
 *                 excluded), else null ("not computable yet", never 0)
 *   net paid    = sum over confirmed payments for lessons or a course of
 *                 max(0, payment amount - that payment's refunds/voids)
 *                 (a fee's payment is not one: feePaymentsSql)
 *   written off = sum of balance_write_offs write-offs minus reversals
 *   outstanding = max(0, total cost - net paid - written off)
 *   credit      = max(0, net paid - total cost)   (a write-off never creates
 *                 credit - it only forgives money that was owed)
 *
 * After a drop, unknown cost counts as $0 (costUnknownCountsAsZero): once a
 * student has NO active enrollment, a withdrawn, not-completed enrollment
 * whose cost would be "not computable" (no total_cost, no cost-counted
 * lesson - e.g. paid up front, then dropped before the first lesson, so the
 * drop cancelled every lesson) costs $0, so everything paid on it is
 * credit. Active and completed enrollments keep "unknown" exactly as
 * before. An unknown balance never counts as settled for archiving
 * (archiveMoneyBlocker).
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
import { feeKindSql, UNPAID_AFTER_VOID } from '../utils/feeKind';
import { isStudentCostCountedStatus, STUDENT_COST_SQL_CONDITION } from '../utils/lessonCostFilter';

/** Anything that can run a query: the pool helper or a transaction client. */
export type Queryable = Pick<PoolClient, 'query'>;

/** The pool, shaped like a client, for callers outside a transaction. */
export const poolQueryable: Queryable = { query: query as unknown as PoolClient['query'] };

/**
 * THE rule for a fee's payment (docs/ARCHITECTURE.md §67): a no-show or
 * late-cancellation fee is in no program's cost, so its payment is not lesson
 * money and counts in no balance. It stays money the school received.
 *
 * A payment is a fee's when the fee points at it (fee_flags.paid_payment_id),
 * when the fee pointed at it until it was voided (the line of that void in
 * audit_log, which nobody can change or delete: services/feeAfterVoid.ts), or when
 * it corrects one that is. Never by payments.payment_type: anyone who records a
 * payment can choose that.
 *
 * A subquery with one row for each such payment, `id` and the fee's `kind`;
 * tenantParam is the number of the tenant's parameter.
 */
export const feePaymentsSql = (tenantParam = 1): string => `(
  WITH RECURSIVE fee_payments(id, kind) AS (
    SELECT ff.paid_payment_id, ${feeKindSql('ff.reason')}
      FROM fee_flags ff WHERE ff.tenant_id = $${tenantParam} AND ff.paid_payment_id IS NOT NULL
    UNION
    SELECT (line.old_value->>'paidPaymentId')::uuid, ${feeKindSql('ff.reason')}
      FROM audit_log line JOIN fee_flags ff ON ff.id = line.subject_id AND ff.tenant_id = line.tenant_id
     WHERE line.tenant_id = $${tenantParam} AND line.subject_type = 'fee_flag' AND line.action = '${UNPAID_AFTER_VOID}'
    UNION
    SELECT corrected.id, fee.kind
      FROM payments corrected JOIN fee_payments fee ON corrected.corrects_payment_id = fee.id
     WHERE corrected.tenant_id = $${tenantParam}
  )
  SELECT id, MIN(kind) AS kind FROM fee_payments GROUP BY id)`;

/** Only the payments for lessons or a course: what every balance counts. */
export const lessonMoneySql = (paymentId: string, tenantParam = 1): string =>
  `${paymentId} NOT IN (SELECT fees.id FROM ${feePaymentsSql(tenantParam)} fees)`;

/** For a list: `fee.kind` is what the fee was for, or null for a payment for lessons or a course. */
export const feeKindJoinSql = (paymentId: string, tenantParam = 1): string =>
  `LEFT JOIN ${feePaymentsSql(tenantParam)} fee ON fee.id = ${paymentId}`;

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
  /** Credit taken from another program (+) or given to one (-): balancesOf, extra lessons only (§135). */
  creditShared?: number;
}): EnrollmentPaymentSummary {
  const shared = input.creditShared ?? 0;
  const totalPaid = round2(input.totalPaid);
  const writtenOff = round2(Math.max(0, input.writtenOff));

  if (input.totalCost === null) {
    return { totalPaid, outstandingBalance: null, paymentStatus: 'unknown', creditBalance: null, writtenOff };
  }

  const totalCost = round2(input.totalCost);
  const outstandingBalance = round2(Math.max(0, totalCost - totalPaid - writtenOff - Math.max(0, shared)));
  const creditBalance = round2(Math.max(0, totalPaid - totalCost + Math.min(0, shared)));

  let paymentStatus: EnrollmentPaymentSummary['paymentStatus'] = 'unpaid';
  if (outstandingBalance === 0 && writtenOff > 0) {
    // Nothing left to collect because the rest was forgiven.
    paymentStatus = 'written_off';
  } else if (outstandingBalance === 0 && totalPaid + shared > 0) {
    paymentStatus = 'paid';
  } else if (totalPaid + shared > 0 && outstandingBalance > 0) {
    paymentStatus = 'partial';
  }

  return { totalPaid, outstandingBalance, paymentStatus, creditBalance, writtenOff };
}

/** One program's three sums, for balancesOf. */
export interface ProgramMoney {
  id: string;
  studentId: string;
  isExtra: boolean;
  totalCost: number | null;
  totalPaid: number;
  writtenOff: number;
}

/**
 * computeBalance for the programs of any number of students. Each program stands
 * by itself, except for extra lessons (§135): credit of the student's other
 * programs pays for them first, and what was paid too much on them counts for the
 * others. No payment moves: only the two balances read lower, by the same amount,
 * so a dollar is never both credit and owed. Between two ordinary programs
 * nothing is shared, as always. `programs` must have all of a student's programs
 * when one of them is extra; the order decides who gives first.
 */
export function balancesOf(programs: ProgramMoney[]): Map<string, { summary: EnrollmentPaymentSummary; creditShared: number }> {
  const result = new Map(programs.map((p) => [p.id, { summary: computeBalance(p), creditShared: 0 }]));
  for (const studentId of new Set(programs.filter((p) => p.isExtra).map((p) => p.studentId))) {
    const theirs = programs.filter((p) => p.studentId === studentId);
    const share = (owing: ProgramMoney[], giving: ProgramMoney[]) => {
      for (const to of owing) {
        for (const from of giving) {
          const [needs, has] = [result.get(to.id)!, result.get(from.id)!];
          const amount = Math.min(needs.summary.outstandingBalance ?? 0, has.summary.creditBalance ?? 0);
          if (to.id === from.id || amount <= 0) continue;
          for (const [program, moved] of [[to, amount], [from, -amount]] as const) {
            const creditShared = round2(result.get(program.id)!.creditShared + moved);
            result.set(program.id, { summary: computeBalance({ ...program, creditShared }), creditShared });
          }
        }
      }
    };
    const extra = theirs.filter((p) => p.isExtra);
    share(extra, theirs);
    share(theirs.filter((p) => !p.isExtra), extra);
  }
  return result;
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

/**
 * THE "after a drop, unknown cost counts as $0" rule (docs/ARCHITECTURE.md
 * §67): only for a withdrawn, not-completed enrollment of a student with no
 * active enrollment. Everything else keeps an unknown cost unknown.
 */
export function costUnknownCountsAsZero(facts: {
  status: string;
  completed: boolean;
  studentHasActive: boolean;
}): boolean {
  return facts.status === 'withdrawn' && !facts.completed && !facts.studentHasActive;
}

export interface EnrollmentBalance {
  enrollmentId: string;
  studentId: string;
  programType: 'driver_training' | 'driver_education';
  /**
   * The derived total cost (null = not computable yet). $0 when the cost
   * was unknown and costUnknownCountsAsZero applies.
   */
  totalCost: number | null;
  /** Extra lessons after finishing (§135). */
  isExtra: boolean;
  /** Credit from another program in this summary (+), or given to one (-): balancesOf. 0 for everybody without extra lessons. */
  creditShared: number;
  summary: EnrollmentPaymentSummary;
}

/** A student's money across every enrollment, from the shared balances. */
export interface StudentMoney {
  owed: number;
  credit: number;
  // Some enrollment's balance can't be worked out (cost unknown).
  unknown: boolean;
}

export function studentMoney(balances: Iterable<EnrollmentBalance>): StudentMoney {
  return studentMoneyFromSummaries([...balances].map((b) => b.summary));
}

/**
 * The same sum from per-enrollment summaries already computed by
 * loadEnrollmentBalances (the student record has them attached to its
 * enrollments) - never recomputes a balance, only adds them up.
 */
export function studentMoneyFromSummaries(summaries: (EnrollmentPaymentSummary | null | undefined)[]): StudentMoney {
  let owed = 0;
  let credit = 0;
  let unknown = false;
  for (const s of summaries) {
    if (!s) continue;
    if (s.outstandingBalance === null) {
      unknown = true;
      continue;
    }
    owed += s.outstandingBalance;
    credit += s.creditBalance ?? 0;
  }
  return { owed: round2(owed), credit: round2(credit), unknown };
}

/** studentMoney per student, for a list. */
export function studentMoneyByStudent(balances: Iterable<EnrollmentBalance>): Map<string, StudentMoney> {
  const grouped = new Map<string, EnrollmentBalance[]>();
  for (const b of balances) {
    const list = grouped.get(b.studentId) ?? [];
    list.push(b);
    grouped.set(b.studentId, list);
  }
  const map = new Map<string, StudentMoney>();
  for (const [studentId, list] of grouped) map.set(studentId, studentMoney(list));
  return map;
}

export const STUDENT_STILL_OWES_CODE = 'STUDENT_STILL_OWES';
export const STUDENT_HAS_CREDIT_CODE = 'STUDENT_HAS_CREDIT';
export const BALANCE_UNKNOWN_CODE = 'BALANCE_UNKNOWN';

/**
 * THE archive money rule, for every student (Ready to Archive and every
 * manual archive): nothing owed, no credit held, and a balance that can be
 * worked out. Returns why not, or null when settled.
 */
export function archiveMoneyBlocker(money: StudentMoney): { code: string; message: string } | null {
  if (money.owed > 0) {
    return {
      code: STUDENT_STILL_OWES_CODE,
      message: `Still owes $${money.owed.toFixed(2)}: record a payment or write it off first.`,
    };
  }
  if (money.credit > 0) {
    return {
      code: STUDENT_HAS_CREDIT_CODE,
      message: `You owe them $${money.credit.toFixed(2)} credit: refund it first.`,
    };
  }
  if (money.unknown) {
    return {
      code: BALANCE_UNKNOWN_CODE,
      message: 'Balance unknown: check the enrollment cost.',
    };
  }
  return null;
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
 *
 * options.asDroppedStudentId: read that student as though the drop had
 * already run - their active, not-completed enrollments count as withdrawn
 * and they have no active enrollment - so costUnknownCountsAsZero applies
 * exactly as it will right after the drop. Drop student uses it (with
 * excludeLessonIds) for the dialog's money line and its re-check.
 */
export async function loadEnrollmentBalances(
  tenantId: string,
  scope: BalanceScope,
  db: Queryable = poolQueryable,
  options: { excludeLessonIds?: string[]; asDroppedStudentId?: string } = {}
): Promise<Map<string, EnrollmentBalance>> {
  const params: unknown[] = [tenantId];
  let scopeSql: string;
  if ('enrollmentIds' in scope) {
    if (scope.enrollmentIds.length === 0) return new Map();
    params.push(scope.enrollmentIds);
    // With extra lessons a balance depends on the student's other programs too (balancesOf).
    scopeSql = `AND (e.id = ANY($2::uuid[]) OR e.student_id IN (
       SELECT x.student_id FROM enrollments x
        WHERE x.tenant_id = $1 AND x.is_extra
          AND x.student_id IN (SELECT a.student_id FROM enrollments a WHERE a.tenant_id = $1 AND a.id = ANY($2::uuid[]))))`;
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
            e.status, e.completed, e.is_extra,
            EXISTS (SELECT 1 FROM enrollments ae
                    WHERE ae.tenant_id = e.tenant_id AND ae.student_id = e.student_id
                      AND ae.status = 'active') AS student_has_active,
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
       WHERE p.tenant_id = $1 AND p.status = 'confirmed' AND ${lessonMoneySql('p.id')}
       GROUP BY p.enrollment_id
     ) pt ON pt.enrollment_id = e.id
     LEFT JOIN (
       SELECT enrollment_id,
              SUM(CASE WHEN entry_type = 'write_off' THEN amount ELSE -amount END) AS written_off
       FROM balance_write_offs
       WHERE tenant_id = $1
       GROUP BY enrollment_id
     ) wt ON wt.enrollment_id = e.id
     WHERE e.tenant_id = $1 ${scopeSql}
     ORDER BY e.created_at, e.id`,
    params
  );

  const programs = result.rows.map((row) => {
    const completed = row.completed === true;
    const asDropped = options.asDroppedStudentId !== undefined && row.student_id === options.asDroppedStudentId;
    const status = asDropped && row.status === 'active' && !completed ? 'withdrawn' : row.status;
    const studentHasActive = asDropped ? false : row.student_has_active === true;
    let totalCost = deriveTotalCost(row.total_cost_override, Number(row.lesson_cost_sum), Number(row.lesson_count));
    const isExtra = row.is_extra === true;
    // Extra lessons cost what their lessons cost: with every one cancelled, nothing.
    if (totalCost === null && (isExtra || costUnknownCountsAsZero({ status, completed, studentHasActive }))) {
      totalCost = 0;
    }
    return {
      id: row.enrollment_id as string,
      studentId: row.student_id as string,
      programType: row.program_type as EnrollmentBalance['programType'],
      isExtra,
      totalCost,
      totalPaid: Number(row.total_paid),
      writtenOff: Number(row.written_off),
    };
  });
  const balances = balancesOf(programs);
  const asked = 'enrollmentIds' in scope ? new Set(scope.enrollmentIds) : null;
  return new Map(
    programs
      .filter((p) => !asked || asked.has(p.id))
      .map(({ id, studentId, programType, isExtra, totalCost }) => [id, { enrollmentId: id, studentId, programType, isExtra, totalCost, ...balances.get(id)! }])
  );
}

/** One student's total outstanding across every enrollment they have. */
export function totalOutstanding(balances: Iterable<EnrollmentBalance>): number {
  let total = 0;
  for (const b of balances) total += b.summary.outstandingBalance ?? 0;
  return round2(total);
}
