/**
 * What the Payments page reads (docs/ARCHITECTURE.md §136). It only reads, and
 * works out no amount of its own: balances are balanceService's, and a day adds
 * up the way the period summary does (paymentReportingService).
 */

import { query } from '../config/database';
import { combinePaymentSummaries, feeKindJoinSql, loadEnrollmentBalances, round2 } from './balanceService';
import { closeOutFactsColumnsSql, closeOutFactsFromRow, studentLifecycleFor } from './closeOutRecords';
import { OFFICE_FEE_COLUMNS_SQL } from './feeFlagService';
import { type ReportingPeriod, getWhoOwesYou } from './paymentReportingService';
import { computeReceiptNumber } from './receiptService';
import { getTenantSettings } from './tenantService';
import type { EnrollmentPaymentSummary, StudentLifecycleStatus } from '../types';
import type { FeeKind } from '../utils/feeKind';
import { momentTextSql } from '../utils/paymentOrder';
import { resolveTenantTimezone, tenantLocalDateSql } from '../utils/tenantTime';

const timezoneOf = async (tenantId: string) => resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);

const num = (value: unknown): number => round2(Number(value ?? 0));

/** The school's wall clock of a moment, HH:MM. */
const localTimeSql = (column: string, tz: number) => `to_char(${column} AT TIME ZONE 'UTC' AT TIME ZONE $${tz}, 'HH24:MI')`;

/** receiptService.computeReceiptNumber, for a search. A test holds the two together. */
const receiptNumberSql = (tenantParam: number, paymentId: string) =>
  `'BDP-' || upper(left(encode(sha256(convert_to($${tenantParam}::text || ':' || ${paymentId}::text, 'UTF8')), 'hex'), 10))`;

// ---- Payments, by day ----------------------------------------------------------

/** One line of the list. `voided`: a payment that was voided later still is the line of what came in. */
export interface PaymentLine {
  id: string;
  kind: 'payment' | 'refund' | 'void';
  paymentId: string;
  day: string;
  /** School-local HH:MM. Null for a payment that was recorded on another day than its own. */
  time: string | null;
  studentId: string;
  studentName: string;
  /** With its sign: what it adds to the day. */
  amount: number;
  /** What the line says: a pending or failed payment adds nothing to the day. */
  shownAmount: number;
  status: string;
  /** How it was paid, or how a refund went back. Null when that isn't on record. */
  method: string | null;
  reasonCode: string | null;
  feeKind: FeeKind | null;
  receiptNumber: string;
  byName: string | null;
  /** Of every line of that day that was found, also those on another page. */
  dayTotal: number;
}

export interface PaymentLinesFilter {
  period: ReportingPeriod;
  search?: string;
  method?: string;
  page?: number;
  limit?: number;
}

/**
 * Every payment, refund and void, newest first. A refund or void is a line of its
 * own on the school's day it was made. A day's total is the period summary's
 * "net" of that day: confirmed payments dated on it, minus the refunds and voids
 * made on it.
 */
export async function getPaymentLines(
  tenantId: string,
  { period: { start, end }, search = '', method, page = 1, limit = 50 }: PaymentLinesFilter
): Promise<{ lines: PaymentLine[]; total: number; page: number; totalPages: number }> {
  const params: unknown[] = [tenantId, await timezoneOf(tenantId)];
  const add = (value: unknown) => `$${params.push(value)}`;
  const where: string[] = [];
  if (start && end) where.push(`day >= ${add(start)} AND day <= ${add(end)}`);
  if (method) where.push(`method = ${add(method)}`);
  const words = search.trim();
  if (words) {
    const typed = add(words);
    where.push(`(strpos(lower(student_name), lower(${typed})) > 0 OR strpos(${receiptNumberSql(1, 'payment_id')}, upper(${typed})) > 0)`);
  }

  const result = await query(
    `WITH lines AS (
       SELECT p.id, CASE WHEN p.status = 'refunded' THEN 'refund' ELSE 'payment' END AS kind, 0 AS place,
              p.id AS payment_id, p.enrollment_id, p.date::text AS day, p.created_at,
              CASE p.status WHEN 'confirmed' THEN p.amount WHEN 'refunded' THEN -p.amount ELSE 0 END AS amount,
              CASE WHEN p.status = 'refunded' THEN -p.amount ELSE p.amount END AS shown_amount,
              p.status, p.payment_method AS method, NULL::text AS reason_code, p.created_by
         FROM payments p WHERE p.tenant_id = $1
       UNION ALL
       SELECT pa.id, pa.adjustment_type, 1, p.id, p.enrollment_id, ${tenantLocalDateSql('pa.created_at', 2)}, pa.created_at,
              -pa.amount, -pa.amount, p.status,
              CASE WHEN pa.adjustment_type = 'refund' THEN pa.refund_method ELSE p.payment_method END, pa.reason_code, pa.created_by
         FROM payment_adjustments pa JOIN payments p ON p.id = pa.payment_id AND p.tenant_id = pa.tenant_id
        WHERE pa.tenant_id = $1
     ), found AS (
       SELECT l.*, e.student_id, s.full_name AS student_name
         FROM lines l
         JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = $1
         JOIN students s ON s.id = e.student_id AND s.tenant_id = $1
     ), chosen AS (
       SELECT *, SUM(amount) OVER (PARTITION BY day) AS day_total, COUNT(*) OVER () AS total
         FROM found ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     ), one_page AS (
       SELECT * FROM chosen ORDER BY day DESC, created_at DESC, place DESC, id DESC
        LIMIT ${add(limit)} OFFSET ${add((page - 1) * limit)}
     )
     SELECT o.*, fee.kind AS fee_kind, u.full_name AS by_name, ${localTimeSql('o.created_at', 2)} AS time,
            ${tenantLocalDateSql('o.created_at', 2)} AS recorded_on
       FROM one_page o
       ${feeKindJoinSql('o.payment_id')}
       LEFT JOIN users u ON u.id = o.created_by
      ORDER BY o.day DESC, o.created_at DESC, o.place DESC, o.id DESC`,
    params
  );
  const total = Number(result.rows[0]?.total ?? 0);
  return {
    lines: result.rows.map((row) => ({
      id: row.id,
      kind: row.kind,
      paymentId: row.payment_id,
      day: row.day,
      time: row.recorded_on === row.day ? row.time : null,
      studentId: row.student_id,
      studentName: row.student_name,
      amount: num(row.amount),
      shownAmount: num(row.shown_amount),
      status: row.status,
      method: row.method,
      reasonCode: row.reason_code,
      feeKind: row.fee_kind,
      receiptNumber: computeReceiptNumber(tenantId, row.payment_id),
      byName: row.by_name,
      dayTotal: num(row.day_total),
    })),
    total,
    page,
    totalPages: Math.ceil(total / limit),
  };
}

// ---- One payment ---------------------------------------------------------------

interface LinkedPayment { id: string; amount: number; date: string }

export interface PaymentFacts {
  /** The payment's own day, YYYY-MM-DD. */
  date: string;
  studentId: string;
  studentName: string;
  studentArchived: boolean;
  programType: string;
  feeKind: FeeKind | null;
  receiptNumber: string;
  /** When it was put in the app, on the school's clock. */
  recordedOn: string;
  recordedAt: string;
  recordedByName: string | null;
  /** The payment this one is the correction of, and the one that corrects it. */
  corrects: LinkedPayment | null;
  correctedBy: LinkedPayment | null;
  /** The school's clock of each refund and void, by its id. */
  adjustmentTimes: Record<string, string>;
}

/** What is on record about one payment, beside the payment itself. Null when this school has none with that id. */
export async function getPaymentFacts(tenantId: string, paymentId: string): Promise<PaymentFacts | null> {
  const timezone = await timezoneOf(tenantId);
  const result = await query(
    `SELECT p.date::text AS date, e.student_id, s.full_name AS student_name, s.archived_at IS NOT NULL AS archived, e.program_type, fee.kind AS fee_kind,
            ${tenantLocalDateSql('p.created_at', 3)} AS recorded_on, ${localTimeSql('p.created_at', 3)} AS recorded_at, u.full_name AS by_name,
            o.id AS original_id, o.amount AS original_amount, o.date::text AS original_date,
            c.id AS corrected_id, c.amount AS corrected_amount, c.date::text AS corrected_date
       FROM payments p
       ${feeKindJoinSql('p.id', 2)}
       JOIN enrollments e ON e.id = p.enrollment_id
       JOIN students s ON s.id = e.student_id
       LEFT JOIN users u ON u.id = p.created_by
       LEFT JOIN payments o ON o.id = p.corrects_payment_id AND o.tenant_id = p.tenant_id
       LEFT JOIN payments c ON c.corrects_payment_id = p.id AND c.tenant_id = p.tenant_id
      WHERE p.id = $1 AND p.tenant_id = $2
      ORDER BY c.created_at DESC
      LIMIT 1`,
    [paymentId, tenantId, timezone]
  );
  const row = result.rows[0];
  if (!row) return null;
  const times = await query(
    `SELECT id, ${localTimeSql('created_at', 3)} AS time FROM payment_adjustments WHERE tenant_id = $1 AND payment_id = $2`,
    [tenantId, paymentId, timezone]
  );
  const linked = (id: string | null, amount: unknown, date: string): LinkedPayment | null => (id ? { id, amount: num(amount), date } : null);
  return {
    date: row.date,
    studentId: row.student_id,
    studentName: row.student_name,
    studentArchived: row.archived,
    programType: row.program_type,
    feeKind: row.fee_kind,
    receiptNumber: computeReceiptNumber(tenantId, paymentId),
    recordedOn: row.recorded_on,
    recordedAt: row.recorded_at,
    recordedByName: row.by_name,
    corrects: linked(row.original_id, row.original_amount, row.original_date),
    correctedBy: linked(row.corrected_id, row.corrected_amount, row.corrected_date),
    adjustmentTimes: Object.fromEntries(times.rows.map((t) => [t.id, t.time])),
  };
}

// ---- Students --------------------------------------------------------------------

export const STUDENTS_SHOWN = ['all', 'owes', 'ahead'] as const;
export type StudentsShown = (typeof STUDENTS_SHOWN)[number];
export const STUDENTS_SORTED = ['owes_most', 'name', 'ahead_most', 'last_paid'] as const;
export type StudentsSorted = (typeof STUDENTS_SORTED)[number];
/** 'paid' and 'unpaid' take in what can't be worked out yet, by whether anything was paid. */
export const MONEY_STATUSES = ['paid', 'partial', 'unpaid', 'written_off'] as const;
export type MoneyStatus = (typeof MONEY_STATUSES)[number];

export interface StudentMoneyRow {
  studentId: string;
  studentName: string;
  lifecycleStatus: StudentLifecycleStatus;
  /** Lessons or a course: paid, still owed and written off. */
  totalDue: number;
  paid: number;
  owes: number;
  ahead: number;
  writtenOff: number;
  status: MoneyStatus;
  /** Some program's price isn't known yet. */
  unknown: boolean;
  lastPayment: { day: string; amount: number } | null;
}

/** The numbers of a student's row, from the same summary as everywhere (§67). */
function moneyOf(summaries: EnrollmentPaymentSummary[]) {
  const summary = combinePaymentSummaries(summaries);
  const paid = summary?.totalPaid ?? 0;
  const owes = summary?.outstandingBalance ?? 0;
  const writtenOff = summary?.writtenOff ?? 0;
  const known = summary?.paymentStatus ?? 'unpaid';
  return {
    totalDue: round2(paid + owes + writtenOff),
    paid,
    owes,
    ahead: summary?.creditBalance ?? 0,
    writtenOff,
    status: (known === 'unknown' ? (paid > 0 ? 'paid' : 'unpaid') : known) as MoneyStatus,
    unknown: summaries.some((s) => s.outstandingBalance === null),
  };
}

export interface StudentsFilter {
  show?: StudentsShown;
  search?: string;
  status?: MoneyStatus;
  sort?: StudentsSorted;
  page?: number;
  limit?: number;
}

/** Every student in the working lists with what they owe or paid ahead. The counts are of everybody, whatever is searched. */
export async function getStudentsMoney(
  tenantId: string,
  { show = 'all', search = '', status, sort = 'owes_most', page = 1, limit = 50 }: StudentsFilter
): Promise<{ rows: StudentMoneyRow[]; counts: Record<StudentsShown, number>; total: number; page: number; totalPages: number }> {
  const timezone = await timezoneOf(tenantId);
  const [balances, students, last] = await Promise.all([
    loadEnrollmentBalances(tenantId, { notArchived: true }),
    query(
      `SELECT s.id, s.full_name, s.email, s.phone,
              (SELECT string_agg(concat_ws(' ', g.first_name, g.last_name), chr(10))
                 FROM student_guardians sg JOIN guardians g ON g.id = sg.guardian_id AND g.tenant_id = sg.tenant_id
                WHERE sg.student_id = s.id AND sg.tenant_id = s.tenant_id) AS guardian_names${closeOutFactsColumnsSql('s')}
         FROM students s
        WHERE s.tenant_id = $1 AND s.archived_at IS NULL`,
      [tenantId]
    ),
    // The one that was recorded last.
    query(
      `SELECT DISTINCT ON (e.student_id) e.student_id, p.amount, ${tenantLocalDateSql('p.created_at', 2)} AS day, ${momentTextSql('p.created_at')} AS moment
         FROM payments p JOIN enrollments e ON e.id = p.enrollment_id
        WHERE p.tenant_id = $1
        ORDER BY e.student_id, p.created_at DESC, p.id DESC`,
      [tenantId, timezone]
    ),
  ]);

  const summaries = new Map<string, EnrollmentPaymentSummary[]>();
  for (const b of balances.values()) summaries.set(b.studentId, [...(summaries.get(b.studentId) ?? []), b.summary]);
  const lastOf = new Map(last.rows.map((row) => [row.student_id as string, row]));

  const all = students.rows.map((row) => ({
    student: row,
    moment: (lastOf.get(row.id)?.moment as string | undefined) ?? '',
    ...moneyOf(summaries.get(row.id) ?? []),
  }));
  const fits: Record<StudentsShown, (s: (typeof all)[number]) => boolean> = { all: () => true, owes: (s) => s.owes > 0, ahead: (s) => s.ahead > 0 };
  const words = search.trim().toLowerCase();
  const digits = words.replace(/\D/g, '');
  const matches = ({ student }: (typeof all)[number]) =>
    !words ||
    [student.full_name, student.email, student.guardian_names].some((text) => text?.toLowerCase().includes(words)) ||
    (digits.length > 0 && Boolean(student.phone?.replace(/\D/g, '').includes(digits)));

  type Row = (typeof all)[number];
  const byName = (a: Row, b: Row) => a.student.full_name.localeCompare(b.student.full_name) || (a.student.id < b.student.id ? -1 : 1);
  const order: Record<StudentsSorted, (a: Row, b: Row) => number> = {
    name: () => 0,
    owes_most: (a, b) => b.owes - a.owes,
    ahead_most: (a, b) => b.ahead - a.ahead,
    // Nothing paid yet comes last.
    last_paid: (a, b) => (a.moment < b.moment ? 1 : a.moment > b.moment ? -1 : 0),
  };
  const found = all
    .filter((s) => fits[show](s) && (!status || s.status === status) && matches(s))
    .sort((a, b) => order[sort](a, b) || byName(a, b));

  return {
    rows: found.slice((page - 1) * limit, page * limit).map(({ student, moment: _moment, ...money }) => {
      const paid = lastOf.get(student.id);
      return {
        studentId: student.id,
        studentName: student.full_name,
        lifecycleStatus: studentLifecycleFor(closeOutFactsFromRow(student, false)),
        ...money,
        lastPayment: paid ? { day: paid.day, amount: num(paid.amount) } : null,
      };
    }),
    counts: { all: all.length, owes: all.filter(fits.owes).length, ahead: all.filter(fits.ahead).length },
    total: found.length,
    page,
    totalPages: Math.ceil(found.length / limit),
  };
}

// ---- Owed ------------------------------------------------------------------------

export interface NotStartedRow {
  studentId: string;
  studentName: string;
  enrollmentId: string;
  programType: 'driver_training' | 'driver_education';
  amountOwed: number;
  paid: number;
}

/**
 * A balance that "Who owes you" leaves out, because no lesson was taught yet: a
 * package, or lessons that are booked. The two lists together are the period
 * summary's "outstanding".
 */
export async function getNotStartedYet(tenantId: string): Promise<NotStartedRow[]> {
  const listed = new Set((await getWhoOwesYou(tenantId)).map((row) => row.enrollmentId));
  const owing = [...(await loadEnrollmentBalances(tenantId, { notArchived: true })).values()].filter(
    (b) => (b.summary.outstandingBalance ?? 0) > 0 && !listed.has(b.enrollmentId)
  );
  if (owing.length === 0) return [];
  const names = await query('SELECT id, full_name FROM students WHERE tenant_id = $1 AND id = ANY($2::uuid[])', [tenantId, owing.map((b) => b.studentId)]);
  const nameOf = new Map(names.rows.map((row) => [row.id as string, row.full_name as string]));
  return owing
    .map((b) => ({
      studentId: b.studentId,
      studentName: nameOf.get(b.studentId) ?? '',
      enrollmentId: b.enrollmentId,
      programType: b.programType,
      amountOwed: b.summary.outstandingBalance ?? 0,
      paid: b.summary.totalPaid,
    }))
    .sort((a, b) => b.amountOwed - a.amountOwed || a.studentName.localeCompare(b.studentName));
}

export interface UnpaidFeeRow {
  id: string;
  studentId: string;
  studentName: string;
  studentArchived: boolean;
  amount: number;
  kind: FeeKind;
  lessonDate: string;
  payee: 'instructor' | 'school';
  owedToId: string | null;
  owedToName: string | null;
}

/** Every unpaid fee, each with who it is owed to. Never added up here: an instructor's isn't the school's money. */
export async function getUnpaidFees(tenantId: string): Promise<UnpaidFeeRow[]> {
  const result = await query(
    `SELECT ff.id, ff.student_id, s.full_name AS student_name, s.archived_at IS NOT NULL AS archived, ff.amount, ff.payee, ${OFFICE_FEE_COLUMNS_SQL}
       FROM fee_flags ff
       JOIN lessons l ON l.id = ff.lesson_id AND l.tenant_id = ff.tenant_id
       JOIN students s ON s.id = ff.student_id AND s.tenant_id = ff.tenant_id
      WHERE ff.tenant_id = $1 AND ff.status = 'outstanding'
      ORDER BY l.date DESC, ff.created_at DESC, ff.id`,
    [tenantId]
  );
  return result.rows.map((row) => ({
    id: row.id,
    studentId: row.student_id,
    studentName: row.student_name,
    studentArchived: row.archived,
    amount: num(row.amount),
    kind: row.kind,
    lessonDate: row.lessonDate,
    payee: row.payee,
    owedToId: row.owedToId,
    owedToName: row.owedToName,
  }));
}

// ---- By instructor -----------------------------------------------------------------

export interface InstructorLessonValue {
  instructorId: string;
  instructorName: string;
  lessons: number;
  hours: number;
  /** What the taught lessons cost: not money received, and not pay (§72). */
  lessonValue: number;
}

/** Completed lessons in a period, for every instructor with one and for the active ones without. */
export async function getLessonValueByInstructor(tenantId: string, { start, end }: ReportingPeriod): Promise<InstructorLessonValue[]> {
  const result = await query(
    `SELECT i.id, i.full_name, COUNT(l.id) AS lessons, COALESCE(SUM(l.duration), 0) AS minutes, COALESCE(SUM(l.cost), 0) AS value
       FROM instructors i
       LEFT JOIN lessons l ON l.instructor_id = i.id AND l.tenant_id = i.tenant_id AND l.status = 'completed'
                          ${start && end ? 'AND l.date >= $2 AND l.date <= $3' : ''}
      WHERE i.tenant_id = $1
      GROUP BY i.id
     HAVING COUNT(l.id) > 0 OR i.status = 'active'
      ORDER BY value DESC, i.full_name, i.id`,
    start && end ? [tenantId, start, end] : [tenantId]
  );
  return result.rows.map((row) => ({
    instructorId: row.id,
    instructorName: row.full_name,
    lessons: Number(row.lessons),
    hours: num(Number(row.minutes) / 60),
    lessonValue: num(row.value),
  }));
}
