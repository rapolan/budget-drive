/**
 * Refund credit (docs/ARCHITECTURE.md §67, the Balance box).
 *
 * Gives a student back the credit the school holds for them - money paid
 * beyond what an enrollment costs (balanceService: credit = max(0, net paid
 * - total cost); after a drop an unknown cost counts as $0, so prepaid
 * lessons that were cancelled show as credit).
 *
 * Records only: each refund is an ordinary append-only payment_adjustments
 * 'refund' row (adjustmentService.insertAdjustmentRow - the same write as a
 * single-payment refund), with who/when/reason and the method the money
 * went back by. No card processor is called. The balance is never stored -
 * the refund lowers net paid, so the credit derived from it drops.
 *
 * One request may refund several payments; ALL rows are written or none,
 * in one transaction with the student, their enrollments and every named
 * payment locked (SELECT ... FOR UPDATE, payments in id order), and every
 * cap re-checked under those locks:
 *   - each amount > 0 and <= that payment's remaining (unrefunded) amount;
 *   - a payment may only be refunded toward ITS OWN enrollment's credit -
 *     refunding a payment of an enrollment with no credit would just make
 *     that enrollment owe (400);
 *   - per enrollment, the refunds add up to no more than its credit.
 *   - a fee's payment is never credit (balanceService, feePaymentsSql): it is
 *     refunded from the payment itself (400).
 * So two clicks, or two admins at once, can never refund more than is held.
 */

import { getClient } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { createLogger } from '../utils/logger';
import { isValidUUID } from '../middleware/validate';
import { PaymentAdjustment } from '../types';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone } from '../utils/tenantTime';
import { PaymentMethod } from '../utils/paymentMethods';
import { feePaymentsSql, loadEnrollmentBalances, round2, studentMoney, Queryable } from './balanceService';
import { logCreditRefunded, type PaymentRow } from './paymentAudit';
import { AdjustmentReasonCode, assertAdjustmentFields, insertAdjustmentRow } from './adjustmentService';

const logger = createLogger('CreditRefundService');

export interface RefundCreditInput {
  reasonCode: string;
  note?: string | null;
  refunds: { paymentId: string; amount: number | string; refundMethod: string }[];
}

export interface RefundCreditResult {
  adjustments: PaymentAdjustment[];
  totalRefunded: number;
  // The student's credit right after this refund (from balanceService).
  creditAfter: number;
}

/** Refuses a fee's payment (400): it holds no credit, and refunding it here would leave the credit as it was. */
export async function assertNoFeePayment(db: Queryable, tenantId: string, paymentIds: string[]): Promise<void> {
  const { rows } = await db.query(`SELECT fees.id FROM ${feePaymentsSql()} fees WHERE fees.id = ANY($2::uuid[]) LIMIT 1`, [tenantId, paymentIds]);
  if (rows.length > 0) {
    throw new AppError('That payment was for a fee, not for lessons. Refund it from the payment itself.', 400);
  }
}

const cents = (n: number) => Math.round(n * 100);

export async function refundStudentCredit(
  tenantId: string,
  studentId: string,
  userId: string,
  input: RefundCreditInput
): Promise<RefundCreditResult> {
  // Shape checks first, before taking a connection.
  normalizeRefundCreditInput(input);
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const result = await refundStudentCreditTx(client, tenantId, studentId, userId, input);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

/** The refund lines, shape-checked (400 on anything malformed). */
export function normalizeRefundCreditInput(input: RefundCreditInput): {
  note: string | null;
  refunds: { paymentId: string; amount: number; refundMethod: PaymentMethod }[];
} {
  const note = typeof input?.note === 'string' ? input.note : null;
  if (!Array.isArray(input.refunds) || input.refunds.length === 0) {
    throw new AppError('Choose at least one payment to refund.', 400);
  }

  // Shape checks before any lock. Amounts may arrive as strings: coerced
  // here, at the service boundary.
  const seen = new Set<string>();
  const refunds = input.refunds.map((r) => {
    const paymentId = typeof r?.paymentId === 'string' ? r.paymentId : '';
    if (!isValidUUID(paymentId)) {
      throw new AppError('Each refund needs a valid paymentId.', 400);
    }
    if (seen.has(paymentId)) {
      throw new AppError('A payment can only appear once in a refund.', 400);
    }
    seen.add(paymentId);
    const amount = round2(Number(r.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AppError('Each refund amount must be greater than $0.', 400);
    }
    assertAdjustmentFields({
      adjustmentType: 'refund',
      reasonCode: input.reasonCode,
      note,
      refundMethod: r.refundMethod,
    });
    return { paymentId, amount, refundMethod: r.refundMethod as PaymentMethod };
  });
  return { note, refunds };
}

/**
 * refundStudentCredit's body on the caller's open transaction (approvals,
 * §73). Takes every lock and re-checks every cap itself, and writes the line
 * in audit_log.
 */
export async function refundStudentCreditTx(
  client: Queryable,
  tenantId: string,
  studentId: string,
  userId: string,
  input: RefundCreditInput
): Promise<RefundCreditResult> {
  const { note, refunds } = normalizeRefundCreditInput(input);
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  {
    const studentResult = await client.query(
      `SELECT id, archived_at FROM students WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [studentId, tenantId]
    );
    if (studentResult.rows.length === 0) {
      // Unknown id and another school's student look the same (404).
      throw new AppError('Student not found', 404);
    }
    if (studentResult.rows[0].archived_at) {
      throw new AppError('This student is archived. Restore them from the Archive first.', 409);
    }

    await client.query(
      `SELECT id FROM enrollments WHERE student_id = $1 AND tenant_id = $2 ORDER BY id FOR UPDATE`,
      [studentId, tenantId]
    );

    const paymentIds = refunds.map((r) => r.paymentId);
    const paymentsResult = await client.query(
      `SELECT p.id, p.enrollment_id, p.amount, p.status, p.payment_method, p.payment_type, p.date::text AS date_text, e.student_id
       FROM payments p
       JOIN enrollments e ON e.id = p.enrollment_id AND e.tenant_id = p.tenant_id
       WHERE p.id = ANY($1::uuid[]) AND p.tenant_id = $2
       ORDER BY p.id
       FOR UPDATE OF p`,
      [paymentIds, tenantId]
    );
    const payments = new Map<string, { enrollmentId: string; amount: number; status: string; studentId: string; row: PaymentRow }>();
    for (const row of paymentsResult.rows) {
      payments.set(row.id, {
        enrollmentId: row.enrollment_id,
        amount: round2(Number(row.amount)),
        status: row.status,
        studentId: row.student_id,
        row,
      });
    }
    for (const id of paymentIds) {
      const payment = payments.get(id);
      // Another school's payment, or another student's, is "not found"
      // for this student (404, never 403).
      if (!payment || payment.studentId !== studentId) {
        throw new AppError('Payment not found', 404);
      }
      if (payment.status !== 'confirmed') {
        throw new AppError('Only a confirmed payment can be refunded.', 400);
      }
    }

    await assertNoFeePayment(client, tenantId, paymentIds);

    const adjustedResult = await client.query(
      `SELECT payment_id, COALESCE(SUM(amount), 0) AS total_adjusted
       FROM payment_adjustments
       WHERE tenant_id = $1 AND payment_id = ANY($2::uuid[])
       GROUP BY payment_id`,
      [tenantId, paymentIds]
    );
    const adjustedByPayment = new Map<string, number>(
      adjustedResult.rows.map((row) => [row.payment_id as string, round2(Number(row.total_adjusted))])
    );

    // The live credit per enrollment, read under the locks.
    const balances = await loadEnrollmentBalances(tenantId, { studentId }, client);
    const refundTotalByEnrollment = new Map<string, number>();
    for (const r of refunds) {
      const payment = payments.get(r.paymentId)!;
      const remaining = round2(payment.amount - (adjustedByPayment.get(r.paymentId) ?? 0));
      if (cents(r.amount) > cents(remaining)) {
        throw new AppError(
          `A refund can't be more than what is left on that payment ($${Math.max(0, remaining).toFixed(2)}).`,
          400
        );
      }
      const credit = balances.get(payment.enrollmentId)?.summary.creditBalance ?? 0;
      if (credit <= 0) {
        throw new AppError(
          "That payment is on an enrollment that holds no credit. Refund only the payments of the enrollment with the credit.",
          400
        );
      }
      refundTotalByEnrollment.set(
        payment.enrollmentId,
        round2((refundTotalByEnrollment.get(payment.enrollmentId) ?? 0) + r.amount)
      );
    }
    for (const [enrollmentId, total] of refundTotalByEnrollment) {
      const credit = balances.get(enrollmentId)?.summary.creditBalance ?? 0;
      if (cents(total) > cents(credit)) {
        throw new AppError(
          `The refunds add up to more than the credit held ($${credit.toFixed(2)}). The credit may have changed - please review again.`,
          400
        );
      }
    }

    const adjustments: PaymentAdjustment[] = [];
    for (const r of refunds) {
      adjustments.push(
        await insertAdjustmentRow(client, tenantId, {
          paymentId: r.paymentId,
          adjustmentType: 'refund',
          amount: r.amount,
          reasonCode: input.reasonCode as AdjustmentReasonCode,
          note,
          refundMethod: r.refundMethod,
          userId,
          timezone,
        })
      );
    }

    await logCreditRefunded(
      client, tenantId, userId, studentId, input.reasonCode,
      adjustments.map((adjustment) => ({ payment: payments.get(adjustment.paymentId)!.row, adjustment }))
    );

    const after = studentMoney((await loadEnrollmentBalances(tenantId, { studentId }, client)).values());

    const totalRefunded = round2(refunds.reduce((sum, r) => sum + r.amount, 0));
    logger.info('Credit refunded', { tenantId, studentId, payments: refunds.length, totalRefunded });
    return { adjustments, totalRefunded, creditAfter: after.credit };
  }
}
