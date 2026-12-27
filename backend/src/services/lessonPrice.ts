/**
 * What a new lesson really costs: the ONE place the driver education discount
 * is taken off (docs/ARCHITECTURE.md §127). createLesson saves this price, and
 * the booking form shows it before the lesson is booked
 * (paymentStatusService.checkPaymentStatus).
 *
 * "Internal" driver education is structural (hasCompletedInternalDriverEducation):
 * a course completed at another school never makes a driver_education enrollment
 * here, so it gives no discount and there is no flag to check.
 */

import { Queryable } from './balanceService';
import { hasCompletedInternalDriverEducation } from './enrollmentService';
import { getTenantSettings } from './tenantService';

export interface LessonPrice {
  price: number;
  /** What was taken off; null when there is no discount for this student. */
  discount: number | null;
}

/** `asked`: the price before the discount. Uses only `db`, so it can run inside the booking's transaction. */
export const priceOfNewLesson = async (
  tenantId: string,
  studentId: string,
  asked: number,
  db: Queryable
): Promise<LessonPrice> => {
  let discount: number | null = null;
  if (await hasCompletedInternalDriverEducation(studentId, tenantId, db)) {
    const settings = await getTenantSettings(tenantId, db);
    const amount = Number(settings?.deDiscountAmount) || 0;
    if (amount > 0) discount = Math.min(amount, asked);
  }
  return { price: discount ? asked - discount : asked, discount };
};
