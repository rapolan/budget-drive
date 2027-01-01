import { UNPAID_AFTER_VOID } from '../utils/feeKind';
import { recordAudit } from './auditService';
import { round2, type Queryable } from './balanceService';

/**
 * When the payment of a school's fee is voided, the fee is unpaid again, for its
 * full amount (docs/ARCHITECTURE.md §67). On the void's own transaction, so all of
 * it is saved or nothing.
 *
 * The fee points at the first payment of a row of corrections, so the fee is looked
 * up from the voided payment back to that one. Only a fee that is 'paid' to the
 * school: one that was waived, cleared or is unpaid already stays as it is.
 *
 * Locks: the caller holds the payment, and the fee comes after it. "Mark paid" and
 * a waiver hold the fee and never ask for a payment that exists, so nobody waits in
 * a circle.
 */
export async function reopenFeeOfVoidedPayment(
  db: Queryable,
  tenantId: string,
  userId: string,
  voided: { paymentId: string; adjustmentId: string; reasonCode: string }
): Promise<void> {
  const { rows } = await db.query(
    `SELECT ff.id, ff.amount, ff.paid_payment_id
       FROM fee_flags ff
      WHERE ff.tenant_id = $1 AND ff.status = 'paid' AND ff.payee = 'school'
        AND ff.paid_payment_id IN (
          WITH RECURSIVE back(id, corrects) AS (
            SELECT p.id, p.corrects_payment_id FROM payments p WHERE p.id = $2 AND p.tenant_id = $1
            UNION
            SELECT p.id, p.corrects_payment_id FROM payments p JOIN back ON p.id = back.corrects WHERE p.tenant_id = $1
          )
          SELECT id FROM back)
      ORDER BY ff.id
      FOR UPDATE OF ff`,
    [tenantId, voided.paymentId]
  );
  for (const fee of rows) {
    await db.query(
      `UPDATE fee_flags SET status = 'outstanding', paid_payment_id = NULL, paid_at = NULL, updated_at = NOW()
        WHERE id = $1 AND tenant_id = $2`,
      [fee.id, tenantId]
    );
    // feePaymentsSql reads paidPaymentId from this line: it is what keeps the voided payment a fee's.
    await recordAudit(
      {
        tenantId,
        actorUserId: userId,
        action: UNPAID_AFTER_VOID,
        subjectType: 'fee_flag',
        subjectId: fee.id,
        oldValue: { status: 'paid', paidPaymentId: fee.paid_payment_id },
        newValue: {
          status: 'outstanding',
          amount: round2(Number(fee.amount)).toFixed(2),
          reasonCode: voided.reasonCode,
          voidedPaymentId: voided.paymentId,
          voidAdjustmentId: voided.adjustmentId,
        },
      },
      db
    );
  }
}
