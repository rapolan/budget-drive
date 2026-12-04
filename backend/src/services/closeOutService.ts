/**
 * Close out student (docs/ARCHITECTURE.md §67).
 *
 * One guided, all-or-nothing action for a student who is leaving:
 *   1. a required close-out reason (closed list; a note for "Other"),
 *   2. withdraw every active enrollment with that reason,
 *   3. cancel every FUTURE scheduled lesson (start still ahead, by the
 *      school's clock) through the shared cancel write - past lessons are
 *      never touched,
 *   4. keep the derived unpaid balance owed, or write it all off with its
 *      own reason (append-only balance_write_offs rows),
 *   5. archive - only when nothing is left owed.
 * Every step records who and when, and links to ONE student_close_outs row
 * that holds the reason. Everything runs in one transaction with the
 * student, its enrollments and its future lessons locked; the dialog's
 * numbers are re-checked inside it, so a payment or booking that lands
 * between the preview and the confirm rejects the close-out (409) instead
 * of writing a stale amount.
 *
 * Also here: writing off a closed-out student's remaining balance later
 * (from the student record), reversing a write-off, and listing them.
 */

import crypto from 'crypto';
import { getClient } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { createLogger } from '../utils/logger';
import { getTenantSettings } from './tenantService';
import {
  resolveTenantTimezone,
  tenantLocalDateSql,
  tenantWallClockInstantSql,
} from '../utils/tenantTime';
import {
  CLOSE_OUT_REASONS,
  CLOSE_OUT_REASON_LABELS,
  CloseOutReason,
  WRITE_OFF_REASONS,
  WriteOffReason,
  WRITE_OFF_REVERSAL_REASONS,
  WriteOffReversalReason,
  closeOutWithdrawnReasonText,
  hasNote,
  noteRequired,
} from '../utils/closeOutReasons';
import {
  Queryable,
  poolQueryable,
  loadEnrollmentBalances,
  totalOutstanding,
  round2,
  EnrollmentBalance,
} from './balanceService';
import { markEnrollmentsWithdrawn } from './enrollmentService';
import {
  markLessonsCancelled,
  queueLessonCancellationNotices,
  cancelPendingLessonReminders,
  syncCancelledLessonsToCalendar,
} from './lessonService';
import * as feeFlagService from './feeFlagService';
import { sealAndArchiveStudent } from './studentService';
import { computeWriteOffLedgerHash } from './receiptService';
import { closeOutUnavailableReasonFor, writeOffUnavailableReasonFor } from './closeOutRecords';

const logger = createLogger('CloseOutService');

export const CLOSE_OUT_NOT_AVAILABLE = 'CLOSE_OUT_NOT_AVAILABLE';
export const BALANCE_CHANGED = 'BALANCE_CHANGED';
export const LESSONS_CHANGED = 'LESSONS_CHANGED';
export const BALANCE_CHANGED_MESSAGE = 'The balance changed - please review again.';
export const LESSONS_CHANGED_MESSAGE = 'The scheduled lessons changed - please review again.';

// ---------------------------------------------------------------------------
// Shared state, read the same way by the preview and the confirm
// ---------------------------------------------------------------------------

interface FutureLesson {
  id: string;
  enrollmentId: string;
  instructorId: string;
  instructorName: string | null;
  date: string; // school-local YYYY-MM-DD
  startTime: string; // school-local HH:MM:SS
  endTime: string;
  hoursUntilStart: number;
}

interface CloseOutState {
  student: { id: string; fullName: string; archivedAt: Date | null };
  enrollments: { id: string; programType: 'driver_training' | 'driver_education'; status: string; completed: boolean }[];
  hasCloseOut: boolean;
  futureLessons: FutureLesson[];
  pastLessonsKept: number;
  balances: Map<string, EnrollmentBalance>;
  totalOwed: number;
  lateWindowHours: number;
  lateFeeAmount: number;
  contactEmail: string | null;
}

async function loadCloseOutState(
  db: Queryable,
  tenantId: string,
  studentId: string,
  timezone: string,
  lock: boolean
): Promise<CloseOutState> {
  const studentResult = await db.query(
    `SELECT id, full_name, email, archived_at FROM students
     WHERE id = $1 AND tenant_id = $2 ${lock ? 'FOR UPDATE' : ''}`,
    [studentId, tenantId]
  );
  if (studentResult.rows.length === 0) {
    // Unknown id and another school's student look the same (404, never 403).
    throw new AppError('Student not found', 404);
  }
  const studentRow = studentResult.rows[0];

  const enrollmentResult = await db.query(
    `SELECT id, program_type, status, completed FROM enrollments
     WHERE student_id = $1 AND tenant_id = $2
     ORDER BY created_at ASC ${lock ? 'FOR UPDATE' : ''}`,
    [studentId, tenantId]
  );

  const closeOutResult = await db.query(
    `SELECT count(*) AS n FROM student_close_outs WHERE student_id = $1 AND tenant_id = $2`,
    [studentId, tenantId]
  );

  const startInstant = tenantWallClockInstantSql('l.date', 'l.start_time', 3);
  const futureResult = await db.query(
    `SELECT l.id, l.enrollment_id, l.instructor_id, i.full_name AS instructor_name,
            l.date::text AS date, l.start_time::text AS start_time, l.end_time::text AS end_time,
            EXTRACT(EPOCH FROM (${startInstant} - NOW())) / 3600.0 AS hours_until_start
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
     LEFT JOIN instructors i ON i.id = l.instructor_id AND i.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 AND e.student_id = $2
       AND l.status = 'scheduled'
       AND ${startInstant} > NOW()
     ORDER BY l.date, l.start_time, l.id
     ${lock ? 'FOR UPDATE OF l' : ''}`,
    [tenantId, studentId, timezone]
  );
  const futureLessons: FutureLesson[] = futureResult.rows.map((row) => ({
    id: row.id,
    enrollmentId: row.enrollment_id,
    instructorId: row.instructor_id,
    instructorName: row.instructor_name,
    date: row.date,
    startTime: row.start_time,
    endTime: row.end_time,
    hoursUntilStart: Number(row.hours_until_start),
  }));

  const allLessonsResult = await db.query(
    `SELECT count(*) AS n FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 AND e.student_id = $2`,
    [tenantId, studentId]
  );

  // The balance as it will stand once this close-out cancels the future
  // lessons (a scheduled lesson counts toward cost until cancelled) - what
  // the dialog shows, what keep-owed records and what a write-off forgives.
  const balances = await loadEnrollmentBalances(tenantId, { studentId }, db, {
    excludeLessonIds: futureLessons.map((l) => l.id),
  });

  const settings = await getTenantSettings(tenantId);
  const lateWindowHours = settings?.cancellationFeeWindowHours != null ? Number(settings.cancellationFeeWindowHours) : 0;
  const lateFeeAmount = settings?.cancellationFeeAmount != null ? Number(settings.cancellationFeeAmount) : 0;

  // The student's own email, else their primary (then any) guardian's.
  let contactEmail: string | null = studentRow.email || null;
  if (!contactEmail) {
    const guardianResult = await db.query(
      `SELECT g.email FROM student_guardians sg
       JOIN guardians g ON g.id = sg.guardian_id AND g.tenant_id = sg.tenant_id
       WHERE sg.student_id = $1 AND sg.tenant_id = $2 AND g.email IS NOT NULL AND g.email <> ''
       ORDER BY sg.is_primary DESC, sg.created_at ASC
       LIMIT 1`,
      [studentId, tenantId]
    );
    contactEmail = guardianResult.rows[0]?.email ?? null;
  }

  return {
    student: { id: studentRow.id, fullName: studentRow.full_name, archivedAt: studentRow.archived_at },
    enrollments: enrollmentResult.rows.map((row) => ({
      id: row.id,
      programType: row.program_type,
      status: row.status,
      completed: row.completed === true,
    })),
    hasCloseOut: Number(closeOutResult.rows[0].n) > 0,
    futureLessons,
    pastLessonsKept: Number(allLessonsResult.rows[0].n) - futureLessons.length,
    balances,
    totalOwed: totalOutstanding(balances.values()),
    lateWindowHours,
    lateFeeAmount,
    contactEmail,
  };
}

/**
 * Close out is offered for a student still in the working lists who has an
 * active enrollment, or a withdrawn one that was never closed out (a plain
 * Withdraw from before this feature). The §66 delete dialog uses the same
 * rule to decide whether to show "Close out instead".
 */
function closeOutUnavailableReason(state: CloseOutState): string | null {
  return closeOutUnavailableReasonFor({
    archived: !!state.student.archivedAt,
    hasActive: state.enrollments.some((e) => e.status === 'active'),
    hasOpenWithdrawn: state.enrollments.some((e) => e.status === 'withdrawn' && !e.completed),
    hasCloseOut: state.hasCloseOut,
  });
}

// ---------------------------------------------------------------------------
// Preview
// ---------------------------------------------------------------------------

export interface CloseOutPreview {
  studentId: string;
  studentName: string;
  available: boolean;
  unavailableReason: string | null;
  enrollmentsToWithdraw: { id: string; programType: string }[];
  pastLessonsKept: number;
  futureLessons: (Omit<FutureLesson, 'hoursUntilStart'> & { withinLateWindow: boolean })[];
  lateWindowHours: number;
  lateFeeAmount: number;
  totalOwed: number;
  owedByEnrollment: { enrollmentId: string; programType: string; outstanding: number }[];
  // The family has an email on file for the optional summary.
  canNotifyStudent: boolean;
}

export async function getCloseOutPreview(tenantId: string, studentId: string): Promise<CloseOutPreview> {
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const state = await loadCloseOutState(poolQueryable, tenantId, studentId, timezone, false);
  const unavailableReason = closeOutUnavailableReason(state);

  return {
    studentId: state.student.id,
    studentName: state.student.fullName,
    available: unavailableReason === null,
    unavailableReason,
    enrollmentsToWithdraw: state.enrollments
      .filter((e) => e.status === 'active')
      .map((e) => ({ id: e.id, programType: e.programType })),
    pastLessonsKept: state.pastLessonsKept,
    futureLessons: state.futureLessons.map(({ hoursUntilStart, ...lesson }) => ({
      ...lesson,
      withinLateWindow: hoursUntilStart <= state.lateWindowHours,
    })),
    lateWindowHours: state.lateWindowHours,
    lateFeeAmount: state.lateFeeAmount,
    totalOwed: state.totalOwed,
    owedByEnrollment: [...state.balances.values()]
      .filter((b) => (b.summary.outstandingBalance ?? 0) > 0)
      .map((b) => ({
        enrollmentId: b.enrollmentId,
        programType: b.programType,
        outstanding: b.summary.outstandingBalance ?? 0,
      })),
    canNotifyStudent: state.contactEmail !== null,
  };
}

// ---------------------------------------------------------------------------
// Write-off rows (shared by close-out and the later write-off)
// ---------------------------------------------------------------------------

async function insertWriteOff(
  db: Queryable,
  tenantId: string,
  entry: {
    enrollmentId: string;
    entryType: 'write_off' | 'reversal';
    amount: number;
    reasonCode: string;
    note: string | null;
    reversesId: string | null;
    closeOutId: string | null;
    userId: string;
  }
): Promise<string> {
  const id = crypto.randomUUID();
  // Postgres's own now(), read as a UTC string and written back verbatim,
  // so the hash and the stored created_at are the same instant (same
  // pattern as adjustmentService.createAdjustment).
  const nowResult = await db.query(
    `SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS created_at_iso`
  );
  const createdAtIso: string = nowResult.rows[0].created_at_iso;
  const amount = round2(entry.amount);
  const ledgerHash = computeWriteOffLedgerHash({
    writeOffId: id,
    enrollmentId: entry.enrollmentId,
    entryType: entry.entryType,
    amount,
    reasonCode: entry.reasonCode,
    reversesId: entry.reversesId,
    closeOutId: entry.closeOutId,
    createdAt: createdAtIso,
  });
  await db.query(
    `INSERT INTO balance_write_offs
       (id, tenant_id, enrollment_id, entry_type, amount, reason_code, note, reverses_id, close_out_id,
        created_by, created_at, ledger_hash)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamp, $12)`,
    [
      id,
      tenantId,
      entry.enrollmentId,
      entry.entryType,
      amount,
      entry.reasonCode,
      entry.note,
      entry.reversesId,
      entry.closeOutId,
      entry.userId,
      createdAtIso,
      ledgerHash,
    ]
  );
  return id;
}

function cleanNote(note: unknown): string | null {
  return hasNote(note) ? note.trim() : null;
}

function assertReason<T extends string>(
  value: unknown,
  allowed: readonly T[],
  label: string,
  note: unknown
): T {
  if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
    throw new AppError(`Invalid ${label}. Choose one of: ${allowed.join(', ')}.`, 400);
  }
  if (noteRequired(value) && !hasNote(note)) {
    throw new AppError(`A note is required when the ${label} is "Other".`, 400);
  }
  return value as T;
}

function sameAmount(a: number, b: number): boolean {
  return Math.round(a * 100) === Math.round(b * 100);
}

// ---------------------------------------------------------------------------
// Close out
// ---------------------------------------------------------------------------

export interface CloseOutInput {
  reasonCode: string;
  note?: string | null;
  balanceAction: 'keep_owed' | 'write_off';
  writeOffReasonCode?: string | null;
  writeOffNote?: string | null;
  // What the dialog showed - re-checked under lock.
  expectedOutstanding: number;
  expectedFutureLessonIds: string[];
  // Late-window lessons the user ticked "Flag late-cancellation fee" for.
  lateFeeLessonIds?: string[];
  notifyStudent?: boolean;
}

export interface CloseOutResult {
  closeOutId: string;
  enrollmentsWithdrawn: number;
  lessonsCancelled: number;
  pastLessonsKept: number;
  amountWrittenOff: number;
  amountKeptOwed: number;
  archived: boolean;
  feeFlagsCreated: number;
  studentNotified: boolean;
}

export async function closeOutStudent(
  tenantId: string,
  studentId: string,
  userId: string,
  input: CloseOutInput
): Promise<CloseOutResult> {
  const reasonCode = assertReason<CloseOutReason>(input.reasonCode, CLOSE_OUT_REASONS, 'close-out reason', input.note);
  const note = cleanNote(input.note);
  if (input.balanceAction !== 'keep_owed' && input.balanceAction !== 'write_off') {
    throw new AppError('Invalid balanceAction. Choose one of: keep_owed, write_off.', 400);
  }
  const expectedOutstanding = Number(input.expectedOutstanding);
  if (!Number.isFinite(expectedOutstanding)) {
    throw new AppError('expectedOutstanding must be a number', 400);
  }
  if (!Array.isArray(input.expectedFutureLessonIds)) {
    throw new AppError('expectedFutureLessonIds must be a list', 400);
  }
  const lateFeeLessonIds = input.lateFeeLessonIds ?? [];
  if (!Array.isArray(lateFeeLessonIds)) {
    throw new AppError('lateFeeLessonIds must be a list', 400);
  }
  const notifyStudent = input.notifyStudent === true;
  if (notifyStudent && reasonCode === 'duplicate_record') {
    throw new AppError('A duplicate record never sends the student an email.', 400);
  }

  const settings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(settings?.timezone);

  const client = await getClient();
  let cancelledLessons: { id: string; instructorId: string }[] = [];
  let result: CloseOutResult;
  try {
    await client.query('BEGIN');

    const state = await loadCloseOutState(client, tenantId, studentId, timezone, true);
    const unavailable = closeOutUnavailableReason(state);
    if (unavailable) {
      throw new AppError(unavailable, 409, undefined, CLOSE_OUT_NOT_AVAILABLE);
    }

    // Re-check what the dialog showed, now that everything is locked.
    if (!sameAmount(state.totalOwed, expectedOutstanding)) {
      throw new AppError(BALANCE_CHANGED_MESSAGE, 409, undefined, BALANCE_CHANGED, {
        totalOwed: state.totalOwed,
      });
    }
    const futureIds = state.futureLessons.map((l) => l.id).sort();
    const expectedIds = [...input.expectedFutureLessonIds].map(String).sort();
    if (futureIds.length !== expectedIds.length || futureIds.some((id, i) => id !== expectedIds[i])) {
      throw new AppError(LESSONS_CHANGED_MESSAGE, 409, undefined, LESSONS_CHANGED);
    }

    const lateLessons = new Map(
      state.futureLessons.filter((l) => l.hoursUntilStart <= state.lateWindowHours).map((l) => [l.id, l])
    );
    const feeLessonIds = [...new Set(lateFeeLessonIds.map(String))];
    for (const id of feeLessonIds) {
      if (!lateLessons.has(id)) {
        throw new AppError('A late-cancellation fee can only be flagged for a lesson inside the late-cancellation window.', 400);
      }
    }

    let writeOffReasonCode: WriteOffReason | null = null;
    let writeOffNote: string | null = null;
    const owingEnrollments = [...state.balances.values()].filter((b) => (b.summary.outstandingBalance ?? 0) > 0);
    if (input.balanceAction === 'write_off' && state.totalOwed > 0) {
      writeOffReasonCode = assertReason<WriteOffReason>(
        input.writeOffReasonCode,
        WRITE_OFF_REASONS,
        'write-off reason',
        input.writeOffNote
      );
      writeOffNote = cleanNote(input.writeOffNote);
    }
    const amountWrittenOff = writeOffReasonCode ? state.totalOwed : 0;
    const amountKeptOwed = round2(state.totalOwed - amountWrittenOff);
    // Archive needs every enrollment completed or withdrawn once this runs
    // (or one completed, §16). An enrollment left 'inactive'/'suspended'
    // (nothing writes those today) just means no archive, never a failure.
    const sealable =
      state.enrollments.some((e) => e.completed) ||
      state.enrollments.every((e) => e.completed || e.status === 'active' || e.status === 'withdrawn');
    const willArchive = amountKeptOwed === 0 && sealable;

    if (notifyStudent && state.futureLessons.length > 0 && !state.contactEmail) {
      throw new AppError('There is no email on file for this student or their guardian.', 400);
    }
    const studentNotified = notifyStudent && state.futureLessons.length > 0 && state.contactEmail !== null;

    const activeEnrollmentIds = state.enrollments.filter((e) => e.status === 'active').map((e) => e.id);
    const closeOutId = crypto.randomUUID();

    // 1. The close-out record (its id is what every later step points at).
    await client.query(
      `INSERT INTO student_close_outs
         (id, tenant_id, student_id, reason_code, note, enrollments_withdrawn, lessons_cancelled,
          amount_written_off, amount_kept_owed, archived, student_notified, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
      [
        closeOutId,
        tenantId,
        studentId,
        reasonCode,
        note,
        activeEnrollmentIds.length,
        state.futureLessons.length,
        amountWrittenOff,
        amountKeptOwed,
        willArchive,
        studentNotified,
        userId,
      ]
    );

    // 2. Withdraw every active enrollment (the shared withdraw write).
    await markEnrollmentsWithdrawn(client, tenantId, activeEnrollmentIds, {
      userId,
      reason: closeOutWithdrawnReasonText(reasonCode, note),
      closeOutId,
    });

    // 3. Cancel future lessons (the shared cancel write), cancel their
    //    reminders, notify each instructor; fee flags only where ticked.
    const cancelled = await markLessonsCancelled(client, tenantId, state.futureLessons.map((l) => l.id), {
      userId,
      closeOutId,
    });
    for (const lesson of cancelled) {
      await queueLessonCancellationNotices(client, tenantId, lesson, { student: false, instructor: true });
    }
    await cancelPendingLessonReminders(client, tenantId, cancelled.map((l) => l.id));
    for (const lessonId of feeLessonIds) {
      const lesson = lateLessons.get(lessonId) as FutureLesson;
      await feeFlagService.createFeeFlag(
        tenantId,
        studentId,
        lesson.enrollmentId,
        lesson.id,
        state.lateFeeAmount,
        `Late cancellation (closed out: ${CLOSE_OUT_REASON_LABELS[reasonCode]})`,
        client
      );
    }
    if (studentNotified) {
      // ONE summary email listing every cancelled lesson (rendered from
      // lessons.close_out_id when it is sent), never one per lesson.
      await client.query(
        `INSERT INTO notification_queue (
           tenant_id, lesson_id, close_out_id, notification_type, recipient_email, recipient_type,
           scheduled_send_time, status, created_at, updated_at
         ) VALUES ($1, $2, $3, 'close_out_summary', $4, 'student', NOW(), 'pending', NOW(), NOW())`,
        [tenantId, state.futureLessons[0].id, closeOutId, state.contactEmail]
      );
    }

    // 4. Write off (full remaining balance, per owing enrollment).
    if (writeOffReasonCode) {
      for (const b of owingEnrollments) {
        await insertWriteOff(client, tenantId, {
          enrollmentId: b.enrollmentId,
          entryType: 'write_off',
          amount: b.summary.outstandingBalance ?? 0,
          reasonCode: writeOffReasonCode,
          note: writeOffNote,
          reversesId: null,
          closeOutId,
          userId,
        });
      }
    }

    // 5. Archive only when nothing is left owed.
    if (willArchive) {
      await sealAndArchiveStudent(client, tenantId, studentId, userId);
    }

    await client.query('COMMIT');

    cancelledLessons = cancelled;
    result = {
      closeOutId,
      enrollmentsWithdrawn: activeEnrollmentIds.length,
      lessonsCancelled: cancelled.length,
      pastLessonsKept: state.pastLessonsKept,
      amountWrittenOff,
      amountKeptOwed,
      archived: willArchive,
      feeFlagsCreated: feeLessonIds.length,
      studentNotified,
    };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }

  // After COMMIT only: mark the instructors' Google Calendar events
  // cancelled, exactly as the normal cancel path does.
  syncCancelledLessonsToCalendar(cancelledLessons, tenantId);

  logger.info('Student closed out', {
    tenantId,
    studentId,
    closeOutId: result.closeOutId,
    reasonCode,
    lessonsCancelled: result.lessonsCancelled,
    archived: result.archived,
  });
  return result;
}

// ---------------------------------------------------------------------------
// Write off a closed-out student's remaining balance later
// ---------------------------------------------------------------------------

export interface WriteOffInput {
  reasonCode: string;
  note?: string | null;
  expectedOutstanding: number;
}

/**
 * Writes off the FULL remaining balance of a closed-out student (no partial
 * amounts), per owing enrollment. Allowed only for a student who is closed
 * out (has a close-out and no active enrollment) and still in the working
 * lists. Does not archive: with the balance settled the student appears on
 * Ready to Archive straight away.
 */
export async function writeOffStudentBalance(
  tenantId: string,
  studentId: string,
  userId: string,
  input: WriteOffInput
): Promise<{ amountWrittenOff: number; writeOffIds: string[] }> {
  const reasonCode = assertReason<WriteOffReason>(input.reasonCode, WRITE_OFF_REASONS, 'write-off reason', input.note);
  const note = cleanNote(input.note);
  const expectedOutstanding = Number(input.expectedOutstanding);
  if (!Number.isFinite(expectedOutstanding)) {
    throw new AppError('expectedOutstanding must be a number', 400);
  }

  const client = await getClient();
  try {
    await client.query('BEGIN');
    const studentResult = await client.query(
      `SELECT id, archived_at FROM students WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [studentId, tenantId]
    );
    if (studentResult.rows.length === 0) {
      throw new AppError('Student not found', 404);
    }
    if (studentResult.rows[0].archived_at) {
      throw new AppError('This student is archived. Restore them from the Archive first.', 409);
    }
    const enrollments = await client.query(
      `SELECT id, status, completed FROM enrollments WHERE student_id = $1 AND tenant_id = $2 FOR UPDATE`,
      [studentId, tenantId]
    );
    const closeOuts = await client.query(
      `SELECT count(*) AS n FROM student_close_outs WHERE student_id = $1 AND tenant_id = $2`,
      [studentId, tenantId]
    );
    // The same rule Who owes you uses to offer Write off.
    const writeOffUnavailable = writeOffUnavailableReasonFor({
      archived: false,
      hasActive: enrollments.rows.some((e) => e.status === 'active'),
      hasOpenWithdrawn: enrollments.rows.some((e) => e.status === 'withdrawn' && !e.completed),
      hasCloseOut: Number(closeOuts.rows[0].n) > 0,
    });
    if (writeOffUnavailable) {
      throw new AppError(writeOffUnavailable, 409, undefined, CLOSE_OUT_NOT_AVAILABLE);
    }

    const balances = await loadEnrollmentBalances(tenantId, { studentId }, client);
    const owed = totalOutstanding(balances.values());
    if (!sameAmount(owed, expectedOutstanding)) {
      throw new AppError(BALANCE_CHANGED_MESSAGE, 409, undefined, BALANCE_CHANGED, { totalOwed: owed });
    }
    if (owed <= 0) {
      throw new AppError('Nothing is owed, so there is nothing to write off.', 409);
    }

    const writeOffIds: string[] = [];
    for (const b of balances.values()) {
      const outstanding = b.summary.outstandingBalance ?? 0;
      if (outstanding <= 0) continue;
      writeOffIds.push(
        await insertWriteOff(client, tenantId, {
          enrollmentId: b.enrollmentId,
          entryType: 'write_off',
          amount: outstanding,
          reasonCode,
          note,
          reversesId: null,
          closeOutId: null,
          userId,
        })
      );
    }
    await client.query('COMMIT');
    logger.info('Closed-out balance written off', { tenantId, studentId, amount: owed });
    return { amountWrittenOff: owed, writeOffIds };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Reverse a write-off
// ---------------------------------------------------------------------------

/**
 * Undoes a write-off by adding a reversal row for the same amount - the
 * original is never edited or deleted. The money is owed again. Refused for
 * an archived student (restore first, so the balance shows up in the lists
 * Rob collects from), for a reversal (can't reverse a reversal) and for an
 * entry already reversed (409).
 */
export async function reverseWriteOff(
  tenantId: string,
  writeOffId: string,
  userId: string,
  input: { reasonCode: string; note?: string | null }
): Promise<{ reversalId: string; amount: number }> {
  const reasonCode = assertReason<WriteOffReversalReason>(
    input.reasonCode,
    WRITE_OFF_REVERSAL_REASONS,
    'reversal reason',
    input.note
  );
  const note = cleanNote(input.note);

  const client = await getClient();
  try {
    await client.query('BEGIN');
    const original = await client.query(
      `SELECT w.id, w.enrollment_id, w.entry_type, w.amount, s.archived_at
       FROM balance_write_offs w
       JOIN enrollments e ON e.id = w.enrollment_id AND e.tenant_id = w.tenant_id
       JOIN students s ON s.id = e.student_id AND s.tenant_id = e.tenant_id
       WHERE w.id = $1 AND w.tenant_id = $2`,
      [writeOffId, tenantId]
    );
    if (original.rows.length === 0) {
      throw new AppError('Write-off not found', 404);
    }
    const row = original.rows[0];
    if (row.entry_type !== 'write_off') {
      throw new AppError('A reversal can\'t be reversed.', 400);
    }
    if (row.archived_at) {
      throw new AppError('This student is archived. Restore them from the Archive first.', 409);
    }
    // Lock the enrollment so this and a concurrent close-out/write-off on
    // the same enrollment can't interleave.
    await client.query(`SELECT id FROM enrollments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [
      row.enrollment_id,
      tenantId,
    ]);
    const already = await client.query(
      `SELECT 1 FROM balance_write_offs WHERE reverses_id = $1 AND tenant_id = $2`,
      [writeOffId, tenantId]
    );
    if (already.rows.length > 0) {
      throw new AppError('This write-off has already been reversed.', 409);
    }

    const amount = Number(row.amount);
    const reversalId = await insertWriteOff(client, tenantId, {
      enrollmentId: row.enrollment_id,
      entryType: 'reversal',
      amount,
      reasonCode,
      note,
      reversesId: writeOffId,
      closeOutId: null,
      userId,
    });
    await client.query('COMMIT');
    logger.info('Write-off reversed', { tenantId, writeOffId, reversalId });
    return { reversalId, amount };
  } catch (error) {
    await client.query('ROLLBACK');
    // Two reversals racing: the UNIQUE(reverses_id) constraint stops the second.
    if ((error as { code?: string }).code === '23505') {
      throw new AppError('This write-off has already been reversed.', 409);
    }
    throw error;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------
// Listing (payment history)
// ---------------------------------------------------------------------------

export interface WriteOffEntry {
  id: string;
  enrollmentId: string;
  programType: string;
  entryType: 'write_off' | 'reversal';
  amount: number;
  reasonCode: string;
  note: string | null;
  reversesId: string | null;
  reversedById: string | null;
  closeOutId: string | null;
  createdByName: string | null;
  // School-local date (YYYY-MM-DD), resolved in SQL.
  createdAtDateLocal: string;
}

export async function getWriteOffsForStudent(tenantId: string, studentId: string): Promise<WriteOffEntry[]> {
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const result = await poolQueryable.query(
    `SELECT w.id, w.enrollment_id, e.program_type, w.entry_type, w.amount, w.reason_code, w.note,
            w.reverses_id, r.id AS reversed_by_id, w.close_out_id, u.full_name AS created_by_name,
            ${tenantLocalDateSql('w.created_at', 3)} AS created_at_date_local
     FROM balance_write_offs w
     JOIN enrollments e ON e.id = w.enrollment_id AND e.tenant_id = w.tenant_id
     LEFT JOIN balance_write_offs r ON r.reverses_id = w.id AND r.tenant_id = w.tenant_id
     LEFT JOIN users u ON u.id = w.created_by
     WHERE w.tenant_id = $1 AND e.student_id = $2
     ORDER BY w.created_at ASC, w.id ASC`,
    [tenantId, studentId, timezone]
  );
  return result.rows.map((row) => ({
    id: row.id,
    enrollmentId: row.enrollment_id,
    programType: row.program_type,
    entryType: row.entry_type,
    amount: Number(row.amount),
    reasonCode: row.reason_code,
    note: row.note,
    reversesId: row.reverses_id,
    reversedById: row.reversed_by_id,
    closeOutId: row.close_out_id,
    createdByName: row.created_by_name,
    createdAtDateLocal: row.created_at_date_local,
  }));
}
