/**
 * Payment Status Service (payment-reminder-only)
 *
 * Booking a lesson is NEVER blocked by payment (the owner's real
 * workflow: payment is collected around the first lesson and recorded
 * afterward). This file is purely informational - it answers "do this
 * enrollment's payments currently cover a lesson of this cost?" so
 * SmartBookingForm can show a "Payment needed" reminder with a Record
 * payment button before submit. Nothing here can refuse a booking; there
 * is no row lock, no transaction, and no 409 anywhere in this file.
 *
 * This replaces the former "require payment before booking" BLOCKING
 * feature (tenant_settings.require_payment_before_booking, migration 008)
 * - that setting's toggle, its Settings-page preview report, and the
 * create-path 409 PAYMENT_REQUIRED rejection are all removed. The
 * database column itself is left in place and unused (see
 * docs/ARCHITECTURE.md) - append-only migrations never get edited to
 * drop a column, and there was never a reason to force one just because
 * a feature built on top of it changed shape.
 *
 * covered = net paid on the enrollment (confirmed payments minus
 *           adjustments/refunds/voids, via the SAME SQL
 *           enrollmentService.ts's attachProgressAndPayments already uses
 *           - not a second definition of "paid")
 *           minus the cost of the enrollment's STUDENT-COST-COUNTED
 *           lessons (see utils/lessonCostFilter.ts - excludes both
 *           'cancelled' and 'no_show')
 *           >= the lesson's own cost.
 *
 * Deliberately reuses enrollmentService.ts's exported computePaymentSummary
 * (same totalPaid-minus-totalCost math that already drives the "Credit on
 * account"/outstanding-balance figures everywhere else in this app) rather
 * than inventing a second "credit" calculation - computePaymentSummary
 * already returns `creditBalance = max(0, totalPaid - totalCost)` for
 * exactly this purpose; this service only adds "is that credit >= the cost
 * of the lesson being booked."
 *
 * What this NEVER reads: fee_flags. Cancellation/no-show fees are a
 * notice only, collected by the instructor in cash, never a payment or a
 * school-side credit - see feeFlagService.ts's own doc comment ("this
 * never touches payments/payment_adjustments"). A 'no_show' lesson's own
 * `cost` is excluded from the enrollment's cost sum below, the same as a
 * cancelled lesson's - a deliberate owner decision: the student already
 * paid for the no-show lesson, so its cost returns to their credit and
 * they can rebook without paying again. The no-show FEE (a separate cash
 * matter between student and instructor, tracked in fee_flags) is never
 * read here either way - this service never imports or queries fee_flags
 * at all.
 */

import { query } from '../config/database';
import { computePaymentSummary } from './enrollmentService';

export interface PaymentStatusResult {
  // Whether the enrollment's current credit covers a lesson of the given
  // cost. Purely informational - the caller decides what (if anything) to
  // show; nothing in this file can refuse a booking.
  covered: boolean;
  // A payment arrangement means "don't bother the family about this" -
  // surfaced so callers can show the blue "Payment arrangement on file"
  // note instead of a "Payment needed" reminder, even when covered is
  // false.
  hasPaymentArrangement: boolean;
}

/**
 * The actual credit computation, given an enrollment row and the lessons
 * already booked against it. Pure (no I/O) so it can be unit tested
 * directly against constructed fixtures.
 */
export function evaluatePaymentStatus(
  enrollment: { totalCost: number | null; paymentArrangementSetAt: Date | string | null },
  existingLessons: { status: 'scheduled' | 'completed' | 'cancelled' | 'no_show'; cost: number }[],
  netPaid: number,
  lessonCost: number
): PaymentStatusResult {
  if (enrollment.paymentArrangementSetAt) {
    return { covered: true, hasPaymentArrangement: true };
  }

  const summary = computePaymentSummary(
    { totalCost: enrollment.totalCost },
    existingLessons,
    netPaid
  );

  // computePaymentSummary returns a null creditBalance when totalCost
  // itself isn't computable (no override AND no non-cancelled lessons yet
  // to derive one from) - a brand-new enrollment's very first lesson.
  // Conservative fallback: treat it as covered only when something has
  // actually been paid (nothing at all on file to extend credit for
  // otherwise). This is informational only either way - a student with
  // no payment and no lessons yet simply sees the reminder, never a
  // blocked booking.
  if (summary.creditBalance === null) {
    return { covered: netPaid > 0, hasPaymentArrangement: false };
  }

  return { covered: summary.creditBalance >= lessonCost, hasPaymentArrangement: false };
}

/**
 * Fetches the enrollment + its existing lessons + net paid, then runs
 * evaluatePaymentStatus. Read-only, informational - used by the GET
 * payment-status endpoint (SmartBookingForm's pre-submit reminder banner).
 */
export async function checkPaymentStatus(
  tenantId: string,
  enrollmentId: string,
  lessonCost: number
): Promise<PaymentStatusResult> {
  const enrollmentResult = await query(
    `SELECT total_cost, payment_arrangement_set_at FROM enrollments WHERE id = $1 AND tenant_id = $2`,
    [enrollmentId, tenantId]
  );
  if (enrollmentResult.rows.length === 0) {
    throw new Error('Enrollment not found');
  }
  const enrollmentRow = enrollmentResult.rows[0];

  const lessonsResult = await query(
    `SELECT status, cost FROM lessons WHERE tenant_id = $1 AND enrollment_id = $2`,
    [tenantId, enrollmentId]
  );
  const lessons = lessonsResult.rows.map((row) => ({
    status: row.status as 'scheduled' | 'completed' | 'cancelled' | 'no_show',
    cost: parseFloat(row.cost as string),
  }));

  // Same net-paid SQL as enrollmentService.ts's attachProgressAndPayments -
  // a confirmed payment's own amount minus the sum of its append-only
  // adjustments (refund/void), floored at 0 per payment, summed across the
  // enrollment.
  const paidResult = await query(
    `SELECT COALESCE(SUM(net_paid), 0) AS total_paid
     FROM (
       SELECT GREATEST(0, p.amount - COALESCE(adj.total_adjusted, 0)) AS net_paid
       FROM payments p
       LEFT JOIN (
         SELECT payment_id, SUM(amount) AS total_adjusted
         FROM payment_adjustments
         GROUP BY payment_id
       ) adj ON adj.payment_id = p.id
       WHERE p.tenant_id = $1 AND p.enrollment_id = $2 AND p.status = 'confirmed'
     ) net_payments`,
    [tenantId, enrollmentId]
  );
  const netPaid = parseFloat(paidResult.rows[0].total_paid as string);

  return evaluatePaymentStatus(
    { totalCost: enrollmentRow.total_cost === null ? null : parseFloat(enrollmentRow.total_cost), paymentArrangementSetAt: enrollmentRow.payment_arrangement_set_at },
    lessons,
    netPaid,
    lessonCost
  );
}
