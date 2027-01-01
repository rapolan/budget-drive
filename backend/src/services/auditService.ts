/**
 * Audit log (docs/ARCHITECTURE.md §72) - append-only.
 *
 * The audit_log table refuses UPDATE, DELETE and TRUNCATE at the database
 * level (migration 013), so a row written here can never be changed or
 * removed. Written in the SAME transaction (or statement) as the change it
 * records, so a change without its log line - or a log line for a change
 * that rolled back - cannot happen.
 *
 * Role changes are logged by the database itself (the
 * membership_role_history_sync trigger), with the acting user read from
 * the `app.actor_user_id` setting - see actorCte below.
 *
 * Every read filters by tenant_id.
 */

import { query } from '../config/database';
import { Queryable, poolQueryable } from './balanceService';
import { keysToCamel } from '../utils/caseConversion';

export type AuditAction =
  | 'role.change'
  | 'fee_flag.paid_to_instructor'
  | 'fee_flag.paid_to_instructor_undone'
  // The payment of a school's fee was voided (§67). balanceService reads this line.
  | 'fee_flag.unpaid_after_void'
  // The after-lesson note (§72): that it was written, changed, cleared or its
  // text removed, never the text. Lines from before migration 018 have it.
  | 'lesson.instructor_note'
  // Every change of a lesson (§107), written by lessonAudit.ts: facts only.
  | 'lesson.booked'
  | 'lesson.moved'
  | 'lesson.details_changed'
  | 'lesson.completed'
  | 'lesson.no_show'
  | 'lesson.cancelled'
  | 'lesson.corrected'
  // Every payment (§107), written by paymentAudit.ts: facts only.
  | 'payment.recorded'
  | 'payment.received'
  | 'payment.details_changed'
  | 'payment.refunded'
  | 'payment.voided'
  | 'payment.corrected'
  | 'credit.refunded'
  // Approvals (§73): every request, decision and what it did.
  | 'approval.requested'
  | 'approval.approved'
  | 'approval.declined'
  | 'balance.written_off'
  | 'fee_flag.waived'
  // With the version and the facts of its fingerprint (§125).
  | 'certificate.issued'
  | 'certificate.voided'
  | 'certificate.blank_voided'
  | 'setting.staff_can_issue_certificates'
  // Certificate stock (§74): every batch received and every serial's change.
  | 'certificate_stock.received'
  | 'certificate_stock.handed_out'
  | 'certificate_stock.returned'
  | 'certificate_stock.issued'
  | 'certificate_stock.voided'
  | 'certificate_stock.lost_stolen'
  // Student details filled or corrected from a certificate worksheet (§74):
  // which fields changed, never their values.
  | 'student.details_updated'
  // The archive (§124): the seal's hash, and the facts it was made from.
  | 'student.archived'
  // A completed program (§125): its hash, the version and the facts.
  | 'enrollment.completed'
  // An active program withdrawn, by itself or by dropping the student (then with
  // the drop's id). Never the reason (§135).
  | 'enrollment.withdrawn'
  // A completed or withdrawn program made active again (§11): the status before
  // and after, and the completion date that was cleared. Never the reason.
  | 'enrollment.reopened'
  // Extra lessons after finishing (§135): the app's own start, end and "again",
  // by whoever made the change that led to it.
  | 'enrollment.extra_started'
  | 'enrollment.extra_ended'
  | 'enrollment.extra_running_again'
  // Hours from another school (§123), with the whole entry.
  | 'other_school_hours.added'
  | 'other_school_hours.removed';

export type AuditSubjectType =
  | 'user'
  | 'fee_flag'
  | 'lesson'
  | 'approval_request'
  | 'payment'
  | 'student'
  | 'enrollment'
  | 'certificate'
  | 'tenant'
  | 'certificate_stock_batch'
  | 'certificate_stock_serial';

export interface AuditEntry {
  id: string;
  tenantId: string;
  actorUserId: string | null;
  action: AuditAction;
  subjectType: AuditSubjectType;
  subjectId: string;
  oldValue: Record<string, unknown> | null;
  newValue: Record<string, unknown> | null;
  createdAt: Date;
}

export const recordAudit = async (
  entry: {
    tenantId: string;
    actorUserId: string | null | undefined;
    action: AuditAction;
    subjectType: AuditSubjectType;
    subjectId: string;
    oldValue: Record<string, unknown> | null;
    newValue: Record<string, unknown> | null;
  },
  db: Queryable = poolQueryable
): Promise<void> => {
  // The time the line is written, not when its transaction began: two people who
  // change one record wait for each other, and the lines must read in that order.
  await db.query(
    `INSERT INTO audit_log (tenant_id, actor_user_id, action, subject_type, subject_id, old_value, new_value, created_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, clock_timestamp())`,
    [
      entry.tenantId,
      entry.actorUserId ?? null,
      entry.action,
      entry.subjectType,
      entry.subjectId,
      entry.oldValue === null ? null : JSON.stringify(entry.oldValue),
      entry.newValue === null ? null : JSON.stringify(entry.newValue),
    ]
  );
};

/** A subject's audit trail, oldest first. */
export const getAuditForSubject = async (
  tenantId: string,
  subjectType: AuditSubjectType,
  subjectId: string
): Promise<AuditEntry[]> => {
  const result = await query(
    `SELECT * FROM audit_log
     WHERE tenant_id = $1 AND subject_type = $2 AND subject_id = $3
     ORDER BY created_at ASC, id ASC`,
    [tenantId, subjectType, subjectId]
  );
  return result.rows.map(keysToCamel) as AuditEntry[];
};

/**
 * A CTE that sets `app.actor_user_id` for the rest of this statement's
 * transaction, so the membership trigger records who made a role change
 * (role_history.granted_by, audit_log.actor_user_id). Reference it in the
 * statement (`UPDATE ... FROM actor`, `DELETE ... USING actor`, `INSERT
 * ... SELECT ... FROM actor`) - an unreferenced CTE is never evaluated.
 * is_local = true: the setting ends with the transaction, so it never
 * leaks to the next query on the same pooled connection.
 */
export const actorCte = (paramIndex: number): string =>
  `actor AS (SELECT set_config('app.actor_user_id', COALESCE($${paramIndex}::text, ''), true) AS actor_user_id)`;
