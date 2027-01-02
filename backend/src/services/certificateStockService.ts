/**
 * Certificate inventory (feat/certificate-inventory, docs/ARCHITECTURE.md §74).
 *
 * The school's stock of DMV certificate forms (DL 400B / 400C / 400D), one
 * row per printed form, from the moment a shipment arrives to the moment the
 * form is issued, voided or reported lost:
 *
 *   receive     owner/admin enter a batch (form type, first-last serial)
 *   hand out    office gives DL 400D forms to an instructor; return them
 *   worksheet   office records what the instructor did with each form:
 *               issued (through the EXISTING certificate path), voided, or
 *               still with the instructor
 *   lost/stolen owner only, final
 *   reconcile   per batch: received = in office + with instructors + issued
 *               + issued before BDP + voided + lost
 *   DL 803      per batch, from stored fields only
 *
 * Every change locks the serial rows (ordered, FOR UPDATE), checks the
 * version the caller read (409 SERIAL_CHANGED when someone else changed it
 * first), moves the state through certificateStockHooks.applyStockChange
 * (version + 1 and an audit line) and commits together. The database guard
 * (migration 016) refuses any path the rules don't allow.
 *
 * Every query filters by tenant_id. Instructors never get a DOB, permit
 * number, address or student id here; viewers get no student data at all.
 */

import { getClient, query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { isValidUUID } from '../middleware/validate';
import { createLogger } from '../utils/logger';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone } from '../utils/tenantTime';
import { recordAudit } from './auditService';
import { Queryable, poolQueryable } from './balanceService';
import { csvCell } from '../utils/csvFormatting';
import {
  HAND_OUT_FORM_TYPE,
  HELD_TOO_LONG_DAYS,
  MAX_BATCH_SIZE,
  STOCK_FORM_TYPES,
  SerialRange,
  formLabel,
  isHeldTooLong,
  isStockFormType,
  parseSerial,
  parseSerialRange,
} from '../utils/certificateSerial';
import {
  STATE_LABELS,
  StockSerialRow,
  StockState,
  applyStockChange,
  unusableReason,
} from './certificateStockHooks';
import * as approvalService from './approvalService';
import * as studentService from './studentService';
import { getCertificateChecklist, recordVoid, refuseIfWithdrawn } from './certificateService';
import { sameSchool } from './otherSchoolHoursReads';
import type { OtherSchoolHours } from '../types';
import { UserRole } from '../types';

const logger = createLogger('CertificateStockService');

export const SERIAL_CHANGED = 'SERIAL_CHANGED';
export const SERIAL_NOT_ASSIGNED = 'SERIAL_NOT_ASSIGNED';

/** The most serials one hand-out / return / lost report / suggestion may name. */
const MAX_SERIALS_PER_CALL = 100;

export interface Actor {
  userId: string;
  role: UserRole;
}

/** A serial as the caller last read it: the change is refused if it moved since. */
export interface SerialRef {
  serialNumber: string;
  expectedVersion: number;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

async function withTransaction<T>(fn: (db: Queryable) => Promise<T>): Promise<T> {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function timezoneOf(tenantId: string): Promise<string> {
  return resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
}

async function schoolToday(db: Queryable, timezone: string): Promise<string> {
  return (await db.query(`SELECT (now() AT TIME ZONE $1)::date::text AS today`, [timezone])).rows[0].today as string;
}

function isSchoolDay(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
    new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
  );
}

function requireText(value: unknown, message: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) throw new AppError(message, 400);
  return text;
}

function requireUuid(value: unknown, label: string): string {
  if (typeof value !== 'string' || !isValidUUID(value)) {
    throw new AppError(`${label} is not valid`, 400);
  }
  return value;
}

function requireFormType(value: unknown): (typeof STOCK_FORM_TYPES)[number] {
  if (!isStockFormType(value)) {
    throw new AppError(`Choose a form type: ${STOCK_FORM_TYPES.map(formLabel).join(', ')}`, 400);
  }
  return value;
}

/** The refs a request names: present, unique, each with the version read. */
function parseRefs(value: unknown): SerialRef[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new AppError('Choose at least one form', 400);
  }
  if (value.length > MAX_SERIALS_PER_CALL) {
    throw new AppError(`Choose at most ${MAX_SERIALS_PER_CALL} forms at a time`, 400);
  }
  const seen = new Set<string>();
  return value.map((raw) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const serialNumber = parseSerial(r.serialNumber).serial;
    if (seen.has(serialNumber)) throw new AppError(`${serialNumber} is listed twice`, 400);
    seen.add(serialNumber);
    if (!Number.isInteger(r.expectedVersion)) {
      throw new AppError(`Look ${serialNumber} up again before changing it`, 400);
    }
    return { serialNumber, expectedVersion: r.expectedVersion as number };
  });
}

/**
 * Locks the named serials of THIS school, in serial order (so two requests
 * never deadlock), and checks each against the version the caller read.
 * A serial the school has no stock row for is a 400.
 */
async function lockRefs(db: Queryable, tenantId: string, refs: SerialRef[]): Promise<Map<string, StockSerialRow>> {
  const result = await db.query(
    `SELECT * FROM certificate_stock_serials
      WHERE tenant_id = $1 AND serial_number = ANY($2::text[])
      ORDER BY serial_number
      FOR UPDATE`,
    [tenantId, refs.map((r) => r.serialNumber)]
  );
  const rows = new Map<string, StockSerialRow>(result.rows.map((r: StockSerialRow) => [r.serial_number, r]));
  for (const ref of refs) {
    const row = rows.get(ref.serialNumber);
    if (!row) {
      throw new AppError(`${ref.serialNumber} is not in this school's certificate stock`, 400);
    }
  }
  return rows;
}

function checkVersion(row: StockSerialRow, expectedVersion: number): void {
  if (row.version !== expectedVersion) {
    throw new AppError(
      `${row.serial_number} was changed by someone else a moment ago. Refresh and try again.`,
      409,
      undefined,
      SERIAL_CHANGED,
      { serialNumber: row.serial_number, state: row.state, version: row.version }
    );
  }
}

/**
 * Serials named by a certificate request still waiting for approval (a
 * prepared issue, or a void's reissue). While one waits, its form can't be
 * returned, handed out, recorded again or marked lost.
 */
async function pendingApprovalSerials(db: Queryable, tenantId: string, serials: string[]): Promise<Set<string>> {
  if (serials.length === 0) return new Set();
  const result = await db.query(
    `SELECT DISTINCT s AS serial_number FROM (
       SELECT upper(trim(details->>'serialNumber')) AS s
         FROM approval_requests
        WHERE tenant_id = $1 AND status = 'pending' AND request_type = 'certificate_issue'
       UNION ALL
       SELECT upper(trim(details->'reissue'->>'serialNumber')) AS s
         FROM approval_requests
        WHERE tenant_id = $1 AND status = 'pending' AND request_type = 'certificate_void'
     ) p
     WHERE s = ANY($2::text[])`,
    [tenantId, serials]
  );
  return new Set(result.rows.map((r: { serial_number: string }) => r.serial_number));
}

function refusePending(row: StockSerialRow, pending: Set<string>): void {
  if (pending.has(row.serial_number)) {
    throw new AppError(`${row.serial_number} has a certificate waiting for approval. Approve or decline it first.`, 409);
  }
}

async function instructorName(db: Queryable, tenantId: string, instructorId: string): Promise<string> {
  const result = await db.query(`SELECT full_name FROM instructors WHERE id = $1 AND tenant_id = $2`, [
    instructorId,
    tenantId,
  ]);
  if (result.rows.length === 0) throw new AppError('Instructor not found', 404);
  return result.rows[0].full_name as string;
}

const STUDENT_NAME_SQL = `COALESCE(NULLIF(trim(st.full_name), ''), trim(concat_ws(' ', st.first_name, st.last_name)))`;

// ---------------------------------------------------------------------------
// Receive
// ---------------------------------------------------------------------------

export interface BatchInput {
  formType?: unknown;
  firstSerial?: unknown;
  lastSerial?: unknown;
  receivedOn?: unknown;
  issuedBeforeBdp?: { firstSerial?: unknown; lastSerial?: unknown } | null;
}

interface CheckedBatch {
  formType: (typeof STOCK_FORM_TYPES)[number];
  range: SerialRange;
  receivedOn: string;
  before: SerialRange | null;
}

async function checkBatch(db: Queryable, tenantId: string, input: BatchInput): Promise<CheckedBatch> {
  const formType = requireFormType(input.formType);
  const range = parseSerialRange(input.firstSerial, input.lastSerial, MAX_BATCH_SIZE);
  if (!isSchoolDay(input.receivedOn)) {
    throw new AppError('Enter the date the forms were received (YYYY-MM-DD)', 400);
  }
  const today = await schoolToday(db, await timezoneOf(tenantId));
  if (input.receivedOn > today) {
    throw new AppError('The date received cannot be in the future', 400);
  }
  let before: SerialRange | null = null;
  const b = input.issuedBeforeBdp;
  if (b !== null && b !== undefined) {
    before = parseSerialRange(b.firstSerial, b.lastSerial, MAX_BATCH_SIZE);
    if (
      before.prefix !== range.prefix ||
      before.digitCount !== range.digitCount ||
      before.firstNumber < range.firstNumber ||
      before.lastNumber > range.lastNumber
    ) {
      throw new AppError(
        `The forms issued on paper (${before.firstSerial}-${before.lastSerial}) must be inside this batch (${range.firstSerial}-${range.lastSerial}).`,
        400
      );
    }
  }
  // Overlap: same letters and the numbers meet, whatever the form type or
  // digit count (§74 decision) - within this school only.
  const overlap = await db.query(
    `SELECT first_serial, last_serial, form_type FROM certificate_stock_batches
      WHERE tenant_id = $1 AND serial_prefix = $2 AND first_number <= $4 AND $3 <= last_number
      ORDER BY first_number LIMIT 1`,
    [tenantId, range.prefix, range.firstNumber, range.lastNumber]
  );
  if (overlap.rows.length > 0) {
    const o = overlap.rows[0];
    throw new AppError(
      `${range.firstSerial}-${range.lastSerial} overlaps a batch already entered (${formLabel(o.form_type)} ${o.first_serial}-${o.last_serial}).`,
      409
    );
  }
  return { formType, range, receivedOn: input.receivedOn, before };
}

export interface BatchPreview {
  formType: string;
  firstSerial: string;
  lastSerial: string;
  quantity: number;
  issuedBeforeBdpQuantity: number;
}

function previewOf(c: CheckedBatch): BatchPreview {
  return {
    formType: c.formType,
    firstSerial: c.range.firstSerial,
    lastSerial: c.range.lastSerial,
    quantity: c.range.quantity,
    issuedBeforeBdpQuantity: c.before ? c.before.quantity : 0,
  };
}

/** The count (and every check) before saving; writes nothing. */
export async function previewBatch(tenantId: string, input: BatchInput): Promise<BatchPreview> {
  return previewOf(await checkBatch(poolQueryable, tenantId, input ?? {}));
}

export interface StockBatch {
  id: string;
  formType: string;
  firstSerial: string;
  lastSerial: string;
  quantity: number;
  receivedOn: string;
  receivedByName: string | null;
  createdAt: string;
}

export async function receiveBatch(tenantId: string, actor: Actor, input: BatchInput): Promise<StockBatch & { issuedBeforeBdpQuantity: number }> {
  return withTransaction(async (db) => {
    // One receive at a time per school, so two overlapping batches can't
    // both pass the overlap check (UNIQUE(tenant_id, serial_number) is the
    // backstop).
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('certificate_stock:' || $1::text))`, [tenantId]);
    const c = await checkBatch(db, tenantId, input ?? {});
    const inserted = await db.query(
      `INSERT INTO certificate_stock_batches
         (tenant_id, form_type, serial_prefix, digit_count, first_number, last_number, first_serial, last_serial,
          quantity, received_on, received_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING id, form_type, first_serial, last_serial, quantity, received_on::text AS received_on, created_at`,
      [
        tenantId,
        c.formType,
        c.range.prefix,
        c.range.digitCount,
        c.range.firstNumber,
        c.range.lastNumber,
        c.range.firstSerial,
        c.range.lastSerial,
        c.range.quantity,
        c.receivedOn,
        actor.userId,
      ]
    );
    const batch = inserted.rows[0];
    try {
      await db.query(
        `INSERT INTO certificate_stock_serials (tenant_id, batch_id, serial_number, serial_seq, form_type, state)
         SELECT $1, $2, $3 || lpad(n::text, $4, '0'), n, $5,
                CASE WHEN $6::bigint IS NOT NULL AND n BETWEEN $6::bigint AND $7::bigint
                     THEN 'issued_before_bdp' ELSE 'in_office' END
           FROM generate_series($8::bigint, $9::bigint) AS n`,
        [
          tenantId,
          batch.id,
          c.range.prefix,
          c.range.digitCount,
          c.formType,
          c.before ? c.before.firstNumber : null,
          c.before ? c.before.lastNumber : null,
          c.range.firstNumber,
          c.range.lastNumber,
        ]
      );
    } catch (err) {
      if ((err as { code?: string }).code === '23505') {
        throw new AppError(`${c.range.firstSerial}-${c.range.lastSerial} overlaps serials already in stock.`, 409);
      }
      throw err;
    }
    await recordAudit(
      {
        tenantId,
        actorUserId: actor.userId,
        action: 'certificate_stock.received',
        subjectType: 'certificate_stock_batch',
        subjectId: batch.id,
        oldValue: null,
        newValue: {
          formType: c.formType,
          firstSerial: c.range.firstSerial,
          lastSerial: c.range.lastSerial,
          quantity: c.range.quantity,
          receivedOn: c.receivedOn,
          issuedBeforeBdp: c.before ? { firstSerial: c.before.firstSerial, lastSerial: c.before.lastSerial, quantity: c.before.quantity } : null,
        },
      },
      db
    );
    logger.info('Certificate stock received', { tenantId, batchId: batch.id, quantity: c.range.quantity });
    return {
      id: batch.id,
      formType: batch.form_type,
      firstSerial: batch.first_serial,
      lastSerial: batch.last_serial,
      quantity: Number(batch.quantity),
      receivedOn: batch.received_on,
      receivedByName: null,
      createdAt: new Date(batch.created_at).toISOString(),
      issuedBeforeBdpQuantity: c.before ? c.before.quantity : 0,
    };
  });
}

// ---------------------------------------------------------------------------
// Read: summary / reconcile, serials, held, next
// ---------------------------------------------------------------------------

export interface StockCounts {
  inOffice: number;
  withInstructor: number;
  issued: number;
  issuedBeforeBdp: number;
  voided: number;
  lostStolen: number;
}

export interface BatchSummary extends StockBatch {
  counts: StockCounts;
  addsUp: boolean;
}

export interface HeldSerial {
  serialNumber: string;
  expectedVersion: number;
  formType: string;
  heldSince: string;   // school day handed out
  daysHeld: number;    // school calendar days
  heldTooLong: boolean;
  pendingApproval: boolean;
}

export interface InstructorHolding {
  instructorId: string;
  instructorName: string;
  count: number;
  heldTooLongCount: number;
  serials: HeldSerial[];
}

/** Forms with instructors, by the school's calendar day (§74: over 45 = 46+). */
async function heldRows(db: Queryable, tenantId: string, timezone: string, instructorId: string | null) {
  const result = await db.query(
    `SELECT s.serial_number, s.version, s.form_type, s.instructor_id, i.full_name AS instructor_name,
            (s.held_since AT TIME ZONE $2)::date::text AS held_since,
            ((now() AT TIME ZONE $2)::date - (s.held_since AT TIME ZONE $2)::date) AS days_held
       FROM certificate_stock_serials s
       JOIN instructors i ON i.id = s.instructor_id AND i.tenant_id = s.tenant_id
      WHERE s.tenant_id = $1 AND s.state = 'with_instructor'
        AND ($3::uuid IS NULL OR s.instructor_id = $3::uuid)
      ORDER BY i.full_name, s.instructor_id, s.serial_number`,
    [tenantId, timezone, instructorId]
  );
  const pending = await pendingApprovalSerials(
    db,
    tenantId,
    result.rows.map((r: { serial_number: string }) => r.serial_number)
  );
  return result.rows.map((r: Record<string, unknown>) => {
    const daysHeld = Number(r.days_held);
    return {
      instructorId: r.instructor_id as string,
      instructorName: r.instructor_name as string,
      serial: {
        serialNumber: r.serial_number as string,
        expectedVersion: Number(r.version),
        formType: r.form_type as string,
        heldSince: r.held_since as string,
        daysHeld,
        heldTooLong: isHeldTooLong(daysHeld),
        pendingApproval: pending.has(r.serial_number as string),
      } satisfies HeldSerial,
    };
  });
}

function groupByInstructor(rows: Awaited<ReturnType<typeof heldRows>>): InstructorHolding[] {
  const out = new Map<string, InstructorHolding>();
  for (const r of rows) {
    let h = out.get(r.instructorId);
    if (!h) {
      h = { instructorId: r.instructorId, instructorName: r.instructorName, count: 0, heldTooLongCount: 0, serials: [] };
      out.set(r.instructorId, h);
    }
    h.count++;
    if (r.serial.heldTooLong) h.heldTooLongCount++;
    h.serials.push(r.serial);
  }
  return [...out.values()];
}

function batchFromRow(r: Record<string, unknown>): BatchSummary {
  const counts: StockCounts = {
    inOffice: Number(r.in_office),
    withInstructor: Number(r.with_instructor),
    issued: Number(r.issued),
    issuedBeforeBdp: Number(r.issued_before_bdp),
    voided: Number(r.voided),
    lostStolen: Number(r.lost_stolen),
  };
  const quantity = Number(r.quantity);
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return {
    id: r.id as string,
    formType: r.form_type as string,
    firstSerial: r.first_serial as string,
    lastSerial: r.last_serial as string,
    quantity,
    receivedOn: r.received_on as string,
    receivedByName: (r.received_by_name as string | null) ?? null,
    createdAt: new Date(r.created_at as string).toISOString(),
    counts,
    addsUp: total === quantity,
  };
}

const BATCH_SELECT = `
  SELECT b.id, b.form_type, b.first_serial, b.last_serial, b.quantity, b.received_on::text AS received_on, b.created_at,
         u.full_name AS received_by_name,
         count(s.id) FILTER (WHERE s.state = 'in_office')::int         AS in_office,
         count(s.id) FILTER (WHERE s.state = 'with_instructor')::int   AS with_instructor,
         count(s.id) FILTER (WHERE s.state = 'issued')::int            AS issued,
         count(s.id) FILTER (WHERE s.state = 'issued_before_bdp')::int AS issued_before_bdp,
         count(s.id) FILTER (WHERE s.state = 'voided')::int            AS voided,
         count(s.id) FILTER (WHERE s.state = 'lost_stolen')::int       AS lost_stolen
    FROM certificate_stock_batches b
    LEFT JOIN certificate_stock_serials s ON s.batch_id = b.id AND s.tenant_id = b.tenant_id
    LEFT JOIN users u ON u.id = b.received_by`;

export interface StockSummary {
  batches: BatchSummary[];
  withInstructors: InstructorHolding[];
  heldTooLongDays: number;
  totals: StockCounts & { received: number };
}

/** The Stock page: every batch reconciled, and who holds what (no student data). */
export async function getSummary(tenantId: string): Promise<StockSummary> {
  const db = poolQueryable;
  const timezone = await timezoneOf(tenantId);
  const batches = (
    await db.query(`${BATCH_SELECT} WHERE b.tenant_id = $1 GROUP BY b.id, u.full_name ORDER BY b.received_on DESC, b.first_serial`, [tenantId])
  ).rows.map(batchFromRow);
  const totals = batches.reduce(
    (t, b) => {
      t.received += b.quantity;
      for (const k of Object.keys(b.counts) as (keyof StockCounts)[]) t[k] += b.counts[k];
      return t;
    },
    { received: 0, inOffice: 0, withInstructor: 0, issued: 0, issuedBeforeBdp: 0, voided: 0, lostStolen: 0 }
  );
  return {
    batches,
    withInstructors: groupByInstructor(await heldRows(db, tenantId, timezone, null)),
    heldTooLongDays: HELD_TOO_LONG_DAYS,
    totals,
  };
}

export interface HeldTooLongSummary {
  count: number;
  days: number;
  instructors: { instructorId: string; instructorName: string; count: number }[];
}

/** Dashboard / Stock flag: forms held more than 45 school days. */
export async function getHeldTooLong(tenantId: string): Promise<HeldTooLongSummary> {
  const holdings = groupByInstructor(await heldRows(poolQueryable, tenantId, await timezoneOf(tenantId), null));
  const instructors = holdings
    .filter((h) => h.heldTooLongCount > 0)
    .map((h) => ({ instructorId: h.instructorId, instructorName: h.instructorName, count: h.heldTooLongCount }));
  return { count: instructors.reduce((a, b) => a + b.count, 0), days: HELD_TOO_LONG_DAYS, instructors };
}

/** What one instructor holds now (the worksheet screen, office only). */
export async function getHeldByInstructor(tenantId: string, instructorId: string): Promise<HeldSerial[]> {
  const db = poolQueryable;
  await instructorName(db, tenantId, instructorId);
  return (await heldRows(db, tenantId, await timezoneOf(tenantId), instructorId)).map((r) => r.serial);
}

export interface BatchSerial {
  serialNumber: string;
  expectedVersion: number;
  formType: string;
  state: StockState;
  stateLabel: string;
  instructorName: string | null;   // holder now, else who had it last
  heldSince: string | null;
  daysHeld: number | null;
  heldTooLong: boolean;
  stateOn: string | null;
  note: string | null;
  spoiledReturned: boolean | null;
  pendingApproval: boolean;
  studentName?: string | null;     // office only - never sent to a viewer
}

/** Every serial of one batch. includeStudent: office yes, viewer no (the key is left out). */
export async function getBatchSerials(tenantId: string, batchId: string, includeStudent: boolean): Promise<BatchSerial[]> {
  const db = poolQueryable;
  const timezone = await timezoneOf(tenantId);
  const batch = await db.query(`SELECT id FROM certificate_stock_batches WHERE id = $1 AND tenant_id = $2`, [batchId, tenantId]);
  if (batch.rows.length === 0) throw new AppError('Batch not found', 404);
  const result = await db.query(
    `SELECT s.serial_number, s.version, s.form_type, s.state, s.state_on::text AS state_on, s.state_note, s.spoiled_returned,
            COALESCE(hi.full_name, li.full_name) AS instructor_name,
            (s.held_since AT TIME ZONE $3)::date::text AS held_since,
            CASE WHEN s.held_since IS NULL THEN NULL
                 ELSE ((now() AT TIME ZONE $3)::date - (s.held_since AT TIME ZONE $3)::date) END AS days_held,
            CASE WHEN s.state = 'issued' THEN ${STUDENT_NAME_SQL} END AS student_name
       FROM certificate_stock_serials s
       LEFT JOIN instructors hi ON hi.id = s.instructor_id AND hi.tenant_id = s.tenant_id
       LEFT JOIN instructors li ON li.id = s.last_holder_instructor_id AND li.tenant_id = s.tenant_id
       LEFT JOIN certificates c ON c.id = s.certificate_id AND c.tenant_id = s.tenant_id
       LEFT JOIN enrollments e ON e.id = c.enrollment_id AND e.tenant_id = s.tenant_id
       LEFT JOIN students st ON st.id = e.student_id AND st.tenant_id = s.tenant_id
      WHERE s.tenant_id = $1 AND s.batch_id = $2
      ORDER BY s.serial_seq`,
    [tenantId, batchId, timezone]
  );
  const pending = await pendingApprovalSerials(db, tenantId, result.rows.map((r: { serial_number: string }) => r.serial_number));
  return result.rows.map((r: Record<string, unknown>) => {
    const daysHeld = r.days_held === null ? null : Number(r.days_held);
    const out: BatchSerial = {
      serialNumber: r.serial_number as string,
      expectedVersion: Number(r.version),
      formType: r.form_type as string,
      state: r.state as StockState,
      stateLabel: STATE_LABELS[r.state as StockState],
      instructorName: (r.instructor_name as string | null) ?? null,
      heldSince: (r.held_since as string | null) ?? null,
      daysHeld,
      heldTooLong: daysHeld !== null && isHeldTooLong(daysHeld),
      stateOn: (r.state_on as string | null) ?? null,
      note: (r.state_note as string | null) ?? null,
      spoiledReturned: (r.spoiled_returned as boolean | null) ?? null,
      pendingApproval: pending.has(r.serial_number as string),
    };
    if (includeStudent) out.studentName = (r.student_name as string | null) ?? null;
    return out;
  });
}

/** One serial, for "Enter another serial" on the worksheet (office only). */
export async function lookupSerial(tenantId: string, serialNumber: string) {
  const serial = parseSerial(serialNumber).serial;
  const db = poolQueryable;
  const result = await db.query(
    `SELECT s.serial_number, s.version, s.form_type, s.state, s.instructor_id, i.full_name AS instructor_name
       FROM certificate_stock_serials s
       LEFT JOIN instructors i ON i.id = s.instructor_id AND i.tenant_id = s.tenant_id
      WHERE s.tenant_id = $1 AND s.serial_number = $2`,
    [tenantId, serial]
  );
  if (result.rows.length === 0) throw new AppError(`${serial} is not in this school's certificate stock`, 404);
  const r = result.rows[0];
  const pending = await pendingApprovalSerials(db, tenantId, [serial]);
  return {
    serialNumber: r.serial_number as string,
    expectedVersion: Number(r.version),
    formType: r.form_type as string,
    state: r.state as StockState,
    stateLabel: STATE_LABELS[r.state as StockState],
    instructorId: (r.instructor_id as string | null) ?? null,
    instructorName: (r.instructor_name as string | null) ?? null,
    pendingApproval: pending.has(serial),
  };
}

/** The next N unused forms of a type in the office, lowest serial first. */
export async function suggestNext(tenantId: string, formTypeRaw: unknown, countRaw: unknown): Promise<SerialRef[]> {
  const formType = requireFormType(formTypeRaw);
  const count = countRaw === undefined || countRaw === null || countRaw === '' ? 1 : Number(countRaw);
  if (!Number.isInteger(count) || count < 1 || count > MAX_SERIALS_PER_CALL) {
    throw new AppError(`count must be a whole number from 1 to ${MAX_SERIALS_PER_CALL}`, 400);
  }
  const result = await query(
    `SELECT serial_number, version FROM certificate_stock_serials
      WHERE tenant_id = $1 AND form_type = $2 AND state = 'in_office'
      ORDER BY serial_number
      LIMIT $3`,
    [tenantId, formType, count]
  );
  return result.rows.map((r: { serial_number: string; version: number }) => ({
    serialNumber: r.serial_number,
    expectedVersion: Number(r.version),
  }));
}

// ---------------------------------------------------------------------------
// Hand out / return / lost or stolen
// ---------------------------------------------------------------------------

export async function handOut(tenantId: string, actor: Actor, body: { instructorId?: unknown; serials?: unknown }) {
  const instructorId = requireUuid(body?.instructorId, 'Instructor');
  const refs = parseRefs(body?.serials);
  return withTransaction(async (db) => {
    const name = await instructorName(db, tenantId, instructorId);
    const rows = await lockRefs(db, tenantId, refs);
    const pending = await pendingApprovalSerials(db, tenantId, refs.map((r) => r.serialNumber));
    for (const ref of refs) {
      const row = rows.get(ref.serialNumber)!;
      if (row.form_type !== HAND_OUT_FORM_TYPE) {
        throw new AppError(
          `${row.serial_number} is a ${formLabel(row.form_type)}. Only DL 400D forms are handed out to instructors; ${formLabel(row.form_type)} forms stay in the office.`,
          400
        );
      }
      checkVersion(row, ref.expectedVersion);
      refusePending(row, pending);
      if (row.state !== 'in_office') {
        throw new AppError(unusableReason(row) ?? `${row.serial_number} is not in the office (it is ${STATE_LABELS[row.state].toLowerCase()}).`, 409);
      }
    }
    for (const ref of refs) {
      await applyStockChange(
        db,
        rows.get(ref.serialNumber)!,
        { state: 'with_instructor', instructorId, heldSince: 'now', lastHolderInstructorId: instructorId },
        actor.userId,
        'certificate_stock.handed_out'
      );
    }
    logger.info('Certificate forms handed out', { tenantId, instructorId, count: refs.length });
    return { count: refs.length, instructorName: name };
  });
}

export async function returnToOffice(tenantId: string, actor: Actor, body: { serials?: unknown }) {
  const refs = parseRefs(body?.serials);
  return withTransaction(async (db) => {
    const rows = await lockRefs(db, tenantId, refs);
    const pending = await pendingApprovalSerials(db, tenantId, refs.map((r) => r.serialNumber));
    for (const ref of refs) {
      const row = rows.get(ref.serialNumber)!;
      checkVersion(row, ref.expectedVersion);
      refusePending(row, pending);
      if (row.state !== 'with_instructor') {
        throw new AppError(`${row.serial_number} is not with an instructor (it is ${STATE_LABELS[row.state].toLowerCase()}).`, 409);
      }
    }
    for (const ref of refs) {
      const row = rows.get(ref.serialNumber)!;
      await applyStockChange(
        db,
        row,
        { state: 'in_office', instructorId: null, heldSince: null, lastHolderInstructorId: row.instructor_id },
        actor.userId,
        'certificate_stock.returned'
      );
    }
    logger.info('Certificate forms returned to the office', { tenantId, count: refs.length });
    return { count: refs.length };
  });
}

export async function markLostStolen(
  tenantId: string,
  actor: Actor,
  body: { serials?: unknown; lostOn?: unknown; note?: unknown }
) {
  const refs = parseRefs(body?.serials);
  if (!isSchoolDay(body?.lostOn)) {
    throw new AppError('Enter the date the forms were lost or stolen (YYYY-MM-DD)', 400);
  }
  const lostOn = body.lostOn;
  const note = requireText(body?.note, 'Add a note: what happened, and any police report number');
  return withTransaction(async (db) => {
    const today = await schoolToday(db, await timezoneOf(tenantId));
    if (lostOn > today) throw new AppError('The date lost cannot be in the future', 400);
    const rows = await lockRefs(db, tenantId, refs);
    const pending = await pendingApprovalSerials(db, tenantId, refs.map((r) => r.serialNumber));
    for (const ref of refs) {
      const row = rows.get(ref.serialNumber)!;
      checkVersion(row, ref.expectedVersion);
      refusePending(row, pending);
      if (row.state !== 'in_office' && row.state !== 'with_instructor') {
        throw new AppError(unusableReason(row) ?? `${row.serial_number} can't be marked lost.`, 409);
      }
    }
    for (const ref of refs) {
      const row = rows.get(ref.serialNumber)!;
      await applyStockChange(
        db,
        row,
        {
          state: 'lost_stolen',
          instructorId: null,
          heldSince: null,
          lastHolderInstructorId: row.instructor_id ?? row.last_holder_instructor_id,
          stateOn: lostOn,
          stateNote: note,
        },
        actor.userId,
        'certificate_stock.lost_stolen'
      );
    }
    logger.info('Certificate forms marked lost or stolen', { tenantId, count: refs.length });
    return { count: refs.length, serials: refs.map((r) => r.serialNumber) };
  });
}

// ---------------------------------------------------------------------------
// Record from worksheet
// ---------------------------------------------------------------------------

export type WorksheetOutcome = 'issued' | 'voided' | 'still_with_instructor';
const OUTCOMES: WorksheetOutcome[] = ['issued', 'voided', 'still_with_instructor'];

interface WorksheetEntry {
  serialNumber: string;
  expectedVersion: number;
  outcome: WorksheetOutcome;
  studentId: string | null;
  enrollmentId: string | null;
  issueDate: string | null;
  voidReason: string | null;
  spoiledReturned: boolean;
  confirmNotAssigned: boolean;
  /** Issued only: student-record fields the office filled or corrected (only the changed ones). */
  studentChanges: StudentChanges | null;
}

/**
 * The student-record fields Record from worksheet may fill or correct, with
 * their column names (what the audit line lists - never the values), in the
 * order they are listed.
 */
const STUDENT_CHANGE_FIELDS = {
  dateOfBirth: { column: 'date_of_birth', label: 'Date of birth' },
  learnerPermitNumber: { column: 'learner_permit_number', label: 'Permit number' },
  learnerPermitIssueDate: { column: 'learner_permit_issue_date', label: 'Permit issue date' },
  learnerPermitExpiration: { column: 'learner_permit_expiration', label: 'Permit expiration' },
} as const;
type StudentChangeField = keyof typeof STUDENT_CHANGE_FIELDS;
type StudentChanges = Partial<Record<StudentChangeField, string>>;
const isStudentChangeField = (key: string): key is StudentChangeField => Object.prototype.hasOwnProperty.call(STUDENT_CHANGE_FIELDS, key);

/** Shape checks for an entry's studentChanges: known fields, text, never a clear. Date rules come later, from studentService. */
function checkStudentChanges(raw: unknown, serialNumber: string, outcome: WorksheetOutcome): StudentChanges | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new AppError(`${serialNumber}: student details must be a list of fields`, 400);
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length === 0) return null;
  if (outcome !== 'issued') {
    throw new AppError(`${serialNumber}: student details can only be changed on a form recorded as Issued`, 400);
  }
  const changes: StudentChanges = {};
  for (const [key, value] of entries) {
    if (!isStudentChangeField(key)) {
      throw new AppError(
        `${serialNumber}: ${key} can't be changed from the worksheet. Only the date of birth and permit details can; use the student page for the rest.`,
        400
      );
    }
    const label = STUDENT_CHANGE_FIELDS[key].label;
    if (value === null || (typeof value === 'string' && value.trim() === '')) {
      throw new AppError(`${serialNumber}: ${label} can't be cleared from the worksheet. Use the student page.`, 400);
    }
    if (typeof value !== 'string') throw new AppError(`${serialNumber}: ${label} must be text`, 400);
    changes[key] = value.trim();
  }
  return changes;
}

export interface WorksheetResult {
  serialNumber: string;
  status: 'issued' | 'voided' | 'unchanged' | 'sent_for_approval';
  certificateId: string | null;
  approvalRequestId: string | null;
}

/** Shape checks for one entry, before anything is read or written. */
function checkEntry(raw: unknown): WorksheetEntry {
  const e = (raw ?? {}) as Record<string, unknown>;
  const serialNumber = parseSerial(e.serialNumber).serial;
  if (!OUTCOMES.includes(e.outcome as WorksheetOutcome)) {
    throw new AppError(`${serialNumber}: choose Issued, Voided or Still with instructor`, 400);
  }
  if (!Number.isInteger(e.expectedVersion)) {
    throw new AppError(`Look ${serialNumber} up again before recording it`, 400);
  }
  const outcome = e.outcome as WorksheetOutcome;
  const entry: WorksheetEntry = {
    serialNumber,
    expectedVersion: e.expectedVersion as number,
    outcome,
    studentId: null,
    enrollmentId: null,
    issueDate: null,
    voidReason: null,
    spoiledReturned: e.spoiledReturned === true,
    confirmNotAssigned: e.confirmNotAssigned === true,
    studentChanges: checkStudentChanges(e.studentChanges, serialNumber, outcome),
  };
  if (outcome === 'issued') {
    entry.studentId = requireUuid(e.studentId, `${serialNumber}: student`);
    if (e.recordMatchesWorksheet !== true) {
      throw new AppError(
        `${serialNumber}: tick to confirm the student's date of birth and permit number on file match the worksheet`,
        400
      );
    }
    if (!isSchoolDay(e.issueDate)) {
      throw new AppError(`${serialNumber}: enter the completion date from the worksheet (YYYY-MM-DD)`, 400);
    }
    entry.issueDate = e.issueDate;
    if (e.enrollmentId !== null && e.enrollmentId !== undefined && e.enrollmentId !== '') {
      entry.enrollmentId = requireUuid(e.enrollmentId, `${serialNumber}: enrollment`);
    }
  } else if (outcome === 'voided') {
    entry.voidReason = requireText(e.voidReason, `${serialNumber}: a reason is required to void a form`);
  }
  return entry;
}

/**
 * The completed behind-the-wheel enrollment a worksheet certificate goes
 * on: the student's, completed, with no issued certificate yet. Never marks
 * anything complete.
 */
async function resolveBtwEnrollment(db: Queryable, tenantId: string, entry: WorksheetEntry): Promise<string> {
  const student = await db.query(
    `SELECT id, archived_at FROM students WHERE id = $1 AND tenant_id = $2`,
    [entry.studentId, tenantId]
  );
  if (student.rows.length === 0) throw new AppError(`${entry.serialNumber}: student not found`, 404);
  if (student.rows[0].archived_at) {
    throw new AppError(`${entry.serialNumber}: this student is archived. Restore them first.`, 400);
  }
  const result = await db.query(
    `SELECT e.id, e.status, e.completed,
            EXISTS (SELECT 1 FROM certificates c
                     WHERE c.enrollment_id = e.id AND c.tenant_id = e.tenant_id AND c.status = 'issued') AS has_certificate
       FROM enrollments e
      WHERE e.tenant_id = $1 AND e.student_id = $2 AND e.program_type = 'driver_training' AND NOT e.is_extra
      ORDER BY e.created_at`,
    [tenantId, entry.studentId]
  );
  const rows = result.rows as { id: string; status: string; completed: boolean; has_certificate: boolean }[];
  if (entry.enrollmentId) {
    const chosen = rows.find((r) => r.id === entry.enrollmentId);
    if (!chosen) throw new AppError(`${entry.serialNumber}: that enrollment is not this student's behind-the-wheel training`, 400);
    refuseIfWithdrawn(chosen.status);
    if (!chosen.completed) {
      throw new AppError(`${entry.serialNumber}: that behind-the-wheel training is not marked complete yet. Mark it complete first.`, 400);
    }
    return chosen.id;
  }
  // A withdrawn program never gets one (§13); it only counts when there is no other.
  const others = rows.filter((r) => r.status !== 'withdrawn');
  if (others.length === 0) refuseIfWithdrawn(rows[0]?.status);
  const open = others.filter((r) => r.completed && !r.has_certificate);
  if (open.length === 0) {
    const anyCompleted = others.some((r) => r.completed);
    throw new AppError(
      anyCompleted
        ? `${entry.serialNumber}: this student's completed behind-the-wheel training already has a certificate`
        : `${entry.serialNumber}: this student has no completed behind-the-wheel training. Mark the training complete first.`,
      anyCompleted ? 409 : 400
    );
  }
  if (open.length > 1) {
    throw new AppError(`${entry.serialNumber}: this student has more than one completed training without a certificate - choose the enrollment`, 400);
  }
  return open[0].id;
}

/**
 * Ties an error to the form it came from, so the screen can show it next to
 * that form: the serial leads the message and is in `meta.serialNumber`.
 */
function tagSerial(err: unknown, serialNumber: string): unknown {
  if (!(err instanceof AppError)) return err;
  const message = err.message.includes(serialNumber) ? err.message : `${serialNumber}: ${err.message}`;
  return new AppError(message, err.statusCode, err.conflicts, err.code, { ...(err.meta ?? {}), serialNumber });
}

async function forSerial<T>(serialNumber: string, fn: () => Promise<T> | T): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw tagSerial(err, serialNumber);
  }
}

/**
 * Saves the student-record fields the office filled or corrected, through
 * studentService.updateStudent (the student page's own code and rules), on
 * the worksheet's transaction. Only fields that differ from what is on file
 * are written. One audit line per student lists WHICH fields changed and
 * the forms they came from - never a value (no DOB or permit number in the
 * log).
 */
async function saveStudentChanges(
  db: Queryable,
  tenantId: string,
  actor: Actor,
  instructorId: string,
  entries: WorksheetEntry[]
): Promise<void> {
  const byStudent = new Map<string, { changes: StudentChanges; serials: string[] }>();
  for (const e of entries) {
    if (e.outcome !== 'issued' || !e.studentChanges) continue;
    const studentId = e.studentId!;
    const group = byStudent.get(studentId) ?? { changes: {}, serials: [] };
    for (const [key, value] of Object.entries(e.studentChanges) as [StudentChangeField, string][]) {
      if (group.changes[key] !== undefined && group.changes[key] !== value) {
        throw new AppError(
          `${e.serialNumber}: ${STUDENT_CHANGE_FIELDS[key].label} differs from another form for the same student. Enter it once.`,
          400,
          undefined,
          undefined,
          { serialNumber: e.serialNumber }
        );
      }
      group.changes[key] = value;
    }
    group.serials.push(e.serialNumber);
    byStudent.set(studentId, group);
  }

  for (const [studentId, { changes, serials }] of byStudent) {
    await forSerial(serials[0], async () => {
      const current = await db.query(
        `SELECT date_of_birth::text AS "dateOfBirth", learner_permit_number AS "learnerPermitNumber",
                learner_permit_issue_date::text AS "learnerPermitIssueDate",
                learner_permit_expiration::text AS "learnerPermitExpiration"
           FROM students WHERE id = $1 AND tenant_id = $2
           FOR UPDATE`,
        [studentId, tenantId]
      );
      if (current.rows.length === 0) throw new AppError('Student not found', 404);
      const onFile = current.rows[0] as Record<StudentChangeField, string | null>;
      const changed = (Object.keys(STUDENT_CHANGE_FIELDS) as StudentChangeField[]).filter(
        (key) => changes[key] !== undefined && changes[key] !== (onFile[key] ?? '').trim()
      );
      if (changed.length === 0) return;
      const patch = Object.fromEntries(changed.map((key) => [key, changes[key]]));
      await studentService.updateStudent(studentId, tenantId, patch as Parameters<typeof studentService.updateStudent>[2], actor.userId, db);
      await recordAudit(
        {
          tenantId,
          actorUserId: actor.userId,
          action: 'student.details_updated',
          subjectType: 'student',
          subjectId: studentId,
          oldValue: null,
          newValue: {
            source: 'certificate_worksheet',
            fields: changed.map((key) => STUDENT_CHANGE_FIELDS[key].column),
            serialNumbers: serials,
            instructorId,
          },
        },
        db
      );
    });
  }
}

/**
 * Records what an instructor's worksheet says happened to each form, all or
 * nothing. Issued goes through the EXISTING certificate path (approvalService
 * certificate_issue: the same checks, fingerprint and audit): directly for
 * owner/admin, and for staff when "Staff can issue certificates" is on;
 * otherwise as a prepare -> approve request, and the form stays with the
 * instructor until it is decided. Voided is recorded directly for every
 * office role (owner decision). Still with instructor changes nothing.
 */
export async function recordWorksheet(
  tenantId: string,
  actor: Actor,
  body: { instructorId?: unknown; entries?: unknown }
): Promise<{ results: WorksheetResult[] }> {
  const instructorId = requireUuid(body?.instructorId, 'Instructor');
  if (!Array.isArray(body?.entries) || body.entries.length === 0) {
    throw new AppError('Nothing to record: choose what happened to at least one form', 400);
  }
  if (body.entries.length > MAX_SERIALS_PER_CALL) {
    throw new AppError(`Record at most ${MAX_SERIALS_PER_CALL} forms at a time`, 400);
  }
  const entries = body.entries.map((raw) => {
    try {
      return checkEntry(raw);
    } catch (err) {
      const typed = (raw as { serialNumber?: unknown } | null)?.serialNumber;
      throw typeof typed === 'string' && typed.trim() ? tagSerial(err, typed.trim().toUpperCase()) : err;
    }
  });
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.serialNumber)) throw new AppError(`${e.serialNumber} is listed twice`, 400);
    seen.add(e.serialNumber);
  }
  const settings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(settings?.timezone);
  const issuesDirectly = actor.role === 'owner' || actor.role === 'admin' || (actor.role === 'staff' && settings?.staffCanIssueCertificates === true);

  return withTransaction(async (db) => {
    const name = await instructorName(db, tenantId, instructorId);
    const rows = await lockRefs(db, tenantId, entries);
    const pending = await pendingApprovalSerials(db, tenantId, entries.map((e) => e.serialNumber));
    for (const e of entries) await forSerial(e.serialNumber, () => {
      const row = rows.get(e.serialNumber)!;
      if (row.form_type !== HAND_OUT_FORM_TYPE) {
        throw new AppError(
          `${row.serial_number} is a ${formLabel(row.form_type)}. Only DL 400D forms are recorded from an instructor's worksheet.`,
          400
        );
      }
      checkVersion(row, e.expectedVersion);
      const unusable = unusableReason(row);
      if (unusable) throw new AppError(unusable, 409);
      refusePending(row, pending);
      const heldByThisInstructor = row.state === 'with_instructor' && row.instructor_id === instructorId;
      if (!heldByThisInstructor) {
        if (e.outcome === 'still_with_instructor') {
          throw new AppError(`${row.serial_number} is not with ${name}. Hand it out first.`, 400);
        }
        if (!e.confirmNotAssigned) {
          const where = row.state === 'in_office' ? 'in the office' : 'with another instructor';
          throw new AppError(
            `${row.serial_number} is not assigned to ${name} (it is ${where}). Check the serial, then confirm to record it anyway.`,
            409,
            undefined,
            SERIAL_NOT_ASSIGNED,
            { serialNumber: row.serial_number, state: row.state }
          );
        }
      }
    });

    // Student details first (the certificate path reads them, e.g. the date
    // of birth it requires), then the certificates - one transaction.
    await saveStudentChanges(db, tenantId, actor, instructorId, entries);

    const today = await schoolToday(db, timezone);
    const results: WorksheetResult[] = [];
    for (const e of entries) await forSerial(e.serialNumber, async () => {
      if (e.outcome === 'still_with_instructor') {
        results.push({ serialNumber: e.serialNumber, status: 'unchanged', certificateId: null, approvalRequestId: null });
        return;
      }
      if (e.outcome === 'voided') {
        // The existing blank-void path: the void record, its audit line and
        // the stock serial (voided, with the reason and the tick) together.
        const voidRecord = await recordVoid(
          tenantId,
          { serialNumber: e.serialNumber, voidReason: e.voidReason!, issueDate: today },
          actor.userId,
          db,
          { instructorId, spoiledReturned: e.spoiledReturned }
        );
        results.push({ serialNumber: e.serialNumber, status: 'voided', certificateId: voidRecord.id, approvalRequestId: null });
        return;
      }
      const enrollmentId = await resolveBtwEnrollment(db, tenantId, e);
      const request: approvalService.NewRequestInput = {
        requestType: 'certificate_issue',
        subjectId: enrollmentId,
        note: null,
        details: { serialNumber: e.serialNumber, issueDate: e.issueDate, issuedByInstructorId: instructorId, mode: 'record' },
      };
      if (issuesDirectly) {
        const certificate = (await approvalService.actDirectly(tenantId, actor, request, db)) as { id: string };
        results.push({ serialNumber: e.serialNumber, status: 'issued', certificateId: certificate.id, approvalRequestId: null });
      } else {
        const prepared = await approvalService.createRequest(tenantId, actor, request, db);
        results.push({ serialNumber: e.serialNumber, status: 'sent_for_approval', certificateId: null, approvalRequestId: prepared.id });
      }
    });
    logger.info('Worksheet recorded', { tenantId, instructorId, count: entries.length });
    return { results };
  });
}

/** The hours that count, one line for each other school, in the order they were added (§123). */
function hoursBySchool(entries: OtherSchoolHours[]): { schoolName: string; hours: number }[] {
  const schools = new Map<string, { schoolName: string; hours: number }>();
  for (const { schoolName, hours, removedAt } of entries) {
    if (removedAt) continue;
    const key = sameSchool(schoolName);
    schools.set(key, { schoolName: schools.get(key)?.schoolName ?? schoolName, hours: (schools.get(key)?.hours ?? 0) + hours });
  }
  return [...schools.values()];
}

/**
 * What the worksheet screen shows for a student: DOB and permit number from
 * the student RECORD (read-only; the office ticks that they match the
 * worksheet), and each behind-the-wheel enrollment's completed hours, ours
 * and those from another school apart, against its own hours_required - under
 * is a warning, never a block.
 */
export async function getStudentBtwSummary(tenantId: string, studentId: string) {
  const db = poolQueryable;
  const student = await db.query(
    `SELECT st.id, ${STUDENT_NAME_SQL} AS student_name, st.date_of_birth::text AS date_of_birth,
            st.learner_permit_number, st.learner_permit_issue_date::text AS learner_permit_issue_date,
            st.learner_permit_expiration::text AS learner_permit_expiration, st.archived_at
       FROM students st WHERE st.id = $1 AND st.tenant_id = $2`,
    [studentId, tenantId]
  );
  if (student.rows.length === 0) throw new AppError('Student not found', 404);
  const s = student.rows[0];
  const enrollments = await db.query(
    `SELECT id, status FROM enrollments WHERE tenant_id = $1 AND student_id = $2 AND program_type = 'driver_training' AND NOT is_extra ORDER BY created_at`,
    [tenantId, studentId]
  );
  const list = [];
  for (const { id, status } of enrollments.rows as { id: string; status: string }[]) {
    const c = await getCertificateChecklist(db, tenantId, id);
    list.push({
      enrollmentId: c.enrollmentId,
      completed: c.completed,
      withdrawn: status === 'withdrawn',
      completionDate: c.completionDate,
      hoursCompleted: c.hoursCompleted,
      hoursElsewhere: c.hoursElsewhere,
      hoursTotal: c.hoursTotal,
      otherSchools: hoursBySchool(c.otherSchoolHours),
      hoursRequired: c.hoursRequired,
      underRequired: c.hoursRequired !== null && Number(c.hoursTotal) < Number(c.hoursRequired),
      lessonsCompleted: c.lessonsCompleted,
      hasIssuedCertificate: c.issuedCertificateId !== null,
    });
  }
  return {
    studentId: s.id as string,
    studentName: s.student_name as string,
    archived: s.archived_at !== null,
    dateOfBirth: (s.date_of_birth as string | null) ?? null,
    permitNumber: (s.learner_permit_number as string | null) ?? null,
    permitIssueDate: (s.learner_permit_issue_date as string | null) ?? null,
    permitExpiration: (s.learner_permit_expiration as string | null) ?? null,
    enrollments: list,
  };
}

// ---------------------------------------------------------------------------
// Instructor: my certificates (read-only, no DOB / permit / address / ids)
// ---------------------------------------------------------------------------

export async function getMine(tenantId: string, instructorId: string | null | undefined) {
  if (!instructorId) return { holding: [], recorded: [], heldTooLongDays: HELD_TOO_LONG_DAYS };
  const db = poolQueryable;
  const timezone = await timezoneOf(tenantId);
  const holding = (await heldRows(db, tenantId, timezone, instructorId)).map((r) => ({
    serialNumber: r.serial.serialNumber,
    heldSince: r.serial.heldSince,
    daysHeld: r.serial.daysHeld,
    heldTooLong: r.serial.heldTooLong,
    pendingApproval: r.serial.pendingApproval,
  }));
  const recorded = await db.query(
    `SELECT s.serial_number, s.state, s.state_on::text AS state_on, s.state_note,
            CASE WHEN s.state = 'issued' THEN ${STUDENT_NAME_SQL} END AS student_name
       FROM certificate_stock_serials s
       LEFT JOIN certificates c ON c.id = s.certificate_id AND c.tenant_id = s.tenant_id
       LEFT JOIN enrollments e ON e.id = c.enrollment_id AND e.tenant_id = s.tenant_id
       LEFT JOIN students st ON st.id = e.student_id AND st.tenant_id = s.tenant_id
      WHERE s.tenant_id = $1 AND s.last_holder_instructor_id = $2
        AND s.state IN ('issued', 'voided', 'lost_stolen')
      ORDER BY s.state_changed_at DESC
      LIMIT 200`,
    [tenantId, instructorId]
  );
  return {
    holding,
    recorded: recorded.rows.map((r: Record<string, unknown>) => ({
      serialNumber: r.serial_number as string,
      state: r.state as StockState,
      stateLabel: STATE_LABELS[r.state as StockState],
      stateOn: (r.state_on as string | null) ?? null,
      studentName: (r.student_name as string | null) ?? null,
      note: (r.state_note as string | null) ?? null,
    })),
    heldTooLongDays: HELD_TOO_LONG_DAYS,
  };
}

// ---------------------------------------------------------------------------
// DL 803 (office): stored fields only
// ---------------------------------------------------------------------------

export interface Dl803Row {
  serialNumber: string;
  status: string;
  studentName: string | null;
  studentAddress: string | null;
  dateOfBirth: string | null;
  permitNumber: string | null;
  dateIssued: string | null;
  note: string | null;
}

export async function getDl803(tenantId: string, batchId: string) {
  const db = poolQueryable;
  const batchResult = await db.query(
    `SELECT id, form_type, first_serial, last_serial, quantity, received_on::text AS received_on
       FROM certificate_stock_batches WHERE id = $1 AND tenant_id = $2`,
    [batchId, tenantId]
  );
  if (batchResult.rows.length === 0) throw new AppError('Batch not found', 404);
  const b = batchResult.rows[0];
  // Student details only for a form issued to that student; read live from
  // the student record (nothing is copied when a certificate is recorded).
  const result = await db.query(
    `SELECT s.serial_number, s.state, s.state_on::text AS state_on, s.state_note,
            CASE WHEN s.state = 'issued' THEN ${STUDENT_NAME_SQL} END AS student_name,
            CASE WHEN s.state = 'issued' THEN
              NULLIF(COALESCE(
                NULLIF(trim(concat_ws(', ',
                  NULLIF(trim(concat_ws(' ', st.address_line1, st.address_line2)), ''),
                  NULLIF(st.city, ''),
                  NULLIF(trim(concat_ws(' ', st.state, st.zip_code)), ''))), ''),
                st.address), '') END AS student_address,
            CASE WHEN s.state = 'issued' THEN st.date_of_birth::text END AS date_of_birth,
            CASE WHEN s.state = 'issued' THEN st.learner_permit_number END AS permit_number,
            CASE WHEN s.state = 'issued' THEN c.issue_date::text END AS date_issued
       FROM certificate_stock_serials s
       LEFT JOIN certificates c ON c.id = s.certificate_id AND c.tenant_id = s.tenant_id
       LEFT JOIN enrollments e ON e.id = c.enrollment_id AND e.tenant_id = s.tenant_id
       LEFT JOIN students st ON st.id = e.student_id AND st.tenant_id = s.tenant_id
      WHERE s.tenant_id = $1 AND s.batch_id = $2
      ORDER BY s.serial_seq`,
    [tenantId, batchId]
  );
  const rows: Dl803Row[] = result.rows.map((r: Record<string, unknown>) => {
    const state = r.state as StockState;
    let note = (r.state_note as string | null) ?? null;
    if ((state === 'voided' || state === 'lost_stolen') && r.state_on) {
      note = `${STATE_LABELS[state]} ${r.state_on}${note ? `: ${note}` : ''}`;
    }
    return {
      serialNumber: r.serial_number as string,
      status: STATE_LABELS[state],
      studentName: (r.student_name as string | null) ?? null,
      studentAddress: (r.student_address as string | null) ?? null,
      dateOfBirth: (r.date_of_birth as string | null) ?? null,
      permitNumber: (r.permit_number as string | null) ?? null,
      dateIssued: (r.date_issued as string | null) ?? null,
      note,
    };
  });
  return {
    batch: {
      id: b.id as string,
      formType: b.form_type as string,
      firstSerial: b.first_serial as string,
      lastSerial: b.last_serial as string,
      quantity: Number(b.quantity),
      receivedOn: b.received_on as string,
    },
    rows,
  };
}

export function dl803Csv(rows: Dl803Row[]): string {
  const header = ['Serial', 'Status', 'Student name', 'Student address', 'Date of birth', 'Permit number', 'Date issued', 'Note'];
  const lines = [header.join(',')];
  for (const r of rows) {
    lines.push(
      [r.serialNumber, r.status, r.studentName, r.studentAddress, r.dateOfBirth, r.permitNumber, r.dateIssued, r.note]
        .map(csvCell)
        .join(',')
    );
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Existing certificates: dry-run match report (owner/admin, changes nothing)
// ---------------------------------------------------------------------------

/**
 * Which certificates already recorded fall inside an entered batch, and
 * which don't. Read-only: no certificate or stock row is moved - linking
 * them is a separate, owner-approved step.
 */
export async function getExistingCertificatesReport(tenantId: string) {
  const result = await query(
    `SELECT c.id, c.serial_number, c.status, c.form_type, c.issue_date::text AS issue_date,
            s.state AS stock_state, s.certificate_id AS stock_certificate_id,
            b.id AS batch_id, b.first_serial AS batch_first_serial, b.last_serial AS batch_last_serial,
            b.form_type AS batch_form_type
       FROM certificates c
       LEFT JOIN certificate_stock_serials s
              ON s.tenant_id = c.tenant_id AND s.serial_number = upper(trim(c.serial_number))
       LEFT JOIN certificate_stock_batches b ON b.id = s.batch_id AND b.tenant_id = s.tenant_id
      WHERE c.tenant_id = $1
      ORDER BY c.serial_number`,
    [tenantId]
  );
  const matched = [];
  const unmatched = [];
  for (const r of result.rows as Record<string, unknown>[]) {
    const base = {
      certificateId: r.id as string,
      serialNumber: r.serial_number as string,
      certificateStatus: r.status as string,
      certificateFormType: r.form_type as string,
      issueDate: (r.issue_date as string | null) ?? null,
    };
    if (!r.batch_id) {
      unmatched.push(base);
      continue;
    }
    matched.push({
      ...base,
      batchId: r.batch_id as string,
      batchFirstSerial: r.batch_first_serial as string,
      batchLastSerial: r.batch_last_serial as string,
      batchFormType: r.batch_form_type as string,
      // A blank-void record has no form type of its own (NOT_APPLICABLE).
      formTypeMatches: r.form_type === 'NOT_APPLICABLE' || r.form_type === r.batch_form_type,
      stockState: r.stock_state as StockState,
      linked: r.stock_certificate_id === r.id,
    });
  }
  return { matched, unmatched };
}
