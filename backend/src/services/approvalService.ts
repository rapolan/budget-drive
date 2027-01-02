/**
 * Approvals (docs/ARCHITECTURE.md §73).
 *
 * Staff REQUEST, owner/admin APPROVE or DECLINE, for the money and
 * certificate actions staff may not do alone:
 *   payment_refund, payment_void, payment_correction, credit_refund,
 *   write_off, fee_waiver            - owner/admin approve
 *   certificate_issue (staff PREPARE) - owner/admin approve; staff too when
 *                                       the owner turned on "Staff can issue
 *                                       certificates"
 *   certificate_void (+ reissue)     - owner/admin approve
 *
 * Rules, enforced here (not only in the UI):
 *   - A request changes NOTHING until it is approved. Declining changes
 *     nothing either, and always needs a reason.
 *   - A request records the record as it was (snapshot + SHA-256). On
 *     approval the record is read again under lock; if it changed, the
 *     approval is refused (409 RECORD_CHANGED, with both versions) until the
 *     approver confirms the CURRENT one (confirmSnapshotHash).
 *   - The action runs inside the approval's own transaction, with the
 *     existing service code (createAdjustmentTx, refundStudentCreditTx,
 *     writeOffStudentBalanceTx, waiveFeeFlag, recordCertificate, ...), so
 *     the decision, the change and the audit lines commit together or not
 *     at all. Every cap and check those functions make still applies.
 *   - Owner/admin acting directly (the existing endpoints) also get an
 *     approval_requests row: requested_by = decided_by = them, direct.
 *   - Same person preparing and approving a certificate is allowed and
 *     recorded plainly.
 *   - Every request, approval and decline, and every change it makes, is in
 *     the append-only audit_log (migration 013) - ids, codes and amounts
 *     only, no names.
 *   - One pending request per record and type (unique index): a second gets
 *     409.
 *
 * approval_requests is append-only at the database level (migration 015):
 * never deleted, and the only change allowed is pending -> approved/declined.
 *
 * Every query filters by tenant_id.
 */

import crypto from 'crypto';
import { query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { createLogger } from '../utils/logger';
import { keysToCamel } from '../utils/caseConversion';
import { OtherSchoolHours, UserRole } from '../types';
import { Queryable, poolQueryable, feePaymentsSql, loadEnrollmentBalances, round2, totalOutstanding } from './balanceService';
import { recordAudit, AuditAction, AuditSubjectType } from './auditService';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone, tenantToday } from '../utils/tenantTime';
import type { FeeKind } from '../utils/feeKind';
import { isPaymentMethod, PAYMENT_METHODS } from '../utils/paymentMethods';
import { isValidUUID } from '../middleware/validate';
import { snapshotHash } from '../utils/canonicalJson';
import {
  assertAdjustmentFields,
  createAdjustmentTx,
  saveAdjustmentTx,
  AdjustmentReasonCode,
} from './adjustmentService';
import { assertNoFeePayment, normalizeRefundCreditInput, refundStudentCreditTx } from './creditRefundService';
import { assertWriteOffInput, writeOffStudentBalanceTx } from './closeOutService';
import { extraFactsOf, writeOffUnavailableReasonFor } from './closeOutRecords';
import { EXTRA_HAS_NO_CERTIFICATE, holdStudent, refuseExtra, settleExtraLessons } from './extraLessons';
import { waiveFeeFlag } from './feeFlagService';
import {
  getCertificateChecklist,
  recordCertificate,
  refuseIfWithdrawn,
  refuseUnlessActiveForCertificate,
  voidIssuedCertificateTx,
} from './certificateService';
import { completeAndIssueDeCertificate } from './enrollmentService';
import { logPaymentCorrected } from './paymentAudit';
import { insertCorrectedPaymentTx } from './paymentService';
import { lockProgram } from './programRecords';
import { withTransactionAndAfter, type AfterCommit, type OpenTransaction } from './transaction';

const logger = createLogger('ApprovalService');

export const REQUEST_TYPES = [
  'payment_refund',
  'payment_void',
  'payment_correction',
  'credit_refund',
  'write_off',
  'fee_waiver',
  'certificate_issue',
  'certificate_void',
] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

export type SubjectType = 'payment' | 'student' | 'fee_flag' | 'enrollment' | 'certificate';
export type RequestStatus = 'pending' | 'approved' | 'declined';

export const RECORD_CHANGED = 'RECORD_CHANGED';
export const REQUEST_ALREADY_PENDING = 'REQUEST_ALREADY_PENDING';

export interface Actor {
  userId: string;
  role: UserRole;
}

export interface NewRequestInput {
  requestType: RequestType;
  subjectId: string;
  amount?: number | string | null;
  reasonCode?: string | null;
  note?: string | null;
  details?: Record<string, unknown> | null;
}

export interface ApprovalRequest {
  id: string;
  tenantId: string;
  requestType: RequestType;
  subjectType: SubjectType;
  subjectId: string;
  studentId: string | null;
  amount: number | null;
  reasonCode: string | null;
  note: string | null;
  details: Record<string, unknown>;
  snapshot: Record<string, unknown>;
  snapshotHash: string;
  status: RequestStatus;
  direct: boolean;
  requestedBy: string;
  requestedAt: Date;
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionReason: string | null;
  reconfirmed: boolean;
  result: Record<string, unknown> | null;
}

/** A request as listed, with names for the screen (never in the audit log). */
export interface ApprovalRequestListItem extends ApprovalRequest {
  studentName: string | null;
  requestedByName: string | null;
  decidedByName: string | null;
  /** Of a fee to waive: the instructor it is owed to; null for the school's, and for every other request. */
  owedToName: string | null;
  /** Of a payment to void: the fee it paid, which is unpaid again after it (§67); null for lessons or a course, and for every other request. */
  feeKind: FeeKind | null;
  // The school's calendar day the request was made / decided (tenant time).
  requestedOn: string;
  decidedOn: string | null;
}

const money = (v: unknown): string => round2(Number(v ?? 0)).toFixed(2);

// ---------------------------------------------------------------------------
// Per-type handlers
// ---------------------------------------------------------------------------

interface Normalized {
  subjectType: SubjectType;
  subjectId: string;
  studentId: string | null;
  amount: number | null;
  reasonCode: string | null;
  note: string | null;
  details: Record<string, unknown>;
}

interface ApplyContext {
  db: Queryable;
  tenantId: string;
  requestId: string;
  requestedBy: string;
  approver: Actor;
  n: Normalized;
  snapshot: Record<string, unknown>;
  afterCommit: AfterCommit;
}

interface ApplyOutcome {
  // What the caller of the existing endpoint got back before §73 (so a
  // direct action's response is unchanged).
  response: unknown;
  // Ids the action created, stored on the request and in the audit log.
  result: Record<string, unknown>;
}

interface Handler {
  subjectType: SubjectType;
  /** Shape checks (400) and the facts needed to list it (student id). */
  normalize(db: Queryable, tenantId: string, input: NewRequestInput, actor: Actor): Promise<Normalized>;
  /** The record as it stands; lock = take row locks (approval / direct). */
  snapshot(db: Queryable, tenantId: string, n: Normalized, lock: boolean): Promise<Record<string, unknown>>;
  /**
   * Refuse because of the program's status (409). It is read apart and never
   * put in the snapshot: requests from before would then look changed.
   */
  checkProgram?(db: Queryable, tenantId: string, n: Normalized, snapshot: Record<string, unknown>): Promise<void>;
  /** Refuse a request that could never be approved as it stands (409/400). */
  checkRequestable?(snapshot: Record<string, unknown>, n: Normalized): void;
  canApprove(role: UserRole, staffCanIssueCertificates: boolean): boolean;
  apply(ctx: ApplyContext): Promise<ApplyOutcome>;
}

const OWNER_ADMIN_ONLY = (role: UserRole) => role === 'owner' || role === 'admin';

function requireText(value: unknown, message: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new AppError(message, 400);
  return text;
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function requireUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !isValidUUID(value)) {
    throw new AppError(`${label} is not valid`, 400);
  }
  return value;
}

function isSchoolDay(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  );
}

async function auditOn(
  db: Queryable,
  tenantId: string,
  actorUserId: string,
  action: AuditAction,
  subjectType: AuditSubjectType,
  subjectId: string,
  oldValue: Record<string, unknown> | null,
  newValue: Record<string, unknown> | null
): Promise<void> {
  await recordAudit({ tenantId, actorUserId, action, subjectType, subjectId, oldValue, newValue }, db);
}

// ---- payments --------------------------------------------------------------

async function loadPaymentSnapshot(
  db: Queryable,
  tenantId: string,
  paymentId: string,
  lock: boolean
): Promise<Record<string, unknown> & { studentId: string; enrollmentId: string; remaining: string }> {
  const payment = await db.query(
    `SELECT p.id, p.enrollment_id, p.amount, p.status, p.date::text AS date, p.payment_method,
            p.reference_number, p.payment_type, p.notes, e.student_id
       FROM payments p
       JOIN enrollments e ON e.id = p.enrollment_id AND e.tenant_id = p.tenant_id
      WHERE p.id = $1 AND p.tenant_id = $2
      ${lock ? 'FOR UPDATE OF p' : ''}`,
    [paymentId, tenantId]
  );
  if (payment.rows.length === 0) {
    throw new AppError('Payment not found', 404);
  }
  const row = payment.rows[0];
  const adjusted = await db.query(
    `SELECT COALESCE(SUM(amount), 0) AS total, count(*) AS n
       FROM payment_adjustments WHERE payment_id = $1 AND tenant_id = $2`,
    [paymentId, tenantId]
  );
  const amount = round2(Number(row.amount));
  const totalAdjusted = round2(Number(adjusted.rows[0].total));
  return {
    paymentId: row.id,
    studentId: row.student_id,
    enrollmentId: row.enrollment_id,
    status: row.status,
    amount: money(amount),
    date: row.date,
    paymentMethod: row.payment_method,
    referenceNumber: row.reference_number ?? null,
    adjustmentCount: Number(adjusted.rows[0].n),
    totalAdjusted: money(totalAdjusted),
    remaining: money(Math.max(0, amount - totalAdjusted)),
  };
}

function assertPaymentAdjustable(snapshot: Record<string, unknown>): void {
  if (snapshot.status !== 'confirmed') {
    throw new AppError('Only a confirmed payment can be refunded, voided or corrected', 409);
  }
  if (Number(snapshot.remaining) <= 0) {
    throw new AppError('This payment has already been fully refunded or voided', 409);
  }
}

const paymentRefund: Handler = {
  subjectType: 'payment',
  async normalize(db, tenantId, input) {
    const paymentId = requireUuid(input.subjectId, 'Payment');
    const refundMethod = input.details?.refundMethod;
    // Same checks and wording as createAdjustment.
    assertAdjustmentFields({ adjustmentType: 'refund', reasonCode: input.reasonCode, note: input.note, refundMethod });
    if (input.amount === undefined || input.amount === null || input.amount === '') {
      throw new AppError('An amount is required for a refund', 400);
    }
    const amount = round2(Number(input.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AppError('Refund amount must be greater than 0', 400);
    }
    const snap = await loadPaymentSnapshot(db, tenantId, paymentId, false);
    return {
      subjectType: 'payment',
      subjectId: paymentId,
      studentId: snap.studentId,
      amount,
      reasonCode: input.reasonCode as string,
      note: optionalText(input.note),
      details: { refundMethod },
    };
  },
  snapshot: (db, tenantId, n, lock) => loadPaymentSnapshot(db, tenantId, n.subjectId, lock),
  checkRequestable(snapshot, n) {
    assertPaymentAdjustable(snapshot);
    if (Math.round(n.amount! * 100) > Math.round(Number(snapshot.remaining) * 100)) {
      throw new AppError(`A refund can't be more than what is left on that payment ($${snapshot.remaining}).`, 400);
    }
  },
  canApprove: OWNER_ADMIN_ONLY,
  async apply({ db, tenantId, approver, n }) {
    const adjustment = await createAdjustmentTx(db, tenantId, n.subjectId, approver.userId, {
      adjustmentType: 'refund',
      amount: n.amount!,
      reasonCode: n.reasonCode as AdjustmentReasonCode,
      note: n.note,
      refundMethod: n.details.refundMethod as string,
    });
    return { response: adjustment, result: { adjustmentId: adjustment.id } };
  },
};

const VOID_REASON_CODES = ['entered_in_error', 'duplicate_payment', 'wrong_student', 'other'];

const paymentVoid: Handler = {
  subjectType: 'payment',
  async normalize(db, tenantId, input) {
    const paymentId = requireUuid(input.subjectId, 'Payment');
    assertAdjustmentFields({ adjustmentType: 'void', reasonCode: input.reasonCode, note: input.note });
    const snap = await loadPaymentSnapshot(db, tenantId, paymentId, false);
    return {
      subjectType: 'payment',
      subjectId: paymentId,
      studentId: snap.studentId,
      // A void always covers the whole remaining amount (shown, not chosen).
      amount: Number(snap.remaining) > 0 ? Number(snap.remaining) : null,
      reasonCode: input.reasonCode as string,
      note: optionalText(input.note),
      details: {},
    };
  },
  snapshot: (db, tenantId, n, lock) => loadPaymentSnapshot(db, tenantId, n.subjectId, lock),
  checkRequestable: (snapshot) => assertPaymentAdjustable(snapshot),
  canApprove: OWNER_ADMIN_ONLY,
  async apply({ db, tenantId, approver, n }) {
    const adjustment = await createAdjustmentTx(db, tenantId, n.subjectId, approver.userId, {
      adjustmentType: 'void',
      reasonCode: n.reasonCode as AdjustmentReasonCode,
      note: n.note,
    });
    return { response: adjustment, result: { adjustmentId: adjustment.id } };
  },
};

/**
 * A correction never edits the original: approval voids it (reason
 * "entered in error") and records a NEW confirmed payment on the same
 * enrollment with the corrected amount / date / method / reference, pointing
 * back at it (payments.corrects_payment_id). Only for a confirmed payment
 * with no refund or void yet; the student never changes (a wrong-student
 * payment is a void plus a new payment on the right student).
 */
const paymentCorrection: Handler = {
  subjectType: 'payment',
  async normalize(db, tenantId, input) {
    const paymentId = requireUuid(input.subjectId, 'Payment');
    const d = input.details ?? {};
    const amount = round2(Number(d.amount));
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new AppError('Enter the corrected amount', 400);
    }
    if (!isSchoolDay(d.date)) {
      throw new AppError('Enter the corrected payment date (YYYY-MM-DD)', 400);
    }
    const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
    if (d.date > tenantToday(timezone)) {
      throw new AppError('The payment date cannot be in the future', 400);
    }
    if (!isPaymentMethod(d.paymentMethod)) {
      throw new AppError(`Choose the payment method: ${PAYMENT_METHODS.join(', ')}`, 400);
    }
    const referenceNumber = optionalText(d.referenceNumber);
    const note = requireText(input.note, 'Say what was wrong with the original payment');
    const snap = await loadPaymentSnapshot(db, tenantId, paymentId, false);
    if (
      money(amount) === snap.amount &&
      d.date === snap.date &&
      d.paymentMethod === snap.paymentMethod &&
      (referenceNumber ?? null) === (snap.referenceNumber ?? null)
    ) {
      throw new AppError('Nothing to correct: the corrected payment is the same as the original', 400);
    }
    return {
      subjectType: 'payment',
      subjectId: paymentId,
      studentId: snap.studentId,
      amount,
      reasonCode: 'entered_in_error',
      note,
      details: { amount: money(amount), date: d.date, paymentMethod: d.paymentMethod, referenceNumber },
    };
  },
  snapshot: (db, tenantId, n, lock) => loadPaymentSnapshot(db, tenantId, n.subjectId, lock),
  checkRequestable(snapshot) {
    assertPaymentAdjustable(snapshot);
    if (Number(snapshot.adjustmentCount) > 0) {
      throw new AppError(
        'This payment already has a refund or void. Correct it by voiding what is left and recording a new payment.',
        409
      );
    }
  },
  canApprove: OWNER_ADMIN_ONLY,
  async apply({ db, tenantId, approver, n, afterCommit }) {
    const original = await db.query(
      `SELECT id, enrollment_id, payment_type, notes FROM payments WHERE id = $1 AND tenant_id = $2`,
      [n.subjectId, tenantId]
    );
    const row = original.rows[0];
    const { adjustment: voided, payment: originalRow } = await saveAdjustmentTx(db, tenantId, n.subjectId, approver.userId, {
      adjustmentType: 'void',
      reasonCode: 'entered_in_error',
      note: `Corrected: ${n.note}`,
    });
    const { payment: corrected, row: correctedRow } = await insertCorrectedPaymentTx(
      db,
      tenantId,
      { id: row.id, enrollmentId: row.enrollment_id, paymentType: row.payment_type, notes: row.notes },
      {
        amount: Number(n.details.amount),
        date: n.details.date as string,
        paymentMethod: n.details.paymentMethod as string,
        referenceNumber: (n.details.referenceNumber as string | null) ?? null,
      },
      approver.userId,
      afterCommit
    );
    await logPaymentCorrected(db, tenantId, approver.userId, originalRow, voided, correctedRow);
    return {
      response: { voidAdjustment: voided, correctedPayment: corrected },
      result: { voidAdjustmentId: voided.id, correctedPaymentId: corrected.id },
    };
  },
};

// ---- credit refund / write-off (student) ------------------------------------

async function loadStudentMoneySnapshot(
  db: Queryable,
  tenantId: string,
  studentId: string,
  lock: boolean,
  paymentIds: string[] = []
): Promise<Record<string, unknown>> {
  const student = await db.query(
    `SELECT id, archived_at FROM students WHERE id = $1 AND tenant_id = $2 ${lock ? 'FOR UPDATE' : ''}`,
    [studentId, tenantId]
  );
  if (student.rows.length === 0) {
    throw new AppError('Student not found', 404);
  }
  const enrollments = await db.query(
    `SELECT id, status, completed, is_extra FROM enrollments WHERE student_id = $1 AND tenant_id = $2 ORDER BY id ${lock ? 'FOR UPDATE' : ''}`,
    [studentId, tenantId]
  );
  const closeOuts = await db.query(
    `SELECT count(*) AS n FROM student_close_outs WHERE student_id = $1 AND tenant_id = $2`,
    [studentId, tenantId]
  );
  const balances = await loadEnrollmentBalances(tenantId, { studentId }, db);
  const perEnrollment = [...balances.values()]
    .map((b) => ({
      enrollmentId: b.enrollmentId,
      owed: money(b.summary.outstandingBalance ?? 0),
      credit: money(b.summary.creditBalance ?? 0),
    }))
    .sort((a, b) => a.enrollmentId.localeCompare(b.enrollmentId));
  const remainingByPayment: Record<string, string> = {};
  if (paymentIds.length > 0) {
    const rows = await db.query(
      `SELECT p.id, p.amount, COALESCE((SELECT SUM(a.amount) FROM payment_adjustments a
                                          WHERE a.payment_id = p.id AND a.tenant_id = p.tenant_id), 0) AS adjusted
         FROM payments p WHERE p.id = ANY($1::uuid[]) AND p.tenant_id = $2`,
      [paymentIds, tenantId]
    );
    for (const r of rows.rows) {
      remainingByPayment[r.id] = money(Math.max(0, Number(r.amount) - Number(r.adjusted)));
    }
  }
  const writeOffUnavailable = writeOffUnavailableReasonFor({
    archived: student.rows[0].archived_at !== null,
    hasActive: enrollments.rows.some((e) => e.status === 'active'),
    hasOpenWithdrawn: enrollments.rows.some((e) => e.status === 'withdrawn' && !e.completed),
    hasCloseOut: Number(closeOuts.rows[0].n) > 0,
    hasCompleted: enrollments.rows.some((e) => e.completed === true),
    ...(await extraFactsOf(db, tenantId, enrollments.rows)),
  });
  return {
    studentId,
    archived: student.rows[0].archived_at !== null,
    totalOwed: money(totalOutstanding(balances.values())),
    totalCredit: money([...balances.values()].reduce((s, b) => s + (b.summary.creditBalance ?? 0), 0)),
    perEnrollment,
    remainingByPayment,
    writeOffUnavailable,
  };
}

const creditRefund: Handler = {
  subjectType: 'student',
  async normalize(db, tenantId, input) {
    const studentId = requireUuid(input.subjectId, 'Student');
    const { note, refunds } = normalizeRefundCreditInput({
      reasonCode: input.reasonCode as string,
      note: input.note ?? null,
      refunds: (input.details?.refunds as never) ?? [],
    });
    await assertNoFeePayment(db, tenantId, refunds.map((r) => r.paymentId));
    return {
      subjectType: 'student',
      subjectId: studentId,
      studentId,
      amount: round2(refunds.reduce((s, r) => s + r.amount, 0)),
      reasonCode: input.reasonCode as string,
      note: optionalText(note),
      details: { refunds: refunds.map((r) => ({ paymentId: r.paymentId, amount: money(r.amount), refundMethod: r.refundMethod })) },
    };
  },
  snapshot: (db, tenantId, n, lock) =>
    loadStudentMoneySnapshot(
      db,
      tenantId,
      n.subjectId,
      lock,
      ((n.details.refunds as { paymentId: string }[]) ?? []).map((r) => r.paymentId)
    ),
  checkRequestable(snapshot) {
    if (snapshot.archived) throw new AppError('This student is archived. Restore them from the Archive first.', 409);
    if (Number(snapshot.totalCredit) <= 0) throw new AppError('This student holds no credit to refund.', 409);
  },
  canApprove: OWNER_ADMIN_ONLY,
  async apply({ db, tenantId, approver, n }) {
    const result = await refundStudentCreditTx(db, tenantId, n.subjectId, approver.userId, {
      reasonCode: n.reasonCode as string,
      note: n.note,
      refunds: (n.details.refunds as { paymentId: string; amount: string; refundMethod: string }[]).map((r) => ({
        paymentId: r.paymentId,
        amount: r.amount,
        refundMethod: r.refundMethod,
      })),
    });
    const adjustmentIds = result.adjustments.map((a) => a.id);
    return { response: result, result: { adjustmentIds } };
  },
};

const writeOff: Handler = {
  subjectType: 'student',
  async normalize(db, tenantId, input) {
    const studentId = requireUuid(input.subjectId, 'Student');
    // The amount is always the whole balance at the time (no partial
    // write-offs). A DIRECT write-off passes the figure its dialog showed
    // (details.expectedOutstanding, re-checked under lock exactly as
    // before §73); a request has none - the approver confirms the figure.
    // (The direct endpoint always sends the key, so a missing figure is
    // still the same 400 it was before.)
    const isDirect = !!input.details && 'expectedOutstanding' in input.details;
    const { reasonCode, note, expectedOutstanding } = assertWriteOffInput({
      reasonCode: input.reasonCode as string,
      note: input.note ?? null,
      expectedOutstanding: isDirect ? (input.details!.expectedOutstanding as number) : 0,
    });
    const snap = await loadStudentMoneySnapshot(db, tenantId, studentId, false);
    return {
      subjectType: 'student',
      subjectId: studentId,
      studentId,
      amount: Number(snap.totalOwed) > 0 ? Number(snap.totalOwed) : null,
      reasonCode,
      note,
      details: isDirect ? { expectedOutstanding } : {},
    };
  },
  snapshot: (db, tenantId, n, lock) => loadStudentMoneySnapshot(db, tenantId, n.subjectId, lock),
  checkRequestable(snapshot) {
    if (snapshot.writeOffUnavailable) throw new AppError(String(snapshot.writeOffUnavailable), 409);
    if (Number(snapshot.totalOwed) <= 0) throw new AppError('Nothing is owed, so there is nothing to write off.', 409);
  },
  canApprove: OWNER_ADMIN_ONLY,
  async apply({ db, tenantId, approver, n, snapshot }) {
    // A request writes off what is owed NOW - the approver has seen this
    // figure (the snapshot was re-read under lock and, if it changed,
    // confirmed). A direct write-off keeps its dialog's cross-check.
    const expectedOutstanding =
      n.details.expectedOutstanding !== undefined ? Number(n.details.expectedOutstanding) : Number(snapshot.totalOwed);
    const result = await writeOffStudentBalanceTx(db, tenantId, n.subjectId, approver.userId, {
      reasonCode: n.reasonCode as string,
      note: n.note,
      expectedOutstanding,
    });
    await auditOn(db, tenantId, approver.userId, 'balance.written_off', 'student', n.subjectId, null, {
      writeOffIds: result.writeOffIds,
      amount: money(result.amountWrittenOff),
      reasonCode: n.reasonCode,
    });
    return { response: result, result: { writeOffIds: result.writeOffIds } };
  },
};

// ---- fee waiver -------------------------------------------------------------

async function loadFeeFlagSnapshot(db: Queryable, tenantId: string, flagId: string, lock: boolean) {
  const result = await db.query(
    `SELECT id, student_id, amount, status, payee FROM fee_flags WHERE id = $1 AND tenant_id = $2 ${lock ? 'FOR UPDATE' : ''}`,
    [flagId, tenantId]
  );
  if (result.rows.length === 0) {
    throw new AppError('Fee not found', 404);
  }
  const row = result.rows[0];
  return { feeFlagId: row.id, studentId: row.student_id, amount: money(row.amount), status: row.status, payee: row.payee };
}

const feeWaiver: Handler = {
  subjectType: 'fee_flag',
  async normalize(db, tenantId, input, actor) {
    const flagId = requireUuid(input.subjectId, 'Fee');
    const note = requireText(input.note, 'A reason is required to waive a fee');
    const snap = await loadFeeFlagSnapshot(db, tenantId, flagId, false);
    // A fee owed to the INSTRUCTOR is waived by owner/admin only (§72): it
    // is the instructor's money, so staff may not even ask to waive it.
    if (snap.payee === 'instructor' && !OWNER_ADMIN_ONLY(actor.role)) {
      throw new AppError('A fee owed to the instructor can only be waived by an owner or admin', 403);
    }
    return {
      subjectType: 'fee_flag',
      subjectId: flagId,
      studentId: snap.studentId,
      amount: Number(snap.amount) > 0 ? Number(snap.amount) : null,
      reasonCode: null,
      note,
      details: {},
    };
  },
  snapshot: (db, tenantId, n, lock) => loadFeeFlagSnapshot(db, tenantId, n.subjectId, lock),
  checkRequestable(snapshot) {
    if (snapshot.status !== 'outstanding') throw new AppError('This fee is no longer outstanding', 409);
  },
  canApprove: OWNER_ADMIN_ONLY,
  async apply({ db, tenantId, approver, n }) {
    const flag = await waiveFeeFlag(n.subjectId, tenantId, approver.userId, n.note as string, db);
    await auditOn(db, tenantId, approver.userId, 'fee_flag.waived', 'fee_flag', n.subjectId, { status: 'outstanding' }, {
      status: 'waived',
    });
    return { response: flag, result: { feeFlagId: flag.id } };
  },
};

// ---- certificates -----------------------------------------------------------

/** "2 hours at Golden State Driving School, transcript of 2026-11-14". For the snapshot: never reworded, or old requests look changed. */
const entryWords = ({ hours, schoolName, proofKind, proofDate, removedAt }: OtherSchoolHours): string =>
  `${hours} ${hours === 1 ? 'hour' : 'hours'} at ${schoolName}, ${proofKind === 'other' ? 'other proof' : proofKind} of ${proofDate}${removedAt ? ', removed' : ''}`;

async function programStatus(db: Queryable, tenantId: string, enrollmentId: string): Promise<string | undefined> {
  const result = await db.query(`SELECT status, is_extra FROM enrollments WHERE id = $1 AND tenant_id = $2`, [enrollmentId, tenantId]);
  refuseExtra({ isExtra: result.rows[0]?.is_extra }, EXTRA_HAS_NO_CERTIFICATE);
  return result.rows[0]?.status;
}

/**
 * Staff PREPARE: the checklist (completion, dates, hours, lessons, DOB) plus
 * the serial, date and instructor they filled in. mode 'complete_and_issue'
 * is classroom Driver Education at 4/4 days, not yet marked complete (the
 * approval completes the enrollment and issues, in one transaction).
 */
const certificateIssue: Handler = {
  subjectType: 'enrollment',
  async normalize(db, tenantId, input) {
    const enrollmentId = requireUuid(input.subjectId, 'Enrollment');
    const d = input.details ?? {};
    const serialNumber = requireText(d.serialNumber, 'Enter the certificate serial number');
    if (!isSchoolDay(d.issueDate)) {
      throw new AppError('Enter the issue date (YYYY-MM-DD)', 400);
    }
    const issuedByInstructorId =
      d.issuedByInstructorId === null || d.issuedByInstructorId === undefined || d.issuedByInstructorId === ''
        ? null
        : requireUuid(d.issuedByInstructorId, 'Issuing instructor');
    const mode = d.mode === 'complete_and_issue' ? 'complete_and_issue' : 'record';
    const checklist = await getCertificateChecklist(db, tenantId, enrollmentId);
    return {
      subjectType: 'enrollment',
      subjectId: enrollmentId,
      studentId: checklist.studentId,
      amount: null,
      reasonCode: null,
      note: optionalText(input.note),
      details: { serialNumber, issueDate: d.issueDate, issuedByInstructorId, mode },
    };
  },
  async snapshot(db, tenantId, n, lock) {
    if (lock) {
      // Completing locks the student too, and always before the program (lockProgram).
      if (n.details.mode === 'complete_and_issue') await lockProgram(db, tenantId, n.subjectId);
      else await db.query(`SELECT id FROM enrollments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [n.subjectId, tenantId]);
    }
    // The hours from another school (§123) are only in it when there are, or
    // were, any: a request from before they existed must compare as unchanged.
    // Every entry is in it, a removed one too, so that any that was added or
    // removed since shows, also when the total is the same again.
    const { hoursElsewhere, hoursTotal, otherSchoolHours, ...checklist } = await getCertificateChecklist(db, tenantId, n.subjectId);
    const elsewhere = otherSchoolHours.length > 0 && { hoursElsewhere, hoursTotal, hoursFromOtherSchools: otherSchoolHours.map(entryWords) };
    const serialInUse = await db.query(
      `SELECT 1 FROM certificates WHERE tenant_id = $1 AND serial_number = $2`,
      [tenantId, n.details.serialNumber]
    );
    return { ...checklist, ...elsewhere, serialAlreadyRecorded: serialInUse.rows.length > 0 };
  },
  async checkProgram(db, tenantId, n, snapshot) {
    const status = await programStatus(db, tenantId, n.subjectId);
    // Already completed: checkRequestable answers that, as before.
    if (n.details.mode === 'complete_and_issue' && !snapshot.completed) refuseUnlessActiveForCertificate(status);
    else refuseIfWithdrawn(status);
  },
  checkRequestable(snapshot, n) {
    if (snapshot.issuedCertificateId) {
      throw new AppError('A certificate has already been recorded for this enrollment', 409);
    }
    if (snapshot.serialAlreadyRecorded) {
      throw new AppError('This serial number has already been recorded', 400);
    }
    if (!snapshot.dobOnFile) {
      throw new AppError("The student's date of birth is needed before a certificate can be issued", 400);
    }
    if (n.details.mode === 'complete_and_issue') {
      if (snapshot.programType !== 'driver_education' || snapshot.deDeliveryMode !== 'classroom') {
        throw new AppError('Complete & issue is only for a classroom Driver Education enrollment', 400);
      }
      if (snapshot.completed) throw new AppError('This enrollment is already marked complete', 400);
      if (Number(snapshot.classroomDaysAttended ?? 0) < 4) {
        throw new AppError('All 4 classroom days must be attended first', 400);
      }
    } else if (!snapshot.completed) {
      throw new AppError('Cannot record a certificate for an enrollment that is not completed', 400);
    }
  },
  canApprove: (role, staffCanIssue) => OWNER_ADMIN_ONLY(role) || (role === 'staff' && staffCanIssue),
  async apply({ db, tenantId, requestId, requestedBy, approver, n }) {
    const data = {
      serialNumber: n.details.serialNumber as string,
      issueDate: n.details.issueDate as string,
      issuedByInstructorId: (n.details.issuedByInstructorId as string | null) ?? null,
    };
    const provenance = { db, preparedBy: requestedBy, approvedBy: approver.userId, approvalRequestId: requestId };
    let response: unknown;
    let certificate;
    if (n.details.mode === 'complete_and_issue') {
      const out = await completeAndIssueDeCertificate(n.subjectId, tenantId, data, approver.userId, provenance);
      certificate = out.certificate;
      response = out;
    } else {
      certificate = await recordCertificate(n.subjectId, tenantId, data, approver.userId, provenance);
      response = certificate;
    }
    return { response, result: { certificateId: certificate.id } };
  },
};

async function loadCertificateSnapshot(db: Queryable, tenantId: string, certificateId: string, lock: boolean) {
  const result = await db.query(
    `SELECT c.id, c.status, c.serial_number, c.enrollment_id, e.student_id, e.completed
       FROM certificates c
       LEFT JOIN enrollments e ON e.id = c.enrollment_id AND e.tenant_id = c.tenant_id
      WHERE c.id = $1 AND c.tenant_id = $2
      ${lock ? 'FOR UPDATE OF c' : ''}`,
    [certificateId, tenantId]
  );
  if (result.rows.length === 0) {
    throw new AppError('Certificate not found', 404);
  }
  const row = result.rows[0];
  return {
    certificateId: row.id,
    status: row.status,
    serialNumber: row.serial_number,
    enrollmentId: row.enrollment_id,
    studentId: row.student_id ?? null,
    enrollmentCompleted: row.completed === true,
  };
}

/**
 * Void an issued certificate - a correction is VOID + REISSUE, never an
 * edit (§73). The void keeps the serial, student and reason. With
 * details.reissue, the approval also issues the replacement certificate
 * (new serial) on the same enrollment, in the same transaction, pointing
 * back at the voided one.
 */
const certificateVoid: Handler = {
  subjectType: 'certificate',
  async normalize(db, tenantId, input) {
    const certificateId = requireUuid(input.subjectId, 'Certificate');
    const note = requireText(input.note, 'A reason is required to void a certificate');
    const reissueInput = (input.details?.reissue ?? null) as Record<string, unknown> | null;
    let reissue: Record<string, unknown> | null = null;
    if (reissueInput) {
      const serialNumber = requireText(reissueInput.serialNumber, 'Enter the new certificate serial number');
      if (!isSchoolDay(reissueInput.issueDate)) {
        throw new AppError('Enter the new issue date (YYYY-MM-DD)', 400);
      }
      reissue = {
        serialNumber,
        issueDate: reissueInput.issueDate,
        issuedByInstructorId:
          reissueInput.issuedByInstructorId ? requireUuid(reissueInput.issuedByInstructorId, 'Issuing instructor') : null,
      };
    }
    const snap = await loadCertificateSnapshot(db, tenantId, certificateId, false);
    return {
      subjectType: 'certificate',
      subjectId: certificateId,
      studentId: snap.studentId,
      amount: null,
      reasonCode: null,
      note,
      details: { reissue },
    };
  },
  async snapshot(db, tenantId, n, lock) {
    const snap = await loadCertificateSnapshot(db, tenantId, n.subjectId, lock);
    const reissue = n.details.reissue as { serialNumber: string } | null;
    let reissueSerialAlreadyRecorded = false;
    if (reissue) {
      const inUse = await db.query(`SELECT 1 FROM certificates WHERE tenant_id = $1 AND serial_number = $2`, [
        tenantId,
        reissue.serialNumber,
      ]);
      reissueSerialAlreadyRecorded = inUse.rows.length > 0;
    }
    return { ...snap, reissueSerialAlreadyRecorded };
  },
  // Only a replacement needs the program; a void alone doesn't.
  async checkProgram(db, tenantId, n, snapshot) {
    if (n.details.reissue && snapshot.enrollmentId) {
      refuseIfWithdrawn(await programStatus(db, tenantId, snapshot.enrollmentId as string));
    }
  },
  checkRequestable(snapshot, n) {
    if (snapshot.status !== 'issued') throw new AppError('Only an issued certificate can be voided', 409);
    if (n.details.reissue) {
      if (!snapshot.enrollmentId || !snapshot.enrollmentCompleted) {
        throw new AppError('A replacement can only be issued for a completed enrollment', 400);
      }
      if (snapshot.reissueSerialAlreadyRecorded) {
        throw new AppError('The new serial number has already been recorded', 400);
      }
    }
  },
  canApprove: OWNER_ADMIN_ONLY,
  async apply({ db, tenantId, requestId, requestedBy, approver, n, snapshot }) {
    const voided = await voidIssuedCertificateTx(db, tenantId, n.subjectId, approver.userId, n.note as string);
    const reissue = n.details.reissue as { serialNumber: string; issueDate: string; issuedByInstructorId: string | null } | null;
    let replacement = null;
    if (reissue) {
      replacement = await recordCertificate(
        snapshot.enrollmentId as string,
        tenantId,
        { serialNumber: reissue.serialNumber, issueDate: reissue.issueDate, issuedByInstructorId: reissue.issuedByInstructorId },
        approver.userId,
        {
          db,
          preparedBy: requestedBy,
          approvedBy: approver.userId,
          approvalRequestId: requestId,
          reissueOfCertificateId: n.subjectId,
        }
      );
    }
    await auditOn(db, tenantId, approver.userId, 'certificate.voided', 'certificate', n.subjectId, { status: 'issued' }, {
      status: 'void',
      serialNumber: voided.serialNumber,
      reissuedAsCertificateId: replacement?.id ?? null,
      approvalRequestId: requestId,
    });
    return {
      response: { voided, replacement },
      result: { voidedCertificateId: voided.id, replacementCertificateId: replacement?.id ?? null },
    };
  },
};

const HANDLERS: Record<RequestType, Handler> = {
  payment_refund: paymentRefund,
  payment_void: paymentVoid,
  payment_correction: paymentCorrection,
  credit_refund: creditRefund,
  write_off: writeOff,
  fee_waiver: feeWaiver,
  certificate_issue: certificateIssue,
  certificate_void: certificateVoid,
};

function handlerFor(requestType: unknown): Handler {
  if (typeof requestType !== 'string' || !(REQUEST_TYPES as readonly string[]).includes(requestType)) {
    throw new AppError(`Choose a request type: ${REQUEST_TYPES.join(', ')}`, 400);
  }
  return HANDLERS[requestType as RequestType];
}

/** A payment, a write-off or a fee: it may end a student's extra lessons or let them run again (§135). */
const isAboutMoney = (requestType: RequestType): boolean => !requestType.startsWith('certificate_');

async function staffCanIssueCertificates(tenantId: string): Promise<boolean> {
  return (await getTenantSettings(tenantId))?.staffCanIssueCertificates === true;
}

/** The setting matters only when staff are acting; skip the read otherwise. */
async function staffIssueFor(tenantId: string, actor: Actor): Promise<boolean> {
  return actor.role === 'staff' ? staffCanIssueCertificates(tenantId) : false;
}

function mapRequest(row: Record<string, unknown>): ApprovalRequest {
  const r = keysToCamel(row) as ApprovalRequest;
  return { ...r, amount: row.amount === null || row.amount === undefined ? null : Number(row.amount) };
}

/**
 * Runs `fn` on the caller's transaction when one is given (the certificate
 * worksheet records many forms all-or-nothing, §74), else on its own.
 */
async function inTransaction<T>(outer: Queryable | undefined, fn: (tx: OpenTransaction) => Promise<T>): Promise<T> {
  if (!outer) return withTransactionAndAfter(fn);
  // Only certificates and fee waivers come here, and they have nothing for later.
  // Nobody would run it, so asking for it undoes everything instead.
  return fn({ db: outer, afterCommit: () => { throw new Error('This request type needs a transaction of its own'); } });
}

function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = err as { code?: string; constraint?: string };
  return e?.code === '23505' && e?.constraint === constraint;
}

// ---------------------------------------------------------------------------
// Request
// ---------------------------------------------------------------------------

/**
 * A REQUEST (staff, or anyone in the office): checks it, records the record
 * as it stands, logs it. Changes nothing else.
 */
export async function createRequest(
  tenantId: string,
  actor: Actor,
  input: NewRequestInput,
  outerDb?: Queryable
): Promise<ApprovalRequest> {
  const handler = handlerFor(input?.requestType);
  if (input.requestType === 'write_off' && input.details) {
    // A write-off REQUEST carries no figure of its own: the approver
    // confirms what is owed at approval time (see writeOff.normalize).
    const { expectedOutstanding: _ignored, ...rest } = input.details;
    input = { ...input, details: rest };
  }
  const n = await handler.normalize(outerDb ?? poolQueryable, tenantId, input, actor);
  try {
    return await inTransaction(outerDb, async ({ db }) => {
      const snapshot = await handler.snapshot(db, tenantId, n, false);
      await handler.checkProgram?.(db, tenantId, n, snapshot);
      handler.checkRequestable?.(snapshot, n);
      const inserted = await db.query(
        `INSERT INTO approval_requests (tenant_id, request_type, subject_type, subject_id, student_id, amount,
                                        reason_code, note, details, snapshot, snapshot_hash, requested_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12)
         RETURNING *`,
        [
          tenantId,
          input.requestType,
          n.subjectType,
          n.subjectId,
          n.studentId,
          n.amount,
          n.reasonCode,
          n.note,
          JSON.stringify(n.details),
          JSON.stringify(snapshot),
          snapshotHash(snapshot),
          actor.userId,
        ]
      );
      const request = mapRequest(inserted.rows[0]);
      await auditOn(db, tenantId, actor.userId, 'approval.requested', 'approval_request', request.id, null, {
        requestType: request.requestType,
        subjectType: request.subjectType,
        subjectId: request.subjectId,
        amount: request.amount === null ? null : money(request.amount),
        reasonCode: request.reasonCode,
        requestedBy: actor.userId,
        snapshotHash: request.snapshotHash,
      });
      logger.info('Approval requested', { tenantId, requestId: request.id, requestType: request.requestType });
      return request;
    });
  } catch (err) {
    if (isUniqueViolation(err, 'approval_requests_one_pending')) {
      throw new AppError('There is already a request waiting for approval for this record.', 409, undefined, REQUEST_ALREADY_PENDING);
    }
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Approve / decline
// ---------------------------------------------------------------------------

export interface ApproveInput {
  // The snapshot hash the approver saw and confirms, after a RECORD_CHANGED
  // refusal (the record as it is now).
  confirmSnapshotHash?: string | null;
}

async function lockPendingRequest(db: Queryable, tenantId: string, requestId: string): Promise<ApprovalRequest> {
  const result = await db.query(`SELECT * FROM approval_requests WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [
    requestId,
    tenantId,
  ]);
  if (result.rows.length === 0) {
    throw new AppError('Request not found', 404);
  }
  const request = mapRequest(result.rows[0]);
  if (request.status !== 'pending') {
    throw new AppError(`This request was already ${request.status}.`, 409);
  }
  return request;
}

function normalizedFrom(request: ApprovalRequest): Normalized {
  return {
    subjectType: request.subjectType,
    subjectId: request.subjectId,
    studentId: request.studentId,
    amount: request.amount,
    reasonCode: request.reasonCode,
    note: request.note,
    details: request.details ?? {},
  };
}

function decisionAudit(request: ApprovalRequest, extra: Record<string, unknown>): Record<string, unknown> {
  return {
    requestType: request.requestType,
    subjectType: request.subjectType,
    subjectId: request.subjectId,
    amount: request.amount === null ? null : money(request.amount),
    reasonCode: request.reasonCode,
    requestedBy: request.requestedBy,
    requestedAt: new Date(request.requestedAt).toISOString(),
    ...extra,
  };
}

/**
 * APPROVE: owner/admin (staff for a prepared certificate when the school
 * allows it). Re-reads the record under lock; if it changed since the
 * request, refuses with both versions until the approver confirms the
 * current one. Then runs the action and records the decision, together.
 */
export async function approveRequest(
  tenantId: string,
  actor: Actor,
  requestId: string,
  input: ApproveInput = {}
): Promise<{ request: ApprovalRequest; response: unknown }> {
  const staffIssue = await staffIssueFor(tenantId, actor);
  return withTransactionAndAfter(async ({ db, afterCommit }) => {
    const request = await lockPendingRequest(db, tenantId, requestId);
    const handler = handlerFor(request.requestType);
    if (!handler.canApprove(actor.role, staffIssue)) {
      throw new AppError('You do not have permission to approve this request', 403);
    }
    const n = normalizedFrom(request);
    if (isAboutMoney(request.requestType)) await holdStudent(db, tenantId, n.studentId);
    const current = await handler.snapshot(db, tenantId, n, true);
    // Before "this record changed": looking again can't make it approvable.
    await handler.checkProgram?.(db, tenantId, n, current);
    const currentHash = snapshotHash(current);
    let reconfirmed = false;
    if (currentHash !== request.snapshotHash) {
      if (input.confirmSnapshotHash !== currentHash) {
        throw new AppError(
          'This record changed after the request was made. Review it as it is now, then approve again.',
          409,
          undefined,
          RECORD_CHANGED,
          { requested: request.snapshot, current, currentHash }
        );
      }
      reconfirmed = true;
    }
    // Still approvable as it stands now (e.g. not already refunded).
    handler.checkRequestable?.(current, n);

    const outcome = await handler.apply({
      db,
      tenantId,
      requestId,
      requestedBy: request.requestedBy,
      approver: actor,
      n,
      snapshot: current,
      afterCommit,
    });
    if (isAboutMoney(request.requestType)) await settleExtraLessons(db, tenantId, n.studentId, actor.userId);
    const updated = await db.query(
      `UPDATE approval_requests
          SET status = 'approved', decided_by = $3, decided_at = now(), reconfirmed = $4, result = $5::jsonb
        WHERE id = $1 AND tenant_id = $2
        RETURNING *`,
      [requestId, tenantId, actor.userId, reconfirmed, JSON.stringify(outcome.result)]
    );
    const decided = mapRequest(updated.rows[0]);
    await auditOn(
      db,
      tenantId,
      actor.userId,
      'approval.approved',
      'approval_request',
      requestId,
      { status: 'pending' },
      decisionAudit(decided, {
        decision: 'approved',
        decidedBy: actor.userId,
        decidedAt: new Date(decided.decidedAt as Date).toISOString(),
        samePerson: decided.requestedBy === actor.userId,
        reconfirmed,
        snapshotHash: currentHash,
        result: outcome.result,
      })
    );
    logger.info('Approval approved', { tenantId, requestId, requestType: request.requestType, reconfirmed });
    return { request: decided, response: outcome.response };
  });
}

/** DECLINE: nothing changes but the request itself; a reason is required. */
export async function declineRequest(
  tenantId: string,
  actor: Actor,
  requestId: string,
  reason: unknown
): Promise<ApprovalRequest> {
  const decisionReason = requireText(reason, 'Say why the request is declined');
  const staffIssue = await staffIssueFor(tenantId, actor);
  return withTransactionAndAfter(async ({ db }) => {
    const request = await lockPendingRequest(db, tenantId, requestId);
    const handler = handlerFor(request.requestType);
    if (!handler.canApprove(actor.role, staffIssue)) {
      throw new AppError('You do not have permission to decline this request', 403);
    }
    const updated = await db.query(
      `UPDATE approval_requests
          SET status = 'declined', decided_by = $3, decided_at = now(), decision_reason = $4
        WHERE id = $1 AND tenant_id = $2
        RETURNING *`,
      [requestId, tenantId, actor.userId, decisionReason]
    );
    const decided = mapRequest(updated.rows[0]);
    await auditOn(
      db,
      tenantId,
      actor.userId,
      'approval.declined',
      'approval_request',
      requestId,
      { status: 'pending' },
      decisionAudit(decided, {
        decision: 'declined',
        decidedBy: actor.userId,
        decidedAt: new Date(decided.decidedAt as Date).toISOString(),
        // Only that there is one: the text stays in approval_requests, as audit_log can't be deleted.
        hasReason: true,
      })
    );
    logger.info('Approval declined', { tenantId, requestId, requestType: request.requestType });
    return decided;
  });
}

// ---------------------------------------------------------------------------
// Direct action (owner/admin, or staff issuing a certificate when allowed)
// ---------------------------------------------------------------------------

/**
 * The existing owner/admin endpoints (refund, void, refund credit, write
 * off, waive, record certificate, complete & issue) now run through here:
 * the same checks and the same change as before, plus an approval_requests
 * row that names the actor as both requester and approver (direct), and the
 * audit lines - all in one transaction. Returns exactly what the endpoint
 * returned before.
 */
const PRE_73_DIRECT_TYPES: ReadonlySet<RequestType> = new Set<RequestType>([
  'payment_refund',
  'payment_void',
  'credit_refund',
  'write_off',
  'fee_waiver',
  'certificate_issue',
]);

export async function actDirectly(
  tenantId: string,
  actor: Actor,
  input: NewRequestInput,
  outerDb?: Queryable
): Promise<unknown> {
  const handler = handlerFor(input?.requestType);
  if (!handler.canApprove(actor.role, await staffIssueFor(tenantId, actor))) {
    throw new AppError('You do not have permission to perform this action', 403);
  }
  // Shape checks (400) and plain reads, before any transaction opens - as
  // the endpoints did before §73.
  const n = await handler.normalize(outerDb ?? poolQueryable, tenantId, input, actor);
  return inTransaction(outerDb, async ({ db, afterCommit }) => {
    if (isAboutMoney(input.requestType)) await holdStudent(db, tenantId, n.studentId);
    const snapshot = await handler.snapshot(db, tenantId, n, true);
    // An endpoint that existed before §73 relies on the action's own checks,
    // which run under the same locks - so its errors (status codes and
    // wording) are exactly what it returned before. The two new direct
    // actions (correct a payment, void an issued certificate) have no such
    // history, and their checks live in checkRequestable only.
    if (!PRE_73_DIRECT_TYPES.has(input.requestType)) {
      await handler.checkProgram?.(db, tenantId, n, snapshot);
      handler.checkRequestable?.(snapshot, n);
    }
    const requestId = crypto.randomUUID();
    const outcome = await handler.apply({ db, tenantId, requestId, requestedBy: actor.userId, approver: actor, n, snapshot, afterCommit });
    if (isAboutMoney(input.requestType)) await settleExtraLessons(db, tenantId, n.studentId, actor.userId);
    const hash = snapshotHash(snapshot);
    const inserted = await db.query(
      `INSERT INTO approval_requests (id, tenant_id, request_type, subject_type, subject_id, student_id, amount,
                                      reason_code, note, details, snapshot, snapshot_hash, status, direct,
                                      requested_by, decided_by, decided_at, result)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12, 'approved', true,
               $13, $13, now(), $14::jsonb)
       RETURNING *`,
      [
        requestId,
        tenantId,
        input.requestType,
        n.subjectType,
        n.subjectId,
        n.studentId,
        n.amount,
        n.reasonCode,
        n.note,
        JSON.stringify(n.details),
        JSON.stringify(snapshot),
        hash,
        actor.userId,
        JSON.stringify(outcome.result),
      ]
    );
    const request = mapRequest(inserted.rows[0]);
    await auditOn(
      db,
      tenantId,
      actor.userId,
      'approval.approved',
      'approval_request',
      requestId,
      null,
      decisionAudit(request, {
        decision: 'approved',
        direct: true,
        decidedBy: actor.userId,
        decidedAt: new Date(request.decidedAt as Date).toISOString(),
        samePerson: true,
        snapshotHash: hash,
        result: outcome.result,
      })
    );
    return outcome.response;
  });
}

/**
 * Waives every outstanding fee of one lesson, on the caller's transaction,
 * each exactly as if waived by hand (§107): actor, reason and audit lines. A
 * fee that is paid, cleared or already waived is not touched.
 */
export async function waiveLessonFees(
  db: Queryable,
  tenantId: string,
  actor: Actor,
  lessonId: string,
  reason: string
): Promise<void> {
  const { rows } = await db.query(
    `SELECT id FROM fee_flags WHERE lesson_id = $1 AND tenant_id = $2 AND status = 'outstanding' ORDER BY id FOR UPDATE`,
    [lessonId, tenantId]
  );
  for (const { id } of rows) {
    await actDirectly(tenantId, actor, { requestType: 'fee_waiver', subjectId: id, note: reason }, db);
  }
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

export type ApprovalListView = 'waiting' | 'mine' | 'decided';

const LIST_COLUMNS = (tzParam: number, tenantParam: number) => `
  ar.*,
  s.full_name AS student_name,
  ((ar.requested_at AT TIME ZONE $${tzParam})::date)::text AS requested_on,
  CASE WHEN ar.decided_at IS NULL THEN NULL ELSE ((ar.decided_at AT TIME ZONE $${tzParam})::date)::text END AS decided_on,
  (SELECT u.full_name FROM users u WHERE u.id = ar.requested_by
     AND (EXISTS (SELECT 1 FROM user_tenant_memberships m WHERE m.user_id = u.id AND m.tenant_id = ar.tenant_id)
          OR EXISTS (SELECT 1 FROM role_history rh WHERE rh.user_id = u.id AND rh.tenant_id = ar.tenant_id))) AS requested_by_name,
  (SELECT u.full_name FROM users u WHERE u.id = ar.decided_by
     AND (EXISTS (SELECT 1 FROM user_tenant_memberships m WHERE m.user_id = u.id AND m.tenant_id = ar.tenant_id)
          OR EXISTS (SELECT 1 FROM role_history rh WHERE rh.user_id = u.id AND rh.tenant_id = ar.tenant_id))) AS decided_by_name,
  CASE WHEN ar.request_type = 'fee_waiver' THEN
    (SELECT i.full_name FROM fee_flags ff
       JOIN lessons l ON l.id = ff.lesson_id AND l.tenant_id = ff.tenant_id
       JOIN instructors i ON i.id = l.instructor_id AND i.tenant_id = ff.tenant_id
      WHERE ff.id = ar.subject_id AND ff.tenant_id = ar.tenant_id AND ff.payee = 'instructor') END AS owed_to_name,
  CASE WHEN ar.request_type = 'payment_void' THEN
    (SELECT fees.kind FROM ${feePaymentsSql(tenantParam)} fees WHERE fees.id = ar.subject_id) END AS fee_kind`;

function mapListItem(row: Record<string, unknown>): ApprovalRequestListItem {
  return {
    ...mapRequest(row),
    studentName: (row.student_name as string | null) ?? null,
    requestedByName: (row.requested_by_name as string | null) ?? null,
    decidedByName: (row.decided_by_name as string | null) ?? null,
    owedToName: (row.owed_to_name as string | null) ?? null,
    feeKind: (row.fee_kind as FeeKind | null) ?? null,
    requestedOn: row.requested_on as string,
    decidedOn: (row.decided_on as string | null) ?? null,
  };
}

/**
 * waiting: what the caller may decide (owner/admin: every pending request;
 *          staff: prepared certificates, only when the school allows it).
 * mine:    the caller's own requests, any status (staff see theirs here).
 * decided: recent decisions, owner/admin only (staff get their own).
 */
export async function listRequests(
  tenantId: string,
  actor: Actor,
  view: ApprovalListView,
  filter: { requestType?: string | null } = {}
): Promise<ApprovalRequestListItem[]> {
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const params: unknown[] = [tenantId, timezone];
  const where: string[] = ['ar.tenant_id = $1'];
  const isOwnerAdmin = OWNER_ADMIN_ONLY(actor.role);
  if (filter.requestType) {
    handlerFor(filter.requestType);
    params.push(filter.requestType);
    where.push(`ar.request_type = $${params.length}`);
  }
  let order = 'ar.requested_at DESC';
  if (view === 'waiting') {
    where.push(`ar.status = 'pending'`);
    if (!isOwnerAdmin) {
      if (actor.role !== 'staff' || !(await staffCanIssueCertificates(tenantId))) return [];
      where.push(`ar.request_type = 'certificate_issue'`);
    }
    order = 'ar.requested_at ASC';
  } else if (view === 'mine' || !isOwnerAdmin) {
    params.push(actor.userId);
    where.push(`ar.requested_by = $${params.length}`, 'ar.direct = false');
  } else {
    where.push(`ar.status <> 'pending'`, 'ar.direct = false');
    order = 'ar.decided_at DESC';
  }
  const result = await query(
    `SELECT ${LIST_COLUMNS(2, 1)}
       FROM approval_requests ar
       LEFT JOIN students s ON s.id = ar.student_id AND s.tenant_id = ar.tenant_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${order}
      LIMIT 200`,
    params
  );
  return result.rows.map(mapListItem);
}

/** Counts for the sidebar badge: waiting for the caller, and their own open requests. */
export async function getSummary(tenantId: string, actor: Actor): Promise<{ waiting: number; myPending: number }> {
  const waiting = (await listRequests(tenantId, actor, 'waiting')).length;
  const mine = await query(
    `SELECT count(*) AS n FROM approval_requests
      WHERE tenant_id = $1 AND requested_by = $2 AND status = 'pending'`,
    [tenantId, actor.userId]
  );
  return { waiting, myPending: Number(mine.rows[0].n) };
}

/** One request, for the approve screen. Staff may read only their own (or a certificate they may decide). */
export async function getRequest(tenantId: string, actor: Actor, requestId: string): Promise<ApprovalRequestListItem> {
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const result = await query(
    `SELECT ${LIST_COLUMNS(3, 2)}
       FROM approval_requests ar
       LEFT JOIN students s ON s.id = ar.student_id AND s.tenant_id = ar.tenant_id
      WHERE ar.id = $1 AND ar.tenant_id = $2`,
    [requestId, tenantId, timezone]
  );
  if (result.rows.length === 0) throw new AppError('Request not found', 404);
  const item = mapListItem(result.rows[0]);
  if (!OWNER_ADMIN_ONLY(actor.role) && item.requestedBy !== actor.userId) {
    const mayDecide = item.requestType === 'certificate_issue' && actor.role === 'staff' && (await staffCanIssueCertificates(tenantId));
    if (!mayDecide) throw new AppError('Request not found', 404);
  }
  return item;
}

export { VOID_REASON_CODES };
