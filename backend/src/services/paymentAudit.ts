/**
 * The logbook of payments (docs/ARCHITECTURE.md §107): one line in audit_log
 * for every payment that is recorded, received, refunded, voided or corrected,
 * on the client and in the transaction of that change. If the line can't be
 * written, the change isn't saved either.
 *
 * audit_log can't be deleted. So only facts go in: ids, amounts, dates and
 * codes. Of the notes, the reference number and the transaction id it only says
 * that they changed.
 */

import { recordAudit } from './auditService';
import { round2, type Queryable } from './balanceService';

/** A payment's day as Postgres writes it: a DATE read as a JS Date can shift (§46). */
export const PAYMENT_DATE_TEXT_SQL = 'payments.date::text AS date_text';

/** A row of payments, as pg gives it, read with PAYMENT_DATE_TEXT_SQL. */
export interface PaymentRow {
  id: string;
  enrollment_id: string;
  amount: string | number;
  payment_method: string;
  payment_type: string;
  date_text: string;
  status: string;
  notes?: string | null;
  reference_number?: string | null;
  bsv_transaction_id?: string | null;
}

/** The column is free text, and a request can fill it: only what the app itself uses is written down. */
const PAYMENT_TYPES = ['lesson_payment', 'package', 'registration_fee', 'late_fee', 'refund', 'cancellation_fee'];

const money = (amount: string | number): string => round2(Number(amount)).toFixed(2);

const facts = (row: PaymentRow) => ({
  enrollmentId: row.enrollment_id,
  amount: money(row.amount),
  paymentMethod: row.payment_method,
  paymentType: PAYMENT_TYPES.includes(row.payment_type) ? row.payment_type : 'other',
  date: row.date_text,
  status: row.status,
});

/** Only named when they change, never what is in them. */
const NAMED_ONLY = { notes: 'notes', reference_number: 'referenceNumber', bsv_transaction_id: 'bsvTransactionId' } as const;

export const logPaymentRecorded = (db: Queryable, tenantId: string, userId: string | null | undefined, payment: PaymentRow): Promise<void> =>
  recordAudit(
    { tenantId, actorUserId: userId, action: 'payment.recorded', subjectType: 'payment', subjectId: payment.id, oldValue: null, newValue: facts(payment) },
    db
  );

/** An edit, or marked as received. Nothing is written when nothing changed. */
export const logPaymentChanged = async (
  db: Queryable, tenantId: string, userId: string | null | undefined, before: PaymentRow, after: PaymentRow
): Promise<void> => {
  const [was, is] = [facts(before), facts(after)];
  const changed = [
    ...(Object.keys(is) as Array<keyof typeof is>).filter((key) => was[key] !== is[key]),
    // An empty text and none are the same.
    ...(Object.keys(NAMED_ONLY) as Array<keyof typeof NAMED_ONLY>).filter((key) => (before[key] || null) !== (after[key] || null)).map((key) => NAMED_ONLY[key]),
  ];
  if (changed.length === 0) return;
  const received = was.status !== 'confirmed' && is.status === 'confirmed';
  await recordAudit(
    {
      tenantId, actorUserId: userId, action: received ? 'payment.received' : 'payment.details_changed',
      subjectType: 'payment', subjectId: after.id, oldValue: was, newValue: { ...is, changed },
    },
    db
  );
};

/** A refund or void as it was saved. */
interface SavedAdjustment { id: string; amount: string | number; reasonCode: string; refundMethod?: string | null }

/** `payment` is the payment it belongs to, which itself never changes. */
export const logPaymentAdjusted = (
  db: Queryable, tenantId: string, userId: string, kind: 'refund' | 'void', payment: PaymentRow, adjustment: SavedAdjustment
): Promise<void> =>
  recordAudit(
    {
      tenantId, actorUserId: userId, action: kind === 'void' ? 'payment.voided' : 'payment.refunded', subjectType: 'payment', subjectId: payment.id, oldValue: null,
      newValue: {
        adjustmentId: adjustment.id,
        amount: money(adjustment.amount),
        reasonCode: adjustment.reasonCode,
        ...(kind === 'refund' && { refundMethod: adjustment.refundMethod }),
        payment: facts(payment),
      },
    },
    db
  );

/** One line for the voided payment and the new one together, on the original. */
export const logPaymentCorrected = (
  db: Queryable, tenantId: string, userId: string, original: PaymentRow, voided: SavedAdjustment, corrected: PaymentRow
): Promise<void> =>
  recordAudit(
    {
      tenantId, actorUserId: userId, action: 'payment.corrected', subjectType: 'payment', subjectId: original.id, oldValue: facts(original),
      newValue: { ...facts(corrected), voidAdjustmentId: voided.id, voidedAmount: money(voided.amount), correctedPaymentId: corrected.id, reasonCode: voided.reasonCode },
    },
    db
  );

/** One line for the whole refund, on the student, with each payment it came from. */
export const logCreditRefunded = (
  db: Queryable, tenantId: string, userId: string, studentId: string, reasonCode: string,
  refunds: Array<{ payment: PaymentRow; adjustment: SavedAdjustment }>
): Promise<void> =>
  recordAudit(
    {
      tenantId, actorUserId: userId, action: 'credit.refunded', subjectType: 'student', subjectId: studentId, oldValue: null,
      newValue: {
        adjustmentIds: refunds.map(({ adjustment }) => adjustment.id),
        totalRefunded: money(refunds.reduce((sum, { adjustment }) => sum + Number(adjustment.amount), 0)),
        reasonCode,
        refunds: refunds.map(({ payment, adjustment }) => ({
          paymentId: payment.id, adjustmentId: adjustment.id, amount: money(adjustment.amount), refundMethod: adjustment.refundMethod, payment: facts(payment),
        })),
      },
    },
    db
  );
