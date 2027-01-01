/**
 * Certificate stock, kept in step with the certificate records
 * (feat/certificate-inventory, docs/ARCHITECTURE.md §74).
 *
 * certificateService calls these from its three write paths, on the same
 * transaction as the certificate row itself, so a certificate and its stock
 * serial change together or not at all:
 *
 *   insertIssuedCertificateRow -> checkStockBeforeIssue + markStockIssued
 *   recordVoidOn (blank void)  -> checkStockBeforeBlankVoid + markStockBlankVoided
 *   voidIssuedCertificateTx    -> markStockIssuedCertificateVoided
 *
 * A serial no batch covers is left alone: certificates recorded before the
 * school entered its stock, or for a serial it never entered, record exactly
 * as before. Nothing here changes a certificate row, its fingerprint or how
 * it is voided - it only refuses a serial the stock says can't be used
 * (lost or stolen, used on paper before BDP, a different form type) and
 * moves the serial's own state.
 *
 * Deliberately imports nothing from certificateService (it is imported BY
 * it). Every query filters by tenant_id.
 */

import { AppError } from '../middleware/errorHandler';
import { Queryable } from './balanceService';
import { recordAudit } from './auditService';
import { formLabel } from '../utils/certificateSerial';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone } from '../utils/tenantTime';

export type StockState = 'in_office' | 'with_instructor' | 'issued' | 'voided' | 'lost_stolen' | 'issued_before_bdp';

export interface StockSerialRow {
  id: string;
  tenant_id: string;
  batch_id: string;
  serial_number: string;
  serial_seq: string;
  form_type: string;
  state: StockState;
  instructor_id: string | null;
  held_since: Date | null;
  last_holder_instructor_id: string | null;
  certificate_id: string | null;
  state_note: string | null;
  spoiled_returned: boolean | null;
  version: number;
}

export const STATE_LABELS: Record<StockState, string> = {
  in_office: 'In office',
  with_instructor: 'With instructor',
  issued: 'Issued',
  voided: 'Voided',
  lost_stolen: 'Lost or stolen',
  issued_before_bdp: 'Issued before this app',
};

/** Why a serial in this state can't be used for a new certificate or void. */
export function unusableReason(row: Pick<StockSerialRow, 'serial_number' | 'state'>): string | null {
  switch (row.state) {
    case 'in_office':
    case 'with_instructor':
      return null;
    case 'lost_stolen':
      return `${row.serial_number} was reported lost or stolen. It can't be used.`;
    case 'issued_before_bdp':
      return `${row.serial_number} was already issued on paper before this app.`;
    case 'issued':
      return `${row.serial_number} has already been issued.`;
    case 'voided':
      return `${row.serial_number} has already been voided.`;
  }
}

/** The stock row for a serial, locked for this transaction; null if no batch covers it. */
export async function lockStockSerial(db: Queryable, tenantId: string, serialNumber: string): Promise<StockSerialRow | null> {
  const result = await db.query(
    `SELECT * FROM certificate_stock_serials WHERE tenant_id = $1 AND serial_number = $2 FOR UPDATE`,
    [tenantId, serialNumber.trim().toUpperCase()]
  );
  return (result.rows[0] as StockSerialRow | undefined) ?? null;
}

async function schoolToday(db: Queryable, tenantId: string): Promise<string> {
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  return (await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS today`, [timezone])).rows[0].today as string;
}

export interface StockChange {
  state: StockState;
  instructorId?: string | null;
  heldSince?: 'now' | null;
  lastHolderInstructorId?: string | null;
  certificateId?: string | null;
  stateOn?: string | null;
  stateNote?: string | null;
  spoiledReturned?: boolean | null;
}

export type StockAuditAction =
  | 'certificate_stock.handed_out'
  | 'certificate_stock.returned'
  | 'certificate_stock.issued'
  | 'certificate_stock.voided'
  | 'certificate_stock.lost_stolen';

/**
 * Moves one locked serial to a new state: version + 1, who and when, and an
 * audit line (old -> new) on the same transaction. The database guard
 * (migration 016) refuses any path not allowed.
 */
export async function applyStockChange(
  db: Queryable,
  row: StockSerialRow,
  change: StockChange,
  actorUserId: string | null,
  action: StockAuditAction,
  extraAudit: Record<string, unknown> = {}
): Promise<StockSerialRow> {
  const result = await db.query(
    `UPDATE certificate_stock_serials
        SET state = $3,
            instructor_id = $4,
            held_since = CASE WHEN $5::text = 'now' THEN now() ELSE NULL END,
            last_holder_instructor_id = $6,
            certificate_id = $7,
            state_on = $8::date,
            state_note = $9,
            spoiled_returned = $10,
            state_changed_at = now(),
            state_changed_by = $11,
            version = version + 1
      WHERE id = $1 AND tenant_id = $2
      RETURNING *`,
    [
      row.id,
      row.tenant_id,
      change.state,
      change.instructorId ?? null,
      change.heldSince ?? null,
      change.lastHolderInstructorId !== undefined ? change.lastHolderInstructorId : row.last_holder_instructor_id,
      change.certificateId !== undefined ? change.certificateId : row.certificate_id,
      change.stateOn ?? null,
      change.stateNote ?? null,
      change.spoiledReturned ?? null,
      actorUserId,
    ]
  );
  const updated = result.rows[0] as StockSerialRow;
  await recordAudit(
    {
      tenantId: row.tenant_id,
      actorUserId,
      action,
      subjectType: 'certificate_stock_serial',
      subjectId: row.id,
      oldValue: { serialNumber: row.serial_number, state: row.state, instructorId: row.instructor_id, version: row.version },
      newValue: {
        serialNumber: updated.serial_number,
        state: updated.state,
        instructorId: updated.instructor_id,
        certificateId: updated.certificate_id,
        version: updated.version,
        ...extraAudit,
      },
    },
    db
  );
  return updated;
}

/**
 * Before a certificate is issued on `serialNumber`: if stock covers the
 * serial, it must be unused and of the certificate's own form type. Locks
 * the row (returned for markStockIssued); null when no batch covers it.
 */
export async function checkStockBeforeIssue(
  db: Queryable,
  tenantId: string,
  serialNumber: string,
  formType: string
): Promise<StockSerialRow | null> {
  const row = await lockStockSerial(db, tenantId, serialNumber);
  if (!row) return null;
  const reason = unusableReason(row);
  if (reason) throw new AppError(reason, 409);
  if (row.form_type !== formType) {
    throw new AppError(
      `${row.serial_number} is a ${formLabel(row.form_type)} form; this certificate is a ${formLabel(formType)}.`,
      400
    );
  }
  return row;
}

/** After the certificate row is written: the serial is issued, pointing at it. */
export async function markStockIssued(
  db: Queryable,
  row: StockSerialRow,
  certificate: { id: string; issueDate: string; issuedByInstructorId: string | null },
  actorUserId: string | null
): Promise<void> {
  await applyStockChange(
    db,
    row,
    {
      state: 'issued',
      lastHolderInstructorId: row.instructor_id ?? certificate.issuedByInstructorId ?? row.last_holder_instructor_id,
      certificateId: certificate.id,
      stateOn: certificate.issueDate,
    },
    actorUserId,
    'certificate_stock.issued'
  );
}

/** Before a blank void is recorded on `serialNumber`. Null when no batch covers it. */
export async function checkStockBeforeBlankVoid(
  db: Queryable,
  tenantId: string,
  serialNumber: string
): Promise<StockSerialRow | null> {
  const row = await lockStockSerial(db, tenantId, serialNumber);
  if (!row) return null;
  const reason = unusableReason(row);
  if (reason) throw new AppError(reason, 409);
  return row;
}

export interface BlankVoidStockDetails {
  // The instructor whose worksheet reported it (else whoever held it).
  instructorId?: string | null;
  spoiledReturned?: boolean | null;
}

export async function markStockBlankVoided(
  db: Queryable,
  row: StockSerialRow,
  voidRecord: { id: string; reason: string; voidDate: string },
  actorUserId: string | null,
  details: BlankVoidStockDetails = {}
): Promise<void> {
  await applyStockChange(
    db,
    row,
    {
      state: 'voided',
      lastHolderInstructorId: row.instructor_id ?? details.instructorId ?? row.last_holder_instructor_id,
      certificateId: voidRecord.id,
      stateOn: voidRecord.voidDate,
      stateNote: voidRecord.reason,
      spoiledReturned: details.spoiledReturned ?? null,
    },
    actorUserId,
    'certificate_stock.voided'
  );
}

/** An issued certificate was voided: its serial is voided too (no-op if no batch covers it). */
export async function markStockIssuedCertificateVoided(
  db: Queryable,
  tenantId: string,
  certificate: { id: string; serialNumber: string },
  reason: string,
  actorUserId: string | null
): Promise<void> {
  const row = await lockStockSerial(db, tenantId, certificate.serialNumber);
  if (!row || row.state !== 'issued' || row.certificate_id !== certificate.id) return;
  await applyStockChange(
    db,
    row,
    {
      state: 'voided',
      lastHolderInstructorId: row.last_holder_instructor_id,
      certificateId: row.certificate_id,
      stateOn: await schoolToday(db, tenantId),
      stateNote: reason,
      spoiledReturned: null,
    },
    actorUserId,
    'certificate_stock.voided',
    { issuedCertificateVoided: true }
  );
}
