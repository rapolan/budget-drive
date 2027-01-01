/**
 * Payment Status Service (payment-reminder-only)
 *
 * Booking a lesson is NEVER blocked by payment (the owner's real
 * workflow: payment is collected around the first lesson and recorded
 * afterward). This file is purely informational - it answers "do this
 * enrollment's payments currently cover a lesson of this cost?" and what
 * the lesson costs and leaves owed, so SmartBookingForm can take the payment
 * while booking (§127). Nothing here can refuse a booking; there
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
 *           >= the lesson's own price, after the driver education discount
 *           (§127; it was compared with the price before it).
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
import { balancesOf, computeBalance, computePaymentSummary, loadEnrollmentBalances, poolQueryable, round2, type ProgramMoney } from './balanceService';
import { priceOfNewLesson } from './lessonPrice';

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

/** What the booking form shows (docs/ARCHITECTURE.md §127). It never works out a number itself. */
export interface LessonPaymentNumbers extends PaymentStatusResult {
  /** What the lesson will really cost, after the driver education discount. */
  price: number;
  /** The discount taken off; 0 for none. */
  discount: number;
  /** Credit on this program now. */
  credit: number;
  /** What is owed on this program once the lesson is booked. */
  owedAfter: number;
  /** The smaller of price and owedAfter. */
  dueForLesson: number;
  /** What is paid above this stays as credit. More than owedAfter only after a write-off, which never makes credit (§67). */
  creditAbove: number;
}

/**
 * For several lessons booked at once (§128). `price` and `discount` stay those of
 * one lesson; owedAfter, dueForLesson, creditAbove and covered are for all of them.
 */
export interface SeveralPaymentNumbers extends LessonPaymentNumbers {
  count: number;
  /** What would be due if only the first of them were booked. */
  dueForFirst: number;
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
  lessonCost: number,
  // Net written off (balance_write_offs). It lowers what is owed but never
  // adds credit, so it can't make a new lesson "covered" - passed through
  // so this stays the shared formula (balanceService.computeBalance).
  writtenOff = 0
): PaymentStatusResult {
  if (enrollment.paymentArrangementSetAt) {
    return { covered: true, hasPaymentArrangement: true };
  }

  const summary = computePaymentSummary(
    { totalCost: enrollment.totalCost },
    existingLessons,
    netPaid,
    writtenOff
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
 * evaluatePaymentStatus with the price the lesson will really have, and the
 * same balance formula with this lesson added. Read-only, informational -
 * used by the GET payment-status endpoint (SmartBookingForm's payment part).
 */
export async function checkPaymentStatus(
  tenantId: string,
  enrollmentId: string,
  lessonCost: number,
  count?: number
): Promise<LessonPaymentNumbers | SeveralPaymentNumbers> {
  const enrollmentResult = await query(
    `SELECT student_id, total_cost, payment_arrangement_set_at, program_type, completed, is_extra,
            EXISTS (SELECT 1 FROM enrollments x WHERE x.student_id = enrollments.student_id AND x.tenant_id = $2 AND x.is_extra) AS has_extra
       FROM enrollments WHERE id = $1 AND tenant_id = $2`,
    [enrollmentId, tenantId]
  );
  if (enrollmentResult.rows.length === 0) {
    throw new Error('Enrollment not found');
  }
  const enrollmentRow = enrollmentResult.rows[0];
  // Finished behind the wheel, and not one of extra lessons: the booking will make those (§135).
  const startsExtra = enrollmentRow.program_type === 'driver_training' && enrollmentRow.completed === true && !enrollmentRow.is_extra;
  if (startsExtra || enrollmentRow.has_extra) {
    return statusWithExtra(tenantId, enrollmentId, { ...enrollmentRow, startsExtra }, lessonCost, count);
  }

  const lessonsResult = await query(
    `SELECT status, cost FROM lessons WHERE tenant_id = $1 AND enrollment_id = $2`,
    [tenantId, enrollmentId]
  );
  const lessons = lessonsResult.rows.map((row) => ({
    status: row.status as 'scheduled' | 'completed' | 'cancelled' | 'no_show',
    cost: parseFloat(row.cost as string),
  }));

  // Net paid and written off from the ONE shared balance calculation
  // (balanceService.ts, docs/ARCHITECTURE.md §67).
  const balance = (await loadEnrollmentBalances(tenantId, { enrollmentIds: [enrollmentId] })).get(enrollmentId);
  const netPaid = balance?.summary.totalPaid ?? 0;
  const writtenOff = balance?.summary.writtenOff ?? 0;

  const lessonPrice = await priceOfNewLesson(tenantId, enrollmentRow.student_id, lessonCost, poolQueryable);
  const price = round2(lessonPrice.price);
  const totalCost = enrollmentRow.total_cost === null ? null : parseFloat(enrollmentRow.total_cost);
  // Nothing booked yet and no total price: the cost is unknown, so until this
  // lesson is booked everything paid is credit.
  const credit = (totalCost === null && balance?.summary.creditBalance === null
    ? computeBalance({ totalCost: 0, totalPaid: netPaid, writtenOff }).creditBalance
    : balance?.summary.creditBalance) ?? 0;
  const these = Array.from({ length: count ?? 1 }, () => ({ status: 'scheduled', cost: price }));
  const booked = [...lessons, ...these];
  const owedWith = (all: typeof booked) => computePaymentSummary({ totalCost }, all, netPaid, writtenOff).outstandingBalance ?? 0;
  const owedAfter = owedWith(booked);
  // Rounded to cents, like every other balance.
  const priceOfThese = round2(price * these.length);

  return {
    ...evaluatePaymentStatus({ totalCost, paymentArrangementSetAt: enrollmentRow.payment_arrangement_set_at }, lessons, netPaid, priceOfThese, writtenOff),
    price,
    discount: round2(lessonPrice.discount ?? 0),
    credit,
    owedAfter,
    dueForLesson: Math.min(priceOfThese, owedAfter),
    creditAbove: computePaymentSummary({ totalCost }, booked, netPaid, 0).outstandingBalance ?? 0,
    ...(count !== undefined && { count, dueForFirst: Math.min(price, owedWith([...lessons, these[0]])) }),
  };
}

/**
 * The same numbers for a student with extra lessons (§135). `enrollmentId` is the
 * program the lessons go to, or the finished one when the booking will make a new
 * one for them (startsExtra). Credit of the student's other programs pays for extra
 * lessons (balanceService.balancesOf), so all of them are read.
 */
async function statusWithExtra(
  tenantId: string,
  enrollmentId: string,
  row: { student_id: string; total_cost: string | null; startsExtra: boolean; payment_arrangement_set_at: Date | string | null },
  lessonCost: number,
  count: number | undefined
): Promise<LessonPaymentNumbers | SeveralPaymentNumbers> {
  const now: ProgramMoney[] = [...(await loadEnrollmentBalances(tenantId, { studentId: row.student_id })).values()].map(
    ({ enrollmentId: id, studentId, isExtra, totalCost, summary }) => ({
      id, studentId, isExtra, totalCost, totalPaid: summary.totalPaid, writtenOff: summary.writtenOff,
    })
  );
  const these: ProgramMoney = (row.startsExtra ? undefined : now.find((p) => p.id === enrollmentId)) ?? {
    id: 'new', studentId: row.student_id, isExtra: true, totalCost: 0, totalPaid: 0, writtenOff: 0,
  };
  const others = now.filter((p) => p !== these);
  const owedWith = (added: number, writtenOff = these.writtenOff) =>
    balancesOf([...others, { ...these, writtenOff, totalCost: round2((these.totalCost ?? 0) + (row.total_cost === null || row.startsExtra ? added : 0)) }]).get(these.id)!.summary.outstandingBalance ?? 0;

  const lessonPrice = await priceOfNewLesson(tenantId, row.student_id, lessonCost, poolQueryable);
  const price = round2(lessonPrice.price);
  const priceOfThese = round2(price * (count ?? 1));
  const today = balancesOf([...others, { ...these, totalCost: these.totalCost ?? 0 }]);
  const usable = [these, ...others].filter((p) => p === these || p.isExtra || these.isExtra);
  const credit = round2(usable.reduce((sum, p) => sum + (today.get(p.id)!.summary.creditBalance ?? 0), 0));
  const owedAfter = owedWith(priceOfThese);
  const hasPaymentArrangement = !row.startsExtra && !!row.payment_arrangement_set_at;
  return {
    covered: hasPaymentArrangement || credit >= priceOfThese,
    hasPaymentArrangement,
    price,
    discount: round2(lessonPrice.discount ?? 0),
    credit,
    owedAfter,
    dueForLesson: Math.min(priceOfThese, owedAfter),
    creditAbove: owedWith(priceOfThese, 0),
    ...(count !== undefined && { count, dueForFirst: Math.min(price, owedWith(price)) }),
  };
}
