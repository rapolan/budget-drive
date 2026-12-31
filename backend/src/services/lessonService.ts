/**
 * Lesson Service
 * Business logic for lesson/appointment management
 * CRITICAL: All queries filtered by tenant_id for multi-tenant security
 *
 * BDP Integration: Treasury splits recorded on lesson booking (Phase 1)
 */

import { query, getClient } from '../config/database';
import { computeBalance, loadEnrollmentBalances, round2, Queryable, poolQueryable } from './balanceService';
import { LESSON_DATE_TEXT_SQL, logLessonBooked, logLessonEdited, logLessonMarked, type LessonForAudit } from './lessonAudit';
import { Lesson, SchedulingConflict } from '../types';
import { AppError } from '../middleware/errorHandler';
import { ledger } from './Ledger';
import { saveNoteVersion } from './lessonNoteVersions';
import lessonInviteService from './lessonInviteService';
import { validateLessonBooking, findOverlaps } from './schedulingService';
import { COMMIT_UNKNOWN, withBookingLocks, withTransaction, type BookingLockTarget } from './bookingLocks';
import { activeCars, pickCar } from './bookingCars';
import { waiveLessonFees, type Actor } from './approvalService';
import { HOLDS_ITS_TIME_SQL, bookingWindow, carsFor, holdsItsTime } from '../utils/bookingRules';
import { getTenantSettings } from './tenantService';
import { keysToCamel } from '../utils/caseConversion';
import { countsAsDriving, countsAsDrivingSql } from '../utils/drivingLessons';
import { type CancelReason, cancelReasonWaivesFee } from '../utils/cancelReasons';
import {
  lessonContactForInstructor,
  lessonTrainingForInstructor,
  needsGuardianContact,
  type InstructorLessonContact,
  type InstructorLessonTraining,
} from '../utils/instructorStudentView';
import { getStandings, lessonHasContact } from './instructorStudents';
import { getTrainingProgress } from './studentService';
import { getGuardiansForStudentsBatch } from './studentGuardianService';
import { createLogger } from '../utils/logger';
import * as notificationService from './notificationService';
import * as feeFlagService from './feeFlagService';
import { getActiveDriverTrainingEnrollment } from './enrollmentService';
import { priceOfNewLesson } from './lessonPrice';
import { createPayment } from './paymentService';
import {
  resolveTenantTimezone,
  tenantToday,
  formatInTenantZone,
  zonedWallClockToUtc,
  instantBeforeTenantWallClock,
  utcTimestampParamSql,
} from '../utils/tenantTime';
import {
  syncLessonToGoogle,
  removeLessonEventFromInstructorCalendar,
  queueStudentCalendarResync,
} from './googleCalendarSyncService';

const logger = createLogger('LessonService');

// Resolves the tenant's configured timezone (Constraint B/C - see
// backend/src/utils/tenantTime.ts). A lesson's stored date/start_time/
// end_time are wall-clock values meant in the TENANT's timezone; this is
// what makes storing/reading them correct regardless of where the server
// or the booking browser physically are.
const resolveTimezone = async (tenantId: string): Promise<string> => {
  const settings = await getTenantSettings(tenantId);
  return resolveTenantTimezone(settings?.timezone);
};

// Fires the Google Calendar sync for a lesson without awaiting it on the
// request path - called after each of the 5 lesson-mutating functions'
// own DB write has already succeeded (create/update/complete/no-show/
// cancel), so a slow or failing Google call can never delay or fail the
// lesson write itself. syncLessonToGoogle already catches and logs
// everything internally (including recording last_sync_error), but this
// wrapper catches here too as a last-resort guard against an unexpected
// synchronous throw, since this call is intentionally not part of any
// caller's try/catch (it runs after this function has already returned
// conceptually - fire-and-forget).
const triggerGoogleCalendarSync = (lessonId: string, instructorId: string, tenantId: string): void => {
  syncLessonToGoogle(lessonId, instructorId, tenantId).catch((error) => {
    logger.warn('Unexpected error firing Google Calendar sync (non-blocking)', {
      tenantId,
      instructorId,
      lessonId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  });
};

// Re-syncs the student's upcoming events on every instructor's calendar
// (docs/ARCHITECTURE.md §93): they show the student's progress and the
// previous lesson's after-lesson note, which change when a lesson is
// completed, no-showed or cancelled, or a note is saved. Fire-and-forget,
// same guard as triggerGoogleCalendarSync above.
const triggerStudentCalendarResync = (tenantId: string, studentId: string | null | undefined): void => {
  if (!studentId) return;
  try {
    queueStudentCalendarResync(tenantId, studentId).catch((error) => {
      logger.warn('Unexpected error firing the student calendar re-sync (non-blocking)', {
        tenantId,
        studentId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    });
  } catch (error) {
    logger.warn('Unexpected error firing the student calendar re-sync (non-blocking)', {
      tenantId,
      studentId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
};

/** A row of lessons as the app gets it, saying whether it counts as driving (§121). */
const toLesson = <T extends Lesson = Lesson>(row: Record<string, unknown>): T => {
  const lesson = keysToCamel(row) as T;
  return { ...lesson, countsAsDriving: countsAsDriving(lesson.lessonType) };
};

/** What a write on lessons gives back: toAudited reads it. */
const RETURNING_LESSON = `RETURNING *, ${LESSON_DATE_TEXT_SQL}, (SELECT e.student_id FROM enrollments e WHERE e.id = lessons.enrollment_id) AS student_id`;

/** The saved lesson twice: as the app gets it, and for its line in the logbook (§107). */
const toAudited = (row: Record<string, unknown>): { lesson: Lesson; saved: LessonForAudit } => {
  const { existing_date_text: _text, ...columns } = row;
  return { lesson: toLesson(columns), saved: keysToCamel(row) as LessonForAudit };
};

/** "13:00", "13:00:00" -> "13:00" (start/end times are stored to the minute). */
const toHourMinute = (value: unknown): string => (typeof value === 'string' ? value.slice(0, 5) : '');

/**
 * Whether an update moved the lesson: another date, start or end time, or
 * instructor than the stored one. Fields not sent count as unchanged.
 * existingDateText is the stored date as text (never a parsed JS Date, see
 * updateLesson).
 */
export const lessonWasMoved = (
  existing: Pick<Lesson, 'startTime' | 'endTime' | 'instructorId'> & { existingDateText: string },
  data: Partial<Lesson>
): boolean => {
  if (data.date !== undefined) {
    const raw = data.date as unknown;
    const newDate = raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw).slice(0, 10);
    if (newDate !== existing.existingDateText) return true;
  }
  if (data.startTime !== undefined && toHourMinute(data.startTime) !== toHourMinute(existing.startTime)) return true;
  if (data.endTime !== undefined && toHourMinute(data.endTime) !== toHourMinute(existing.endTime)) return true;
  if (data.instructorId !== undefined && data.instructorId !== existing.instructorId) return true;
  return false;
};

export const getAllLessons = async (
  tenantId: string,
  page: number = 1,
  limit: number = 50
): Promise<{ lessons: Lesson[]; total: number; page: number; totalPages: number }> => {
  const startTime = Date.now();
  logger.info('Fetching all lessons', { tenantId, page, limit });

  try {
    const offset = (page - 1) * limit;

    // Get total count
    const countResult = await query(
      'SELECT COUNT(*) FROM lessons WHERE tenant_id = $1',
      [tenantId]
    );
    const total = parseInt(countResult.rows[0].count);
    const totalPages = Math.ceil(total / limit);

    // Get paginated lessons with creator/editor names. created_by_name/
    // updated_by_name resolve the audit columns' user IDs to display names
    // for the Lessons list's History column (AuditColumn) - left joins
    // since created_by/updated_by are nullable and users.id ON DELETE SET
    // NULL can leave them null too. Mirrors studentService.getAllStudents's
    // identical fix.
    const result = await query(
      `SELECT l.*, e.student_id AS student_id, s.full_name AS student_name, cu.full_name AS created_by_name, uu.full_name AS updated_by_name
       FROM lessons l
       JOIN enrollments e ON e.id = l.enrollment_id
       JOIN students s ON s.id = e.student_id AND s.tenant_id = l.tenant_id
       LEFT JOIN users cu ON cu.id = l.created_by
       LEFT JOIN users uu ON uu.id = l.updated_by
       WHERE l.tenant_id = $1
       ORDER BY l.date DESC, l.start_time DESC
       LIMIT $2 OFFSET $3`,
      [tenantId, limit, offset]
    );

    const duration = Date.now() - startTime;
    logger.info('Successfully fetched lessons', {
      tenantId,
      count: result.rows.length,
      total,
      page,
      duration: `${duration}ms`,
    });

    return {
      lessons: result.rows.map((row) => toLesson(row)),
      total,
      page,
      totalPages,
    };
  } catch (error) {
    logger.error('Failed to fetch lessons', error as Error, { tenantId, page, limit });
    throw error;
  }
};

export interface LessonSearch {
  /** Words; each must be in the student's or the instructor's name. */
  q?: string;
  /** YYYY-MM-DD, both included. */
  from?: string;
  to?: string;
  status?: string;
  instructorId?: string;
  page: number;
  limit: number;
}

/**
 * Every lesson of the school that fits, one page at a time (docs/ARCHITECTURE.md
 * §105): today and later first, soonest first, then before today, newest
 * first. "Today" is the school's. Never log `q`: it is a person's name.
 */
export const searchLessons = async (
  tenantId: string,
  { q = '', from, to, status, instructorId, page, limit }: LessonSearch
): Promise<{
  lessons: (Lesson & { instructorName: string })[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
  counts: { comingUp: number; past: number };
}> => {
  const today = tenantToday(await resolveTimezone(tenantId));

  const params: unknown[] = [tenantId, today];
  const param = (value: unknown) => `$${params.push(value)}`;
  const where = ['l.tenant_id = $1'];
  for (const word of new Set(q.split(/\s+/).filter(Boolean))) {
    // %, _ and \ mean something in LIKE; here they are plain characters.
    const pattern = param(`%${word.replace(/[\\%_]/g, '\\$&')}%`);
    where.push(`(s.full_name ILIKE ${pattern} OR i.full_name ILIKE ${pattern})`);
  }
  if (from) where.push(`l.date >= ${param(from)}::date`);
  if (to) where.push(`l.date <= ${param(to)}::date`);
  if (status) where.push(`l.status = ${param(status)}`);
  if (instructorId) where.push(`l.instructor_id = ${param(instructorId)}::uuid`);
  const matching = `WHERE ${where.join(' AND ')}`;

  // Archived students and inactive instructors are kept on purpose.
  const found = `FROM lessons l
       JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
       JOIN students s ON s.id = e.student_id AND s.tenant_id = l.tenant_id
       JOIN instructors i ON i.id = l.instructor_id AND i.tenant_id = l.tenant_id`;

  const [counted, rows] = await Promise.all([
    query(
      `SELECT COUNT(*) FILTER (WHERE l.date >= $2::date)::int AS coming_up,
              COUNT(*) FILTER (WHERE l.date < $2::date)::int AS past
       ${found}
       ${matching}`,
      params
    ),
    query(
      `SELECT l.*, l.date::text AS date, e.student_id AS student_id, s.full_name AS student_name,
              i.full_name AS instructor_name, cu.full_name AS created_by_name, uu.full_name AS updated_by_name
       ${found}
       LEFT JOIN users cu ON cu.id = l.created_by
       LEFT JOIN users uu ON uu.id = l.updated_by
       ${matching}
       ORDER BY (l.date < $2::date),
                CASE WHEN l.date >= $2::date THEN l.date END,
                CASE WHEN l.date >= $2::date THEN l.start_time END,
                l.date DESC, l.start_time DESC, l.id
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, (page - 1) * limit]
    ),
  ]);

  const counts = { comingUp: counted.rows[0].coming_up as number, past: counted.rows[0].past as number };
  const total = counts.comingUp + counts.past;
  return {
    lessons: rows.rows.map((row) => toLesson<Lesson & { instructorName: string }>(row)),
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    counts,
  };
};

export const getLessonById = async (
  id: string,
  tenantId: string
): Promise<Lesson | null> => {
  logger.debug('Fetching lesson by ID', { tenantId, lessonId: id });

  const result = await query(
    `SELECT l.*, e.student_id AS student_id, cu.full_name AS created_by_name, uu.full_name AS updated_by_name
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id
     LEFT JOIN users cu ON cu.id = l.created_by
     LEFT JOIN users uu ON uu.id = l.updated_by
     WHERE l.id = $1 AND l.tenant_id = $2`,
    [id, tenantId]
  );

  if (result.rows.length === 0) {
    logger.debug('Lesson not found', { tenantId, lessonId: id });
    return null;
  }

  return toLesson(result.rows[0]);
};

export const getLessonsByStudent = async (
  tenantId: string,
  studentId: string
): Promise<Lesson[]> => {
  logger.debug('Fetching lessons for student', { tenantId, studentId });

  // A person's lesson history spans every enrollment they've ever had, not
  // just their current active one.
  const result = await query(
    `SELECT l.*, e.student_id AS student_id
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id
     WHERE l.tenant_id = $1 AND e.student_id = $2
     ORDER BY l.date DESC, l.start_time DESC`,
    [tenantId, studentId]
  );

  logger.debug('Successfully fetched student lessons', {
    tenantId,
    studentId,
    count: result.rows.length,
  });

  return result.rows.map((row) => toLesson(row));
};

/**
 * A student's single most recent lesson (by date, then start_time), or
 * null if they have none. getLessonsByStudent above already returns every
 * lesson in this same order - this is purely a LIMIT 1 efficiency variant
 * for "Book again" prefill, which only ever needs the one most recent
 * record, not the student's whole history.
 */
export const getMostRecentLessonForStudent = async (
  tenantId: string,
  studentId: string
): Promise<Lesson | null> => {
  const result = await query(
    `SELECT l.*, e.student_id AS student_id
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id
     WHERE l.tenant_id = $1 AND e.student_id = $2
     ORDER BY l.date DESC, l.start_time DESC
     LIMIT 1`,
    [tenantId, studentId]
  );

  if (result.rows.length === 0) {
    return null;
  }

  return toLesson(result.rows[0]);
};

/** Only lessons `l` of the instructor in $param that have a note; '' without an instructor. */
const ownNoteSql = (ownNotesOf: string | undefined, param: number) =>
  ownNotesOf ? `AND l.instructor_id = $${param} AND l.instructor_note IS NOT NULL` : '';

/** How long after completing a lesson its instructor may write or edit the after-lesson note. */
export const INSTRUCTOR_NOTE_EDIT_DAYS = 7;

/**
 * SQL: is lesson `alias` completed and still inside the after-lesson note
 * window? reviewed_at is UTC wall-clock (timestamp without time zone, §45):
 * make it an instant, step INSTRUCTOR_NOTE_EDIT_DAYS on the school's
 * calendar ($tz), compare with now(). One expression for both the write
 * check and the flag the instructor's lesson list carries, so the Edit
 * button and the server never disagree.
 */
const instructorNoteWindowOpenSql = (alias: string, tzParam: number, daysParam: number) =>
  `(${alias}.status = 'completed' AND ${alias}.reviewed_at IS NOT NULL
    AND now() <= (((${alias}.reviewed_at AT TIME ZONE 'UTC') AT TIME ZONE $${tzParam})
                  + make_interval(days => $${daysParam})) AT TIME ZONE $${tzParam})`;

/**
 * The instructor's after-lesson note (docs/ARCHITECTURE.md §72) - written
 * only by the instructor who taught the lesson, only while the lesson is
 * completed, and only within INSTRUCTOR_NOTE_EDIT_DAYS of its completion
 * (lessons.reviewed_at, counted in the school's time zone; a re-completion
 * re-sets reviewed_at and so restarts the window). lessons.notes (the
 * booking note) is never touched. The change, its version (lessonNoteVersions.ts)
 * and its audit_log line are written in one transaction. null clears the note.
 * The same text again changes nothing.
 */
export const writeInstructorNote = async (
  lessonId: string,
  tenantId: string,
  caller: { userId: string | undefined; instructorId: string | undefined },
  note: string | null
): Promise<{ id: string; instructorNote: string | null; instructorNoteUpdatedAt: Date | null }> => {
  const timezone = await resolveTimezone(tenantId);
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const found = await client.query(
      `SELECT l.instructor_id, l.status, l.instructor_note, l.instructor_note_updated_at,
              ${instructorNoteWindowOpenSql('l', 3, 4)} AS within_window,
              (SELECT e.student_id FROM enrollments e WHERE e.id = l.enrollment_id AND e.tenant_id = l.tenant_id) AS student_id
         FROM lessons l
        WHERE l.id = $1 AND l.tenant_id = $2
        FOR UPDATE OF l`,
      [lessonId, tenantId, timezone, INSTRUCTOR_NOTE_EDIT_DAYS]
    );
    if (found.rows.length === 0) throw new AppError('Lesson not found', 404);
    const lesson = found.rows[0] as {
      instructor_id: string;
      status: string;
      instructor_note: string | null;
      instructor_note_updated_at: Date | null;
      within_window: boolean;
      student_id: string | null;
    };
    if (!caller.instructorId || lesson.instructor_id !== caller.instructorId) {
      throw new AppError('Only the instructor who taught this lesson can write its note', 403);
    }
    if (lesson.status !== 'completed') {
      throw new AppError('A note can only be written for a completed lesson', 403);
    }
    if (!lesson.within_window) {
      throw new AppError(
        `The note can only be written or edited within ${INSTRUCTOR_NOTE_EDIT_DAYS} days of completing the lesson`,
        403
      );
    }

    if ((lesson.instructor_note || null) === note) {
      await client.query('ROLLBACK');
      return { id: lessonId, instructorNote: note, instructorNoteUpdatedAt: lesson.instructor_note_updated_at };
    }

    await saveNoteVersion(client, { tenantId, lessonId, userId: caller.userId, before: lesson.instructor_note, note });
    const updated = await client.query(
      `UPDATE lessons SET instructor_note = $3, instructor_note_updated_at = NOW()
        WHERE id = $1 AND tenant_id = $2
        RETURNING id, instructor_note, instructor_note_updated_at`,
      [lessonId, tenantId, note]
    );
    await client.query('COMMIT');
    logger.info('Instructor note written', { tenantId, lessonId, cleared: note === null });
    // After the commit: the student's next lesson's event shows this note,
    // on whichever instructor's calendar it is (§93).
    triggerStudentCalendarResync(tenantId, lesson.student_id);
    return keysToCamel(updated.rows[0]) as { id: string; instructorNote: string | null; instructorNoteUpdatedAt: Date | null };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
};

// Small, single-purpose lookup for LessonDetailsPanel's "Last lesson" note -
// deliberately a SEPARATE function from getMostRecentLessonForStudent
// above (which powers "Book again" prefill and has no status filter or
// exclusion - reusing it here would have surfaced the lesson currently
// being viewed, or a future scheduled one, instead of a genuinely PAST
// completed lesson's notes). Scoped by studentId, LIMIT 1.
//
// "Last" means the most recent COMPLETED lesson that happened strictly
// BEFORE the lesson being viewed (by date, then start_time) - not merely
// "some other completed lesson," which could be a later one and would
// show a note from the future relative to what the viewer is looking at.
// The viewed lesson's own date/start_time are looked up server-side by
// excludeLessonId (tenant-scoped), rather than trusted from the caller,
// so this can't be fed a mismatched date/time for a different lesson.
// `ownNotesOf` (§28): only that instructor's lessons that have a note.
export const getLastCompletedLessonNoteForStudent = async (
  tenantId: string,
  studentId: string,
  excludeLessonId: string,
  ownNotesOf?: string
): Promise<{ date: string; notes: string | null; instructorNote: string | null } | null> => {
  const viewedLesson = await query(
    `SELECT date, start_time FROM lessons WHERE id = $1 AND tenant_id = $2`,
    [excludeLessonId, tenantId]
  );

  if (viewedLesson.rows.length === 0) {
    return null;
  }

  const { date: viewedDate, start_time: viewedStartTime } = viewedLesson.rows[0];

  // date as the school's own YYYY-MM-DD (a DATE column, never shifted).
  // instructorNote is the instructor's after-lesson note (§72); notes is
  // that lesson's booking note.
  const result = await query(
    `SELECT l.date::text AS date, l.notes, l.instructor_note
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id
     WHERE l.tenant_id = $1 AND e.student_id = $2
       AND l.status = 'completed' AND l.id != $3
       AND (l.date, l.start_time) < ($4, $5)
       ${ownNoteSql(ownNotesOf, 6)}
     ORDER BY l.date DESC, l.start_time DESC
     LIMIT 1`,
    [tenantId, studentId, excludeLessonId, viewedDate, viewedStartTime, ...(ownNotesOf ? [ownNotesOf] : [])]
  );

  if (result.rows.length === 0) {
    return null;
  }

  return keysToCamel(result.rows[0]) as { date: string; notes: string | null; instructorNote: string | null };
};

/**
 * Each student's most recent completed lesson: its date and the
 * instructor's after-lesson note (§72) - one query for a whole list (My
 * Students). A student with no completed lesson has no entry. With
 * `ownNotesOf` (Past students, §28) the most recent one of that instructor
 * that has a note.
 */
export const getLatestCompletedLessonNotes = async (
  tenantId: string,
  studentIds: string[],
  ownNotesOf?: string
): Promise<Map<string, { date: string; instructorNote: string | null }>> => {
  const notes = new Map<string, { date: string; instructorNote: string | null }>();
  if (studentIds.length === 0) return notes;

  const result = await query(
    `SELECT DISTINCT ON (e.student_id) e.student_id, l.date::text AS date, l.instructor_note
       FROM lessons l
       JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
      WHERE l.tenant_id = $1 AND e.student_id = ANY($2::uuid[]) AND l.status = 'completed'
        ${ownNoteSql(ownNotesOf, 3)}
      ORDER BY e.student_id, l.date DESC, l.start_time DESC`,
    [tenantId, studentIds, ...(ownNotesOf ? [ownNotesOf] : [])]
  );
  for (const row of result.rows) {
    notes.set(row.student_id, { date: row.date, instructorNote: row.instructor_note });
  }
  return notes;
};

export const getLessonsByInstructor = async (
  tenantId: string,
  instructorId: string
): Promise<Lesson[]> => {
  logger.debug('Fetching lessons for instructor', { tenantId, instructorId });

  // instructor_note_editable: whether the after-lesson note can still be
  // written (§72) - decided here, in the school's time zone, never in the
  // browser.
  const timezone = await resolveTimezone(tenantId);
  const result = await query(
    `SELECT l.*, e.student_id AS student_id, s.full_name AS student_name,
            ${instructorNoteWindowOpenSql('l', 3, 4)} AS instructor_note_editable
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id
     JOIN students s ON s.id = e.student_id AND s.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 AND l.instructor_id = $2
     ORDER BY l.date DESC, l.start_time DESC`,
    [tenantId, instructorId, timezone, INSTRUCTOR_NOTE_EDIT_DAYS]
  );

  logger.debug('Successfully fetched instructor lessons', {
    tenantId,
    instructorId,
    count: result.rows.length,
  });

  return result.rows.map((row) => toLesson(row));
};

/**
 * Is this lesson one that comes with what was done before (the hours, the last
 * note): scheduled, or completed and its note can still be edited
 * (docs/ARCHITECTURE.md §28)?
 */
const forItsInstructorSql = (alias: string, tzParam: number, daysParam: number) =>
  `(${alias}.status = 'scheduled' OR ${instructorNoteWindowOpenSql(alias, tzParam, daysParam)})`;

/**
 * What this instructor may know of the students of their own lessons
 * (docs/ARCHITECTURE.md §28), by lesson: who to call, and what was done before.
 * A completed lesson with someone who isn't their student now has only their
 * own last note. Never call it for another instructor's lessons, nor put it in an
 * answer to anyone else.
 */
export const getStudentsOfOwnLessons = async (
  tenantId: string,
  instructorId: string
): Promise<Map<string, { contact: InstructorLessonContact | null; training: InstructorLessonTraining | null }>> => {
  const timezone = await resolveTimezone(tenantId);
  const { rows } = await query(
    `SELECT l.id, l.enrollment_id, l.status, s.id AS student_id, s.phone, s.date_of_birth,
            ${forItsInstructorSql('l', 3, 4)} AS with_training
       FROM lessons l
       JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
       JOIN students s ON s.id = e.student_id AND s.tenant_id = l.tenant_id
      WHERE l.tenant_id = $1 AND l.instructor_id = $2 AND l.status IN ('scheduled', 'completed')`,
    [tenantId, instructorId, timezone, INSTRUCTOR_NOTE_EDIT_DAYS]
  );
  const standings = await getStandings(tenantId, instructorId);
  const hasContact = (row: { status: string; student_id: string }) => lessonHasContact(row.status, standings.get(row.student_id));
  const anyNote = (row: { status: string; student_id: string }) => row.status === 'scheduled' || standings.get(row.student_id)?.list === 'now';
  const studentsOf = (which: (row: (typeof rows)[number]) => boolean) => [...new Set<string>(rows.filter(which).map((row) => row.student_id))];
  const [guardians, progress, lastLessons, ownNotes] = [
    await getGuardiansForStudentsBatch(studentsOf((row) => hasContact(row) && needsGuardianContact(row.date_of_birth, timezone)), tenantId),
    await getTrainingProgress(tenantId, studentsOf((row) => row.with_training)),
    await getLatestCompletedLessonNotes(tenantId, studentsOf((row) => row.with_training && anyNote(row))),
    await getLatestCompletedLessonNotes(tenantId, studentsOf((row) => row.with_training && !anyNote(row)), instructorId),
  ];
  return new Map(
    rows.map((row) => [
      row.id,
      {
        contact: hasContact(row) ? lessonContactForInstructor(row.phone, guardians.get(row.student_id)) : null,
        training: row.with_training
          ? lessonTrainingForInstructor(progress.get(row.enrollment_id), (anyNote(row) ? lastLessons : ownNotes).get(row.student_id))
          : null,
      },
    ])
  );
};

/** Does this instructor teach this student in this lesson, within the limits above? Its status if so. */
export const openLessonStatus = async (
  tenantId: string,
  instructorId: string | undefined,
  lessonId: string,
  studentId: string
): Promise<'scheduled' | 'completed' | null> => {
  if (!instructorId) return null;
  const { rows } = await query(
    `SELECT l.status
       FROM lessons l
       JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
      WHERE l.tenant_id = $1 AND l.instructor_id = $2 AND l.id = $5 AND e.student_id = $6
        AND ${forItsInstructorSql('l', 3, 4)}`,
    [tenantId, instructorId, await resolveTimezone(tenantId), INSTRUCTOR_NOTE_EDIT_DAYS, lessonId, studentId]
  );
  return rows[0]?.status ?? null;
};

export const getLessonsByStatus = async (
  tenantId: string,
  status: 'scheduled' | 'completed' | 'cancelled' | 'no_show'
): Promise<Lesson[]> => {
  logger.debug('Fetching lessons by status', { tenantId, status });

  const result = await query(
    `SELECT l.*, e.student_id AS student_id, s.full_name AS student_name
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id
     JOIN students s ON s.id = e.student_id AND s.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 AND l.status = $2
     ORDER BY l.date DESC, l.start_time DESC`,
    [tenantId, status]
  );

  logger.debug('Successfully fetched lessons by status', {
    tenantId,
    status,
    count: result.rows.length,
  });

  return result.rows.map((row) => toLesson(row));
};

/** A calendar day as plain text; a Date is read as the UTC day it was made from. */
const toCalendarDay = (day: string | Date): string =>
  typeof day === 'string' ? day.slice(0, 10) : day.toISOString().slice(0, 10);

/**
 * Both days included. The days go in, and `date` comes out, as plain text: as a
 * JS Date either would move a day in a server zone other than UTC (docs/ARCHITECTURE.md §105).
 */
export const getLessonsByDateRange = async (
  tenantId: string,
  startDate: string | Date,
  endDate: string | Date
): Promise<Lesson[]> => {
  logger.debug('Fetching lessons by date range', { tenantId, startDate, endDate });

  const result = await query(
    `SELECT l.*, l.date::text AS date, e.student_id AS student_id, s.full_name AS student_name
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id
     JOIN students s ON s.id = e.student_id AND s.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1
     AND l.date >= $2::date
     AND l.date <= $3::date
     ORDER BY l.date ASC, l.start_time ASC`,
    [tenantId, toCalendarDay(startDate), toCalendarDay(endDate)]
  );

  logger.debug('Successfully fetched lessons by date range', {
    tenantId,
    startDate,
    endDate,
    count: result.rows.length,
  });

  return result.rows.map((row) => toLesson(row));
};

/** pickCar for these two instants. */
const findCar = async (
  tenantId: string,
  carIds: string[],
  { startDate, endDate, timezone }: { startDate: Date; endDate: Date; timezone: string },
  excludeLessonId: string | undefined,
  db: Queryable
): Promise<string | null | undefined> =>
  pickCar(tenantId, carIds, formatInTenantZone(startDate, timezone, 'yyyy-MM-dd'), bookingWindow(startDate, endDate, 0, timezone), excludeLessonId, db);

const noCarIsFree = (tenantId: string, instructorId: string, startDate: Date): AppError => {
  logger.warn('Every vehicle is busy at the requested time', { tenantId, instructorId, startDate });
  const vehicleConflict: SchedulingConflict[] = [
    { type: 'vehicle_busy', message: 'Vehicle is already assigned to another lesson' },
  ];
  return new AppError('Scheduling conflict: Vehicle is already assigned to another lesson', 409, vehicleConflict);
};

/**
 * Lessons are behind the wheel (docs/ARCHITECTURE.md §119). Some older ones were
 * saved as another kind the database accepts: they stay as they are.
 */
const LESSON_KIND: Lesson['lessonType'] = 'behind_wheel';

/** `kind` as it was sent: absent or null is none. It can only be the one the lesson has. */
const assertKind = (kind: unknown, has: Lesson['lessonType']): void => {
  if (kind === undefined || kind === null || kind === has) return;
  throw new AppError('Lessons are behind the wheel. Drivers ed is booked in Classroom.', 400);
};

/** A new lesson; with a payment (§127), what was saved and what is owed or left after it. */
export type BookedLesson = Lesson & {
  payment?: { id: string; amount: number; paymentMethod: string };
  balance?: { owed: number; credit: number };
};

/** What POST /lessons and each lesson of POST /lessons/several come in as. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the route's body, as createLesson has always taken it
type LessonRequest = any;

/** The student's active program, which a new lesson belongs to. */
const programToBookOn = async (tenantId: string, studentId: string) => {
  // Student, instructor and vehicle must belong to this school
  const studentCheck = await query(
    'SELECT id FROM students WHERE id = $1 AND tenant_id = $2',
    [studentId, tenantId]
  );
  if (studentCheck.rows.length === 0) {
    logger.error('Student not found', undefined, { tenantId, studentId });
    throw new AppError('Student not found or does not belong to this organization', 404);
  }
  logger.debug('Student validated', { tenantId, studentId });

  // Lessons attach to the student's ACTIVE driver_training enrollment
  // (Constraint A/D - at most one exists, enforced by a partial unique
  // index). A student whose enrollment completed and hasn't started a new
  // one has none - creation fails cleanly here instead of an opaque
  // NOT NULL constraint violation on the INSERT below.
  const activeEnrollment = await getActiveDriverTrainingEnrollment(studentId, tenantId);
  if (!activeEnrollment) {
    throw new AppError('Student has no active driver_training enrollment', 400);
  }
  return activeEnrollment;
};

/**
 * Looks at the program once more inside the booking's transaction, and holds it
 * until the commit (docs/ARCHITECTURE.md §106). A drop, a withdrawal or a
 * completion at the same moment either waits for this booking, or this one
 * waits for it and is refused.
 */
const holdProgramToBookOn = async (tenantId: string, enrollmentId: string, db: Queryable) => {
  const program = await db.query('SELECT status FROM enrollments WHERE id = $1 AND tenant_id = $2 FOR SHARE', [enrollmentId, tenantId]);
  if (program.rows[0]?.status !== 'active') {
    throw new AppError('Student has no active driver_training enrollment', 400);
  }
};

/** One new lesson with everything that is known before the locks: when it is, and which cars it may get. */
const prepareLesson = async (tenantId: string, data: LessonRequest) => {
  const instructorCheck = await query(
    'SELECT id FROM instructors WHERE id = $1 AND tenant_id = $2',
    [data.instructorId, tenantId]
  );
  if (instructorCheck.rows.length === 0) {
    logger.error('Instructor not found', undefined, { tenantId, instructorId: data.instructorId });
    throw new AppError('Instructor not found or does not belong to this organization', 404);
  }
  logger.debug('Instructor validated', { tenantId, instructorId: data.instructorId });

  // Extract date and time from scheduledStart/scheduledEnd if provided (ISO format)
  // Otherwise use separate date/startTime/endTime fields
  let lessonDate, lessonStartTime, endTime, duration, startDate, endDate;

  const timezone = await resolveTimezone(tenantId);

  if (data.scheduledStart && data.scheduledEnd) {
    // scheduledStart/scheduledEnd are real UTC instants - both the DATE
    // and the wall-clock TIME stored for this lesson must be read back in
    // the tenant's timezone, not the UTC date (toISOString().split) mixed
    // with the server's local time-of-day (toTimeString) as before. That
    // mismatch was the most severe bug in this feature: for a tenant
    // outside the server's own zone, it could store a lesson on the wrong
    // calendar day AND at the wrong wall-clock hour.
    const rawStartDate = new Date(data.scheduledStart);
    const rawEndDate = new Date(data.scheduledEnd);

    lessonDate = formatInTenantZone(rawStartDate, timezone, 'yyyy-MM-dd');
    lessonStartTime = formatInTenantZone(rawStartDate, timezone, 'HH:mm:ss');
    endTime = formatInTenantZone(rawEndDate, timezone, 'HH:mm:ss');

    // Calculate duration in minutes
    duration = Math.round((rawEndDate.getTime() - rawStartDate.getTime()) / (1000 * 60));

    // startDate/endDate (used below for the scheduling-conflict check)
    // must be the SAME instants the caller sent - re-derive them from the
    // tenant-wall-clock strings just computed so every downstream
    // consumer of startDate/endDate agrees with lessonDate/
    // lessonStartTime/endTime, rather than keeping the raw parse (which
    // is equivalent here, but re-deriving via the helper keeps this
    // block's only source of truth for "what instant is this" in one
    // place instead of two).
    startDate = zonedWallClockToUtc(lessonDate, lessonStartTime, timezone);
    endDate = zonedWallClockToUtc(lessonDate, endTime, timezone);

    logger.debug('Parsed lesson schedule from timestamps', {
      tenantId,
      lessonDate,
      startTime: lessonStartTime,
      endTime,
      duration,
    });
  } else {
    lessonDate = data.date;
    lessonStartTime = data.startTime;
    endTime = data.endTime;
    duration = data.duration;
    // The provided date/startTime/endTime are already tenant wall-clock
    // strings - zonedWallClockToUtc converts them to the correct UTC
    // instant for the scheduling-conflict check below, replacing the old
    // new Date(`${lessonDate}T${lessonStartTime}`) naive parse (which was
    // interpreted in the PROCESS's local timezone, not the tenant's).
    startDate = zonedWallClockToUtc(lessonDate, lessonStartTime, timezone);
    endDate = zonedWallClockToUtc(lessonDate, endTime, timezone);

    logger.debug('Using provided lesson schedule', {
      tenantId,
      lessonDate,
      startTime: lessonStartTime,
      endTime,
      duration,
    });
  }

  // The car: the one that was named, else the server picks one (§118).
  // Which of them is free is only decided under the locks below, so every
  // car it may pick is locked.
  let carsToPickFrom: string[] = [];
  if (data.vehicleId) {
    const vehicleCheck = await query(
      'SELECT id FROM vehicles WHERE id = $1 AND tenant_id = $2',
      [data.vehicleId, tenantId]
    );
    if (vehicleCheck.rows.length === 0) {
      logger.error('Vehicle not found', undefined, { tenantId, vehicleId: data.vehicleId });
      throw new AppError('Vehicle not found or does not belong to this organization', 404);
    }
    logger.debug('Vehicle validated', { tenantId, vehicleId: data.vehicleId });
  } else {
    carsToPickFrom = carsFor(await activeCars(tenantId), data.instructorId);
    if (carsToPickFrom.length === 0) {
      logger.warn('No vehicle available to auto-assign - instructor will assign later', { tenantId });
    }
  }

  return {
    data, timezone, startDate, endDate, lessonDate, lessonStartTime, endTime, duration, carsToPickFrom,
    lockTarget: {
      date: formatInTenantZone(startDate, timezone, 'yyyy-MM-dd'),
      instructorId: data.instructorId,
      studentId: data.studentId,
      vehicleIds: data.vehicleId ? [data.vehicleId] : carsToPickFrom,
    } as BookingLockTarget,
  };
};
type PreparedLesson = Awaited<ReturnType<typeof prepareLesson>>;

/**
 * Checks and saves one lesson. Under the booking locks, and only through `db`:
 * what was saved before it in the same transaction counts like any other lesson.
 * Throws a 409 with `conflicts`, before anything is written, when the time isn't free.
 */
const saveLesson = async (
  tenantId: string,
  { data, timezone, startDate, endDate, lessonDate, lessonStartTime, endTime, duration, carsToPickFrom }: PreparedLesson,
  enrollmentId: string,
  userId: string | undefined,
  db: Queryable
): Promise<Lesson> => {
  if (!data.vehicleId) {
    data.vehicleId = await findCar(tenantId, carsToPickFrom, { startDate, endDate, timezone }, undefined, db);
    if (data.vehicleId === undefined) throw noCarIsFree(tenantId, data.instructorId, startDate);
    logger.debug('Auto-assigned vehicle', { tenantId, instructorId: data.instructorId, vehicleId: data.vehicleId });
  }

  // Check for scheduling conflicts before booking
  const { valid, conflicts } = await validateLessonBooking(
    tenantId,
    data.instructorId,
    data.studentId,
    data.vehicleId || null,
    startDate,
    endDate,
    undefined,
    db
  );
  if (!valid) {
    logger.warn('Scheduling conflict detected', { tenantId, conflicts });
    throw new AppError('Scheduling conflict: ' + conflicts.map((c: any) => c.message).join('; '), 409, conflicts);
  }

  // BTW discount: authoritative, not advisory - the server takes it off
  // whatever price the client sent (lessonPrice.ts, §127). Only here, right
  // before the INSERT: a booking that is refused above never gets to it.
  const { price: finalCost, discount: deDiscountApplied } = await priceOfNewLesson(tenantId, data.studentId, data.cost || 0, db);

  // Booking is never blocked by payment (paymentStatusService.ts).
  logger.debug('Inserting lesson into database', { tenantId, deDiscountApplied });
  const result = await db.query(
    `INSERT INTO lessons (
      tenant_id, enrollment_id, instructor_id, vehicle_id, date, start_time, end_time,
      duration, lesson_number, lesson_type, cost, de_discount_applied, status, pickup_address, notes,
      created_by, updated_by
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'scheduled', $13, $14, $15, $15)
    RETURNING *, ${LESSON_DATE_TEXT_SQL}, $16 AS student_id`,
    [
      tenantId,
      enrollmentId,
      data.instructorId,
      data.vehicleId,
      lessonDate,
      lessonStartTime,
      endTime,
      duration,
      data.lessonNumber || null,
      LESSON_KIND,
      finalCost,
      deDiscountApplied,
      data.pickupAddress || null,
      data.notes || null,
      userId || null,
      data.studentId,
    ]
  );

  const { lesson, saved } = toAudited(result.rows[0]);
  await logLessonBooked(db, tenantId, userId, saved);
  return lesson;
};

/** Paid while booking (§127), in the transaction of the lessons: they are saved together, or neither is. */
const payWhileBooking = async (
  tenantId: string,
  { studentId, payment: asked }: LessonRequest,
  enrollmentId: string,
  userId: string | undefined,
  db: Queryable,
  afterCommit: Array<() => Promise<void>>
): Promise<NonNullable<BookedLesson['payment']>> => {
  const payment = await createPayment(
    tenantId,
    {
      studentId,
      amount: asked.amount,
      paymentMethod: asked.paymentMethod,
      referenceNumber: asked.referenceNumber,
      paymentType: 'lesson_payment',
      status: 'confirmed',
    },
    userId,
    { db, enrollmentId, afterCommit: (work) => afterCommit.push(work) }
  );
  return { id: payment.id, amount: Number(payment.amount), paymentMethod: payment.paymentMethod };
};

/** The ledger's part of a saved lesson. Never fails the booking. */
const recordLessonInLedger = async (tenantId: string, lesson: Lesson, { data }: PreparedLesson): Promise<void> => {
  // BDP Phase 1: Record 1% treasury split on lesson booking (Patent Claim #2)
  // - routed through the ledger seam (recordTreasurySplit), never
  // treasuryService directly, matching this file's own correct
  // ledger.anchorAction call two lines below and LedgerService.ts's
  // header rule ("never import walletService or treasuryService
  // directly outside this folder"). Structural fix only - both ledger
  // implementations delegate straight to treasuryService.createTransaction,
  // which already contains its own BSV_ENABLED branch internally, so this
  // produces byte-for-byte the same behavior as the direct call it replaces.
  if (lesson.cost && lesson.cost > 0) {
    try {
      logger.debug('Recording treasury split for lesson booking', {
        tenantId,
        lessonId: lesson.id,
        cost: lesson.cost,
      });

      await ledger.recordTreasurySplit({
        tenantId,
        sourceType: 'lesson_booking',
        sourceId: lesson.id,
        grossAmount: lesson.cost,
        description: `Treasury split from lesson booking (${LESSON_KIND})`,
        metadata: {
          student_id: data.studentId,
          instructor_id: data.instructorId,
          vehicle_id: data.vehicleId,
          lesson_date: data.date,
          lesson_type: LESSON_KIND,
        },
      });

      // Anchor BDP_BOOK action through the ledger seam (noop unless BSV_ENABLED)
      await ledger.anchorAction({
        tenantId,
        action: 'BDP_BOOK',
        payload: {
          lessonId: lesson.id,
          instructorId: data.instructorId,
          date: data.date,
          startTime: data.startTime,
          cost: lesson.cost,
        },
      });

      logger.info('Treasury split recorded successfully', {
        tenantId,
        lessonId: lesson.id,
      });
    } catch (error) {
      logger.warn('Treasury split recording failed (non-blocking)', {
        tenantId,
        lessonId: lesson.id,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      // Don't fail the lesson creation if treasury split fails
    }
  }
};

/** The mail about a saved lesson. Never fails the booking. */
const sendLessonMail = async (tenantId: string, lesson: Lesson, { data, lessonDate, lessonStartTime, timezone }: PreparedLesson): Promise<void> => {
  // BDP Phase 2A: Queue email notifications (1 sat per notification)
  try {
    logger.debug('Queueing email notifications for lesson', {
      tenantId,
      lessonId: lesson.id,
    });

    // Get student and instructor emails
    const studentResult = await query(
      'SELECT email, full_name FROM students WHERE id = $1 AND tenant_id = $2',
      [data.studentId, tenantId]
    );
    const instructorResult = await query(
      'SELECT email FROM instructors WHERE id = $1 AND tenant_id = $2',
      [data.instructorId, tenantId]
    );

    const studentEmail = studentResult.rows[0]?.email;
    const instructorEmail = instructorResult.rows[0]?.email;

    // Calculate notification times - lessonDate/lessonStartTime are
    // tenant wall-clock strings, so the actual instant the lesson starts
    // (what reminder offsets are computed against) must go through the
    // tenant timezone, not a naive process-local parse. scheduled_send_time
    // is a UTC wall-clock `timestamp without time zone`, so each instant is
    // bound as an ISO string through utcTimestampParamSql (never as a Date,
    // which pg would serialize in the process's own zone).
    const twentyFourHoursBefore = instantBeforeTenantWallClock(lessonDate, lessonStartTime, timezone, 24);
    const oneHourBefore = instantBeforeTenantWallClock(lessonDate, lessonStartTime, timezone, 1);

  // Queue booking confirmation (send immediately) for student
  if (studentEmail) {
    await query(
      `INSERT INTO notification_queue (
        tenant_id, lesson_id, notification_type, recipient_email, recipient_type,
        scheduled_send_time, status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, NOW(), 'pending', NOW(), NOW())`,
      [tenantId, lesson.id, 'booking_confirmation', studentEmail, 'student']
    );
  }

  // Queue 24-hour reminder for student
  if (studentEmail && twentyFourHoursBefore > new Date()) {
    await query(
      `INSERT INTO notification_queue (
        tenant_id, lesson_id, notification_type, recipient_email, recipient_type,
        scheduled_send_time, status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, ${utcTimestampParamSql(6)}, 'pending', NOW(), NOW())`,
      [tenantId, lesson.id, 'reminder_24h', studentEmail, 'student', twentyFourHoursBefore.toISOString()]
    );
  }

  // Queue 1-hour reminder for student
  if (studentEmail && oneHourBefore > new Date()) {
    await query(
      `INSERT INTO notification_queue (
        tenant_id, lesson_id, notification_type, recipient_email, recipient_type,
        scheduled_send_time, status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, ${utcTimestampParamSql(6)}, 'pending', NOW(), NOW())`,
      [tenantId, lesson.id, 'reminder_1h', studentEmail, 'student', oneHourBefore.toISOString()]
    );
  }

  // Queue instructor booking confirmation
  if (instructorEmail) {
    await query(
      `INSERT INTO notification_queue (
        tenant_id, lesson_id, notification_type, recipient_email, recipient_type,
        scheduled_send_time, status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, NOW(), 'pending', NOW(), NOW())`,
      [tenantId, lesson.id, 'booking_confirmation', instructorEmail, 'instructor']
    );

    // Queue 24-hour reminder for instructor
    if (twentyFourHoursBefore > new Date()) {
      await query(
        `INSERT INTO notification_queue (
          tenant_id, lesson_id, notification_type, recipient_email, recipient_type,
          scheduled_send_time, status, created_at, updated_at
        ) VALUES ($1, $2, $3, $4, $5, ${utcTimestampParamSql(6)}, 'pending', NOW(), NOW())`,
        [tenantId, lesson.id, 'reminder_24h', instructorEmail, 'instructor', twentyFourHoursBefore.toISOString()]
      );
    }
  }

    logger.info('Notifications queued successfully', {
      tenantId,
      lessonId: lesson.id,
      studentEmail,
      instructorEmail,
    });
  } catch (error) {
    logger.warn('Notification queueing failed (non-blocking)', {
      tenantId,
      lessonId: lesson.id,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    // Don't fail the lesson creation if notification queueing fails
  }

  // Send calendar invite email to instructor
  try {
    logger.debug('Sending calendar invite email to instructor', {
      tenantId,
      lessonId: lesson.id,
      instructorId: data.instructorId,
    });

    const emailSent = await lessonInviteService.sendLessonInviteForLesson(lesson.id, tenantId);
    
    if (emailSent) {
      logger.info('Calendar invite email sent to instructor', {
        tenantId,
        lessonId: lesson.id,
      });
    } else {
      logger.debug('Calendar invite email not sent (email not configured)', {
        tenantId,
        lessonId: lesson.id,
      });
    }
  } catch (error) {
    logger.warn('Calendar invite email failed (non-blocking)', {
      tenantId,
      lessonId: lesson.id,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    // Don't fail the lesson creation if email fails
  }
};

/**
 * Everything that waits for the commit, for each saved lesson. The mails go out
 * together: ten lessons should not take ten times as long to answer (§128).
 */
const afterBooking = async (tenantId: string, studentId: string, saved: { lesson: Lesson; from: PreparedLesson }[]): Promise<void> => {
  for (const { lesson, from } of saved) await recordLessonInLedger(tenantId, lesson, from);
  await Promise.all(saved.map(({ lesson, from }) => sendLessonMail(tenantId, lesson, from)));
  // Clear any active no-show follow-up notification for this student -
  // a new booking is the alert's clearing signal (non-blocking).
  try {
    await notificationService.dismissNoShowNotificationsForStudent(tenantId, studentId);
  } catch (notifError) {
    logger.warn('No-show notification dismissal failed (non-blocking)', {
      tenantId,
      studentId,
      error: notifError instanceof Error ? notifError.message : 'Unknown error',
    });
  }
  for (const { lesson } of saved) triggerGoogleCalendarSync(lesson.id, lesson.instructorId, tenantId);
};

/** What a failed booking is answered with. */
const bookingError = (error: unknown): unknown => {
  // Every other error means that nothing was saved; this one doesn't, and the
  // form must look before it lets anybody book or pay again (§127).
  if ((error as { [COMMIT_UNKNOWN]?: boolean })[COMMIT_UNKNOWN]) {
    return new AppError('It may have been booked. Look at the lessons first.', 503);
  }
  return error;
};

/** `data.payment` is checked by validateLessonPayment at the route. */
export const createLesson = async (
  tenantId: string,
  data: LessonRequest,
  userId?: string
): Promise<BookedLesson> => {
  const startTime = Date.now();
  logger.info('Creating new lesson', {
    tenantId,
    studentId: data.studentId,
    instructorId: data.instructorId,
    vehicleId: data.vehicleId,
    scheduledStart: data.scheduledStart,
    scheduledEnd: data.scheduledEnd,
    lessonType: data.lessonType,
    cost: data.cost,
    pickupAddress: data.pickupAddress,
  });

  try {
    assertKind(data.lessonType, LESSON_KIND);
    const { id: enrollmentId } = await programToBookOn(tenantId, data.studentId);
    const prepared = await prepareLesson(tenantId, data);

    // From here to the commit nobody else can book this instructor, this
    // student or these cars on this day (docs/ARCHITECTURE.md §106). Only
    // `db` inside; email and calendar wait until after the commit.
    const afterCommit: Array<() => Promise<void>> = [];
    const lesson = await withBookingLocks(tenantId, prepared.lockTarget, async (db): Promise<BookedLesson> => {
      await holdProgramToBookOn(tenantId, enrollmentId, db);
      const booked = await saveLesson(tenantId, prepared, enrollmentId, userId, db);
      if (!data.payment) return booked;
      const payment = await payWhileBooking(tenantId, data, enrollmentId, userId, db, afterCommit);
      const { summary } = (await loadEnrollmentBalances(tenantId, { enrollmentIds: [enrollmentId] }, db)).get(enrollmentId)!;
      return { ...booked, payment, balance: { owed: summary.outstandingBalance ?? 0, credit: summary.creditBalance ?? 0 } };
    });
    for (const work of afterCommit) await work();
    await afterBooking(tenantId, data.studentId, [{ lesson, from: prepared }]);

    logger.info('Lesson created', {
      tenantId,
      lessonId: lesson.id,
      date: lesson.date,
      status: lesson.status,
      pickupAddress: lesson.pickupAddress,
      duration: `${Date.now() - startTime}ms`,
    });
    return lesson;
  } catch (error) {
    logger.error('Failed to create lesson', error as Error, {
      tenantId,
      studentId: data.studentId,
      instructorId: data.instructorId,
    });
    throw bookingError(error);
  }
};

/** One of several lessons, as validateSeveralLessons lets it through. */
export interface LessonTimeRequest {
  /** The school's calendar day, YYYY-MM-DD, and its wall-clock times. */
  date: string;
  startTime: string;
  endTime: string;
  instructorId: string;
  pickupAddress: string | null;
}
export interface SeveralLessonsRequest {
  studentId: string;
  /** Minutes, and the price before any discount, of each lesson. */
  duration: number;
  cost: number;
  /** For every one of them. */
  notes?: string | null;
  lessons: LessonTimeRequest[];
  payment?: { amount: number; paymentMethod: string; referenceNumber: string | null };
}
/** A lesson that was not booked because its time isn't free any more. */
export interface LeftOutLesson {
  date: string;
  startTime: string;
  instructorId: string;
  conflictType: SchedulingConflict['type'];
  conflicts: SchedulingConflict[];
}
export interface SeveralLessonsBooked {
  lessons: Lesson[];
  leftOut: LeftOutLesson[];
  payment: BookedLesson['payment'] | null;
  /** On the program, after all of it. */
  balance: { owed: number; credit: number };
  /** How much of the credit is there only because of the lessons that were left out. */
  keptAsCredit: number;
}

/** The next planned lesson: only drives are counted, done or booked (§121). */
const nextLessonNumber = async (tenantId: string, studentId: string, db: Queryable): Promise<number> => {
  const { rows } = await db.query(
    `SELECT COUNT(*) AS counted FROM lessons l JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 AND e.student_id = $2 AND l.status IN ('completed', 'scheduled') AND ${countsAsDrivingSql('l')}`,
    [tenantId, studentId]
  );
  return Number(rows[0].counted) + 1;
};

/** The student has exactly this lesson already: it was sent before. */
const isBookedAlready = async (tenantId: string, studentId: string, lesson: LessonTimeRequest, db: Queryable): Promise<boolean> =>
  (await db.query(
    `SELECT 1 FROM lessons l JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 AND e.student_id = $2 AND l.instructor_id = $3 AND l.date = $4 AND l.start_time = $5 AND l.${HOLDS_ITS_TIME_SQL} LIMIT 1`,
    [tenantId, studentId, lesson.instructorId, lesson.date, lesson.startTime]
  )).rows.length > 0;

/**
 * Several lessons of one student with one payment (docs/ARCHITECTURE.md §128).
 * A time that isn't free any more is left out; when none is free, or anything
 * else goes wrong with any of it, nothing is saved. The request is checked by
 * validateSeveralLessons and validateLessonPayment at the route.
 */
export const createSeveralLessons = async (
  tenantId: string,
  { studentId, duration, cost, notes, lessons: asked, payment: toPay }: SeveralLessonsRequest,
  userId?: string
): Promise<SeveralLessonsBooked> => {
  logger.info('Creating several lessons', { tenantId, studentId, lessons: asked.length, cost });
  try {
    const enrollment = await programToBookOn(tenantId, studentId);
    // By date: that is how they are numbered, and which ones count for the next.
    const inOrder = [...asked].sort((a, b) => `${a.date} ${a.startTime}`.localeCompare(`${b.date} ${b.startTime}`));
    const prepared: PreparedLesson[] = [];
    for (const lesson of inOrder) prepared.push(await prepareLesson(tenantId, { ...lesson, studentId, duration, cost, notes }));

    const afterCommit: Array<() => Promise<void>> = [];
    const saved: { lesson: Lesson; from: PreparedLesson }[] = [];
    const leftOut: LeftOutLesson[] = [];
    // Every lock of every lesson is held before the first one is looked at (§106).
    const money = await withBookingLocks(tenantId, prepared.map((p) => p.lockTarget), async (db) => {
      await holdProgramToBookOn(tenantId, enrollment.id, db);
      const firstNumber = await nextLessonNumber(tenantId, studentId, db);
      for (const [i, from] of prepared.entries()) {
        from.data.lessonNumber = firstNumber + saved.length;
        try {
          saved.push({ lesson: await saveLesson(tenantId, from, enrollment.id, userId, db), from });
        } catch (error) {
          // Only "not free", which comes before anything is written. The rest undoes everything.
          if (!(error instanceof AppError && error.statusCode === 409 && error.conflicts?.length)) throw error;
          const { date, startTime, instructorId } = inOrder[i];
          leftOut.push({ date, startTime, instructorId, conflictType: error.conflicts[0].type, conflicts: error.conflicts });
          if (await isBookedAlready(tenantId, studentId, inOrder[i], db)) {
            // The same booking again, whole or in part: its payment is recorded already (§128).
            throw new AppError('Some of these lessons are booked already. Look at the lessons first.', 409, error.conflicts, 'ALREADY_BOOKED', { leftOut });
          }
        }
      }
      if (saved.length === 0) {
        const conflicts = leftOut.flatMap((l) => l.conflicts);
        throw new AppError('Scheduling conflict: ' + conflicts.map((c) => c.message).join('; '), 409, conflicts, undefined, { leftOut });
      }

      const payment = toPay ? await payWhileBooking(tenantId, { studentId, payment: toPay }, enrollment.id, userId, db, afterCommit) : null;
      const { totalCost, summary } = (await loadEnrollmentBalances(tenantId, { enrollmentIds: [enrollment.id] }, db)).get(enrollment.id)!;
      const credit = summary.creditBalance ?? 0;
      // The same formula, had the others been booked too. A program with its own total price costs the same either way.
      const { price } = await priceOfNewLesson(tenantId, studentId, cost, db);
      const costOfAll = (totalCost ?? 0) + (enrollment.totalCost === null ? price * leftOut.length : 0);
      const creditWithAll = computeBalance({ totalCost: costOfAll, totalPaid: summary.totalPaid, writtenOff: summary.writtenOff }).creditBalance ?? 0;
      return { payment, balance: { owed: summary.outstandingBalance ?? 0, credit }, keptAsCredit: round2(credit - creditWithAll) };
    });
    for (const work of afterCommit) await work();
    await afterBooking(tenantId, studentId, saved);

    logger.info('Several lessons created', { tenantId, studentId, lessonIds: saved.map((s) => s.lesson.id), leftOut: leftOut.length });
    return { lessons: saved.map((s) => s.lesson), leftOut, ...money };
  } catch (error) {
    logger.error('Failed to create several lessons', error as Error, { tenantId, studentId });
    throw bookingError(error);
  }
};

/** Someone else changed the lesson between reading it and locking its times. */
class LessonChangedSinceRead extends Error {}

type StoredLesson = Lesson & { existingDateText: string };

/** One lesson as stored; with `lock`, nobody else can change it until the transaction ends. */
const readStoredLesson = async (id: string, tenantId: string, db: Queryable, lock = false): Promise<StoredLesson | null> => {
  const { rows } = await db.query(
    // l.date::text (timezone-audit): a JS Date from pg is unsafe under a
    // hostile process TZ, so the date-merge in updateLesson uses the text.
    `SELECT l.*, l.date::text AS existing_date_text, e.student_id AS student_id
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id
     WHERE l.id = $1 AND l.tenant_id = $2${lock ? ' FOR UPDATE OF l' : ''}`,
    [id, tenantId]
  );
  return rows.length > 0 ? (keysToCamel(rows[0]) as StoredLesson) : null;
};

const sameBooking = (a: StoredLesson, b: StoredLesson): boolean =>
  a.existingDateText === b.existingDateText &&
  a.startTime === b.startTime &&
  a.endTime === b.endTime &&
  a.instructorId === b.instructorId &&
  a.vehicleId === b.vehicleId &&
  a.enrollmentId === b.enrollmentId;

const lessonTime = (l: StoredLesson) => ({
  id: l.id,
  instructorId: l.instructorId,
  studentId: l.studentId,
  vehicleId: l.vehicleId ?? null,
  date: l.existingDateText,
  startTime: l.startTime,
  endTime: l.endTime,
});

const assertNoOverlap = (overlaps: SchedulingConflict[], tenantId: string, lessonId: string): void => {
  if (overlaps.length === 0) return;
  logger.warn('The time of a corrected lesson is taken', { tenantId, lessonId, conflicts: overlaps.map((c) => c.conflictingLessonId) });
  throw new AppError(overlaps.map((c) => c.message).join(' '), 409, overlaps);
};

const FINISHED_WORDS: Record<string, string> = { completed: 'completed', no_show: 'marked as a no-show', cancelled: 'cancelled' };

/**
 * What an edit may change (§107). A finished lesson is closed: only the
 * office's notes. And what happened with a lesson is never set by an edit, only
 * by completeLesson, noShowLesson and cancelLesson, with their own checks.
 */
const assertEditable = (lesson: Pick<Lesson, 'status' | 'lessonType'>, data: Partial<Lesson>): void => {
  if (TERMINAL_LESSON_STATUSES.has(lesson.status)) {
    const sent = Object.entries(data).filter(([field, value]) => field !== 'notes' && value !== undefined);
    if (sent.length > 0) {
      throw new AppError(
        `This lesson is ${FINISHED_WORDS[lesson.status]}, so only its note can be changed here. To change what happened, use Correct.`,
        409
      );
    }
  }
  if (data.status !== undefined && data.status !== null) {
    throw new AppError('An edit can\'t change what happened with a lesson. Mark it completed, no-show or cancelled instead.', 400);
  }
  assertKind(data.lessonType, lesson.lessonType);
};

export const updateLesson = async (
  id: string,
  tenantId: string,
  data: Partial<Lesson>,
  userId?: string
): Promise<Lesson> => {
  logger.info('Updating lesson', {
    tenantId,
    lessonId: id,
    updateFields: Object.keys(data),
  });

  try {
    const existing = await readStoredLesson(id, tenantId, poolQueryable);
    if (!existing) {
      logger.warn('Lesson not found for update', { tenantId, lessonId: id });
      throw new AppError('Lesson not found', 404);
    }
    // Nothing makes a finished lesson unfinished, so a refusal here is final.
    // Whether it may be saved is decided again below, with the row locked.
    assertEditable(existing, data);

    const fields: string[] = [];
    const values: any[] = [];
    let paramCount = 1;

    if (data.instructorId !== undefined) {
      const instructorCheck = await query(
        'SELECT id FROM instructors WHERE id = $1 AND tenant_id = $2',
        [data.instructorId, tenantId]
      );
      if (instructorCheck.rows.length === 0) {
        logger.error('Instructor not found for lesson update', undefined, {
          tenantId,
          lessonId: id,
          instructorId: data.instructorId,
        });
        throw new AppError('Instructor not found or does not belong to this organization', 404);
      }
      fields.push(`instructor_id = $${paramCount++}`);
      values.push(data.instructorId);
    }

    // The edit names a car that somebody owns (see the check below).
    let namedOwnCar = false;
    if (data.vehicleId !== undefined) {
      // A null vehicleId explicitly clears the assignment (or leaves a
      // vehicle-less lesson vehicle-less) - only a real id needs the
      // existence/tenant check, matching createLesson's own `if
      // (data.vehicleId)` guard above.
      if (data.vehicleId) {
        const vehicleCheck = await query(
          'SELECT id, ownership_type, owner_instructor_id FROM vehicles WHERE id = $1 AND tenant_id = $2',
          [data.vehicleId, tenantId]
        );
        if (vehicleCheck.rows.length === 0) {
          logger.error('Vehicle not found for lesson update', undefined, {
            tenantId,
            lessonId: id,
            vehicleId: data.vehicleId,
          });
          throw new AppError('Vehicle not found or does not belong to this organization', 404);
        }
        const [named] = vehicleCheck.rows;
        namedOwnCar = named.ownership_type !== 'school_owned' && Boolean(named.owner_instructor_id);
      }
      fields.push(`vehicle_id = $${paramCount++}`);
      values.push(data.vehicleId);
    }

    // lessons has NO student_id column (001_baseline.sql) - a lesson's
    // student resolves only through enrollment_id -> enrollments.student_id.
    // This block used to unconditionally push `student_id = $n` onto the
    // UPDATE regardless of whether the student actually changed, which
    // failed every single edit through LessonModal.tsx (it always sends
    // studentId) with "column student_id of relation lessons does not
    // exist" - reproduced live in production. Only touch enrollment_id,
    // and only when the student is genuinely being reassigned.
    if (data.studentId !== undefined && data.studentId !== existing.studentId) {
      const studentCheck = await query(
        'SELECT id FROM students WHERE id = $1 AND tenant_id = $2',
        [data.studentId, tenantId]
      );
      if (studentCheck.rows.length === 0) {
        logger.error('Student not found for lesson update', undefined, {
          tenantId,
          lessonId: id,
          studentId: data.studentId,
        });
        throw new AppError('Student not found or does not belong to this organization', 404);
      }

      // Reassigning a lesson's student must also repoint enrollment_id to
      // the NEW student's active driver_training enrollment - leaving it
      // pointing at the old student's enrollment would silently misattribute
      // this lesson (fee flags, progress, payments all resolve through
      // enrollment_id). Same guard createLesson already applies: no active
      // enrollment means no valid target for this lesson.
      const activeEnrollment = await getActiveDriverTrainingEnrollment(data.studentId, tenantId);
      if (!activeEnrollment) {
        throw new AppError('Student has no active driver_training enrollment', 400);
      }

      fields.push(`enrollment_id = $${paramCount++}`);
      values.push(activeEnrollment.id);
    }

  if (data.date !== undefined) {
    fields.push(`date = $${paramCount++}`);
    values.push(data.date);
  }
  if (data.startTime !== undefined) {
    fields.push(`start_time = $${paramCount++}`);
    values.push(data.startTime);
  }
  if (data.endTime !== undefined) {
    fields.push(`end_time = $${paramCount++}`);
    values.push(data.endTime);
  }
  if (data.duration !== undefined) {
    fields.push(`duration = $${paramCount++}`);
    values.push(data.duration);
  }
  if (data.lessonNumber !== undefined) {
    fields.push(`lesson_number = $${paramCount++}`);
    values.push(data.lessonNumber);
  }
  if (data.cost !== undefined) {
    fields.push(`cost = $${paramCount++}`);
    values.push(data.cost);
  }
  if (data.studentPerformance !== undefined) {
    fields.push(`student_performance = $${paramCount++}`);
    values.push(data.studentPerformance);
  }
  if (data.instructorRating !== undefined) {
    fields.push(`instructor_rating = $${paramCount++}`);
    values.push(data.instructorRating);
  }
  if (data.pickupAddress !== undefined) {
    fields.push(`pickup_address = $${paramCount++}`);
    values.push(data.pickupAddress);
  }
  if (data.notes !== undefined) {
    fields.push(`notes = $${paramCount++}`);
    values.push(data.notes);
  }
  if (data.completionVerified !== undefined) {
    fields.push(`completion_verified = $${paramCount++}`);
    values.push(data.completionVerified);
  }
  if (userId) {
    fields.push(`updated_by = $${paramCount++}`);
    values.push(userId);
  }

  if (fields.length === 0) {
      logger.warn('No fields to update in lesson', { tenantId, lessonId: id });
      throw new AppError('No fields to update', 400);
    }

    // Only re-run the 6D scheduling check when this edit actually touches a
    // schedule-relevant field. Edits to notes/status/cost/etc. never conflict
    // with anything and shouldn't pay the cost of (or be blocked by) it.
    // studentId only counts as "touching" the schedule when it's actually
    // changing - LessonModal.tsx always sends studentId on every edit
    // (even a notes-only change), so comparing against the unchanged value
    // (same fix as the student_id write above) keeps a pure notes/status/
    // cost edit from paying for a conflict re-check it can never affect.
    const touchesSchedule =
      data.date !== undefined ||
      data.startTime !== undefined ||
      data.endTime !== undefined ||
      data.instructorId !== undefined ||
      data.vehicleId !== undefined ||
      (data.studentId !== undefined && data.studentId !== existing.studentId);

    const moves =
      lessonWasMoved(existing, data) ||
      (data.vehicleId !== undefined && (data.vehicleId || null) !== (existing.vehicleId || null)) ||
      (data.studentId !== undefined && data.studentId !== existing.studentId);

    /** The lesson, locked until the transaction ends, if this edit may change it. */
    const lockToEdit = async (db: Queryable): Promise<StoredLesson> => {
      const current = await readStoredLesson(id, tenantId, db, true);
      if (!current) throw new AppError('Lesson not found', 404);
      assertEditable(current, data);
      return current;
    };
    /** The edit and its line in the logbook. */
    const save = async (db: Queryable, before: StoredLesson): Promise<Lesson> => {
      const result = await db.query(
        `UPDATE lessons SET ${fields.join(', ')}
         WHERE id = $${paramCount} AND tenant_id = $${paramCount + 1}
         ${RETURNING_LESSON}`,
        [...values, id, tenantId]
      );
      if (result.rows.length === 0) throw new AppError('Lesson not found', 404);
      const { lesson, saved } = toAudited(result.rows[0]);
      await logLessonEdited(db, tenantId, userId, before, saved);
      return lesson;
    };

    let updatedLesson: Lesson;
    if (touchesSchedule) {
      const mergedInstructorId = data.instructorId ?? existing.instructorId;
      const mergedStudentId = data.studentId ?? existing.studentId;
      // A move that names no car: the server decides, under the locks (§118).
      const picksCar =
        data.vehicleId === undefined &&
        (data.date !== undefined || data.startTime !== undefined || data.endTime !== undefined || data.instructorId !== undefined) &&
        // Its own time again: a car it has is left alone.
        (moves || !existing.vehicleId);
      const carsToPickFrom = picksCar
        ? carsFor(await activeCars(tenantId), mergedInstructorId, mergedInstructorId === existing.instructorId ? existing.vehicleId : null)
        : [];
      let mergedVehicleId = data.vehicleId !== undefined ? data.vehicleId : existing.vehicleId;
      // existing.existingDateText is read directly as ::text in the SELECT
      // above (timezone-audit) - never derived by parsing existing.date
      // (a JS Date pg would otherwise produce) back into a string, which
      // is unsafe under a hostile process TZ (confirmed by direct probe,
      // payments-dates-and-cards). data.date, if provided, is a plain
      // YYYY-MM-DD string from the request body already.
      const rawMergedDate = data.date ?? existing.existingDateText;
      // data.date is typed as Date (matching Lesson's own field type) but a
      // caller updating just the date sends a plain YYYY-MM-DD string in
      // practice - only normalize if a Date object genuinely arrives.
      const mergedDate = rawMergedDate instanceof Date
        ? rawMergedDate.toISOString().split('T')[0]
        : rawMergedDate;
      const mergedStartTime = data.startTime ?? existing.startTime;
      const mergedEndTime = data.endTime ?? existing.endTime;

      // mergedDate/mergedStartTime/mergedEndTime are tenant wall-clock
      // values - the scheduling-conflict check needs the real UTC instant,
      // via the tenant's timezone, not a naive process-local parse.
      const timezone = await resolveTimezone(tenantId);
      const startDate = zonedWallClockToUtc(mergedDate, mergedStartTime, timezone);
      const endDate = zonedWallClockToUtc(mergedDate, mergedEndTime, timezone);

      const lockTarget = {
        date: formatInTenantZone(startDate, timezone, 'yyyy-MM-dd'),
        instructorId: mergedInstructorId,
        studentId: mergedStudentId,
        vehicleIds: [...new Set([...carsToPickFrom, ...(mergedVehicleId ? [mergedVehicleId] : [])])],
      };
      // Same locks as createLesson, around the same check and the save.
      updatedLesson = await withBookingLocks(tenantId, lockTarget, async (db) => {
        // Everything above was worked out from `existing`. If another edit
        // got in first, start again from what is stored now.
        const current = await lockToEdit(db);
        if (!sameBooking(existing, current)) throw new LessonChangedSinceRead();

        if (picksCar) {
          const car = await findCar(tenantId, carsToPickFrom, { startDate, endDate, timezone }, id, db);
          // Its own time again takes nothing new: without a free car it stays without.
          if (car === undefined && moves) throw noCarIsFree(tenantId, mergedInstructorId, startDate);
          if (car !== undefined && car !== existing.vehicleId) {
            mergedVehicleId = car;
            fields.push(`vehicle_id = $${paramCount++}`);
            values.push(car);
          }
        }

        const { valid, conflicts } = await validateLessonBooking(
          tenantId,
          mergedInstructorId,
          mergedStudentId,
          // An own car was not looked at before §118. One that is in two lessons
          // already must not stop a note on either of them from being saved.
          namedOwnCar && !moves ? null : mergedVehicleId || null,
          startDate,
          endDate,
          id,
          db
        );
        if (!valid) {
          logger.warn('Scheduling conflict detected on lesson update', { tenantId, lessonId: id, conflicts });
          throw new AppError('Scheduling conflict: ' + conflicts.map((c) => c.message).join('; '), 409, conflicts);
        }
        return save(db, current);
      });
    } else {
      updatedLesson = await withTransaction(async (db) => save(db, await lockToEdit(db)));
    }

    logger.info('Lesson updated successfully', {
      tenantId,
      lessonId: id,
      updatedFields: Object.keys(data),
    });

    // A reassignment (instructorId changed) must also remove the lesson
    // from the PREVIOUS instructor's Google Calendar - otherwise they'd
    // keep seeing a lesson they no longer teach. The new instructor picks
    // it up via the normal sync below.
    if (data.instructorId !== undefined && existing.instructorId !== updatedLesson.instructorId) {
      removeLessonEventFromInstructorCalendar(id, existing.instructorId, tenantId).catch((error) => {
        logger.warn('Unexpected error removing lesson from previous instructor\'s Google Calendar (non-blocking)', {
          tenantId,
          lessonId: id,
          previousInstructorId: existing.instructorId,
          error: error instanceof Error ? error.message : 'Unknown error',
        });
      });
    }

    triggerGoogleCalendarSync(id, updatedLesson.instructorId, tenantId);

    // Moved to another day, time or instructor: the order of the student's
    // lessons may have changed, so their other upcoming events ("Lesson N",
    // progress, "Last lesson") are re-synced too (§95). Compared with what
    // was stored, because SmartBookingForm sends every schedule field on a
    // reschedule, changed or not.
    if (lessonWasMoved(existing, data)) {
      triggerStudentCalendarResync(tenantId, updatedLesson.studentId ?? existing.studentId);
    }

    return updatedLesson;
  } catch (error) {
    // Ends: every new start means another edit of this lesson was saved.
    if (error instanceof LessonChangedSinceRead) return updateLesson(id, tenantId, data, userId);
    logger.error('Failed to update lesson', error as Error, {
      tenantId,
      lessonId: id,
    });
    throw error;
  }
};

// Statuses a lesson can never transition OUT of via the three review
// actions below (complete/no-show/cancel) - once a lesson has a terminal
// status, correcting it means an explicit new action (allowCorrection),
// not an accidental re-click of the same action silently overwriting a
// previous reviewer's call. For an edit (updateLesson) such a lesson is
// closed too, except for its notes: see assertEditable.
const TERMINAL_LESSON_STATUSES = new Set(['completed', 'cancelled', 'no_show']);

// `allowCorrection` deliberately bypasses the terminal-status guard - it's
// the one, explicit "I know this lesson already has a status and I'm
// choosing a different one" path (the "Correct" action), as opposed to the
// normal Complete/No-show/Cancel buttons, which must still 409 on a
// double-click or a stale UI.
interface MarkOptions {
  allowCorrection: boolean;
  /** Also waive the no-show's unpaid fees, as this person (§107). */
  waiveFeeAs?: Actor;
}

/**
 * The one way a lesson is marked completed, no-show or cancelled (§107):
 * status check, status change, fee and waiver in one transaction that holds
 * the lesson row, so two requests are always decided one after the other.
 * `change` writes the new status and decides the fee; `from` is the lesson as
 * locked, and its line in the logbook is part of it (lessonAudit.ts).
 * `changed: false` means it already had this status: nothing was written, and
 * the caller must send nothing.
 *
 * Locks, always in this order: booking locks, student, enrollment, lesson,
 * fees. A fee's foreign keys lock the student and the enrollment; Drop student
 * locks those before the lesson, so they must come first here too.
 */
async function markLesson(
  id: string,
  tenantId: string,
  target: 'completed' | 'no_show' | 'cancelled',
  { allowCorrection, waiveFeeAs }: MarkOptions,
  change: (db: Queryable, from: StoredLesson) => Promise<Lesson | undefined>
): Promise<{ lesson: Lesson; changed: boolean }> {
  const existing = await readStoredLesson(id, tenantId, poolQueryable);
  if (!existing) throw new AppError('Lesson not found', 404);

  const work = async (db: Queryable) => {
    await db.query('SELECT id FROM students WHERE id = $1 AND tenant_id = $2 FOR KEY SHARE', [existing.studentId, tenantId]);
    await db.query('SELECT id FROM enrollments WHERE id = $1 AND tenant_id = $2 FOR KEY SHARE', [existing.enrollmentId, tenantId]);
    const current = await readStoredLesson(id, tenantId, db, true);
    if (!current) throw new AppError('Lesson not found', 404);
    // Moved meanwhile: the locks above are for the wrong time or student.
    if (!sameBooking(existing, current)) throw new LessonChangedSinceRead();

    if (!allowCorrection && TERMINAL_LESSON_STATUSES.has(current.status)) {
      throw new AppError(`Lesson is already ${current.status.replace(/_/g, ' ')} and cannot be transitioned again`, 409);
    }
    if (waiveFeeAs && current.status !== 'no_show') {
      throw new AppError('This lesson is no longer a no-show, so its fee was not waived. Nothing was changed.', 409);
    }
    if (current.status === target) {
      const { existingDateText: _text, ...lesson } = current;
      return { lesson, changed: false };
    }
    if (target === 'completed' && !holdsItsTime(current.status)) {
      assertNoOverlap(await findOverlaps(tenantId, lessonTime(current), db), tenantId, id);
    }

    const lesson = await change(db, current);
    if (!lesson) throw new AppError('Lesson not found', 404);
    if (waiveFeeAs) {
      await waiveLessonFees(db, tenantId, waiveFeeAs, id, `Corrected from no-show to ${target}`);
    }
    return { lesson, changed: true };
  };

  // Only a correction to completed can take a time back.
  const lockTarget: BookingLockTarget = {
    date: existing.existingDateText,
    instructorId: existing.instructorId,
    studentId: existing.studentId,
    vehicleIds: existing.vehicleId ? [existing.vehicleId] : [],
  };
  try {
    return await (allowCorrection && target === 'completed' ? withBookingLocks(tenantId, lockTarget, work) : withTransaction(work));
  } catch (error) {
    // Ends: every new start means someone else's edit of this lesson was saved.
    if (error instanceof LessonChangedSinceRead) return markLesson(id, tenantId, target, { allowCorrection, waiveFeeAs }, change);
    throw error;
  }
}

/** The fee step never stops the lesson from being marked; a savepoint keeps the rest of the transaction usable. */
async function decideFee(db: Queryable, tenantId: string, lessonId: string, decide: () => Promise<void>): Promise<void> {
  await db.query('SAVEPOINT lesson_fee');
  try {
    await decide();
    await db.query('RELEASE SAVEPOINT lesson_fee');
  } catch (error) {
    await db.query('ROLLBACK TO SAVEPOINT lesson_fee');
    logger.warn('Fee flag creation failed (non-blocking)', {
      tenantId,
      lessonId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}

/** `changed: false`: it was completed already, and nothing was written. */
export const completeLessonOnce = async (
  id: string,
  tenantId: string,
  userId?: string,
  allowCorrection = false,
  waiveFeeAs?: Actor
): Promise<{ lesson: Lesson; changed: boolean }> => {
  logger.info('Completing lesson', { tenantId, lessonId: id, allowCorrection });

  try {
    // Completing a lesson never clears the student's outstanding fee flags
    // (§72): a fee stays outstanding until someone marks it paid or waives
    // it - here only when asked (waiveFeeAs).
    const { lesson, changed } = await markLesson(id, tenantId, 'completed', { allowCorrection, waiveFeeAs }, async (db, from) => {
      const result = await db.query(
        `UPDATE lessons
         SET status = 'completed',
             completion_verified = true,
             reviewed_by = $3,
             reviewed_at = NOW(),
             cancel_reason = NULL
         WHERE id = $1 AND tenant_id = $2
         ${RETURNING_LESSON}`,
        [id, tenantId, userId || null]
      );
      if (result.rows.length === 0) return undefined;
      const { lesson: marked, saved } = toAudited(result.rows[0]);
      await logLessonMarked(db, tenantId, userId, from, saved);
      return marked;
    });
    if (!changed) return { lesson, changed };

    logger.info('Lesson completed successfully', { tenantId, lessonId: id });
    triggerGoogleCalendarSync(lesson.id, lesson.instructorId, tenantId);
    triggerStudentCalendarResync(tenantId, lesson.studentId);

    return { lesson, changed };
  } catch (error) {
    logger.error('Failed to complete lesson', error as Error, {
      tenantId,
      lessonId: id,
    });
    throw error;
  }
};

export const completeLesson = async (...args: Parameters<typeof completeLessonOnce>): Promise<Lesson> => (await completeLessonOnce(...args)).lesson;

export const noShowLesson = async (
  id: string,
  tenantId: string,
  userId?: string,
  allowCorrection = false
): Promise<Lesson> => {
  logger.info('Marking lesson as no-show', { tenantId, lessonId: id, allowCorrection });

  try {
    const { lesson, changed } = await markLesson(id, tenantId, 'no_show', { allowCorrection }, async (db, from) => {
      const result = await db.query(
        `UPDATE lessons
         SET status = 'no_show',
             reviewed_by = $3,
             reviewed_at = NOW(),
             cancel_reason = NULL
         WHERE id = $1 AND tenant_id = $2
         ${RETURNING_LESSON}`,
        [id, tenantId, userId || null]
      );
      if (result.rows.length === 0) return undefined;
      const { lesson: marked, saved } = toAudited(result.rows[0]);
      await logLessonMarked(db, tenantId, userId, from, saved);

      // Set an outstanding fee flag for this student, unless the lesson
      // already has a fee (createFeeFlag). A $0 Cancellation / No-Show Fee
      // means the school has turned the fee off: no flag at all (section 91).
      await decideFee(db, tenantId, id, async () => {
        const settings = await getTenantSettings(tenantId, db);
        const amount = settings?.cancellationFeeAmount != null ? Number(settings.cancellationFeeAmount) : 0;
        if (amount > 0) {
          await feeFlagService.createFeeFlag(tenantId, marked.studentId, marked.enrollmentId, marked.id, amount, 'No-show', db);
        } else {
          logger.info('No-show fee is off ($0) - no fee flag', { tenantId, lessonId: id });
        }
      });
      return marked;
    });
    if (!changed) return lesson;

    logger.info('Lesson marked as no-show successfully', { tenantId, lessonId: id });

    // Create a no-show follow-up notification (non-blocking - a lesson
    // status change must never fail because of this housekeeping side-effect)
    if (userId) {
      try {
        const studentResult = await query('SELECT full_name FROM students WHERE id = $1 AND tenant_id = $2', [lesson.studentId, tenantId]);
        const studentName = studentResult.rows[0]?.full_name || 'Student';
        await notificationService.createNoShowNotification(tenantId, userId, lesson.studentId, studentName);
      } catch (notifError) {
        logger.warn('No-show notification creation failed (non-blocking)', {
          tenantId,
          lessonId: id,
          error: notifError instanceof Error ? notifError.message : 'Unknown error',
        });
      }
    }

    triggerGoogleCalendarSync(lesson.id, lesson.instructorId, tenantId);
    triggerStudentCalendarResync(tenantId, lesson.studentId);

    return lesson;
  } catch (error) {
    logger.error('Failed to mark lesson as no-show', error as Error, {
      tenantId,
      lessonId: id,
    });
    throw error;
  }
};

/**
 * The cancel write, shared by POST /lessons/:id/cancel (cancelLesson below)
 * and Close out (closeOutService, inside its transaction). Records who and
 * when (reviewed_by/reviewed_at); a close-out also links each lesson to its
 * close-out record, which holds the reason. Writes each lesson's line in the
 * logbook (§107), so `db` must be the client of a transaction.
 */
export async function markLessonsCancelled(
  db: Queryable,
  tenantId: string,
  lessonIds: string[],
  audit: { userId: string | null; closeOutId: string | null; cancelReason?: CancelReason | null }
): Promise<Lesson[]> {
  if (lessonIds.length === 0) return [];
  // cancel_reason (§71): set from this cancel - NULL when none was given
  // (an office cancel, or Close out), never left over from an earlier one.
  const result = await db.query(
    `WITH before AS (
       SELECT id, status AS status_before, cancel_reason AS cancel_reason_before
       FROM lessons WHERE id = ANY($1::uuid[]) AND tenant_id = $2 FOR UPDATE
     )
     UPDATE lessons
     SET status = 'cancelled',
         reviewed_by = $3,
         reviewed_at = NOW(),
         close_out_id = COALESCE($4, close_out_id),
         cancel_reason = $5
     FROM before
     WHERE lessons.id = before.id AND lessons.tenant_id = $2
     RETURNING lessons.*, ${LESSON_DATE_TEXT_SQL}, before.status_before, before.cancel_reason_before,
               (SELECT e.student_id FROM enrollments e WHERE e.id = lessons.enrollment_id) AS student_id`,
    [lessonIds, tenantId, audit.userId, audit.closeOutId, audit.cancelReason ?? null]
  );
  const cancelled: Lesson[] = [];
  for (const { status_before: status, cancel_reason_before: cancelReason, ...row } of result.rows) {
    const { lesson, saved } = toAudited(row);
    // The cancel changes nothing else that the logbook keeps.
    await logLessonMarked(db, tenantId, audit.userId, { ...saved, status, cancelReason }, saved);
    cancelled.push(lesson);
  }
  return cancelled;
}

/**
 * Queues the per-lesson 'cancellation' email(s) for a cancelled lesson -
 * the same rows the normal cancel path has always queued. Close out queues
 * only the instructor's (the student gets at most one summary instead).
 * Email is off in production; this only decides what is queued, and the
 * queue's stale-row rules (§65) still apply when it is sent.
 */
export async function queueLessonCancellationNotices(
  db: Queryable,
  tenantId: string,
  lesson: Pick<Lesson, 'id' | 'studentId' | 'instructorId'>,
  recipients: { student: boolean; instructor: boolean }
): Promise<void> {
  // Both recipient lookups first, then the inserts - the same query order
  // the normal cancel path has always used.
  const studentEmail: string | undefined = recipients.student
    ? (await db.query('SELECT email FROM students WHERE id = $1 AND tenant_id = $2', [lesson.studentId, tenantId]))
        .rows[0]?.email
    : undefined;
  const instructorEmail: string | undefined = recipients.instructor
    ? (
        await db.query('SELECT email FROM instructors WHERE id = $1 AND tenant_id = $2', [
          lesson.instructorId,
          tenantId,
        ])
      ).rows[0]?.email
    : undefined;

  if (studentEmail) {
    await db.query(
      `INSERT INTO notification_queue (
        tenant_id, lesson_id, notification_type, recipient_email, recipient_type,
        scheduled_send_time, status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, NOW(), 'pending', NOW(), NOW())`,
      [tenantId, lesson.id, 'cancellation', studentEmail, 'student']
    );
  }

  if (instructorEmail) {
    await db.query(
      `INSERT INTO notification_queue (
        tenant_id, lesson_id, notification_type, recipient_email, recipient_type,
        scheduled_send_time, status, created_at, updated_at
      ) VALUES ($1, $2, $3, $4, $5, NOW(), 'pending', NOW(), NOW())`,
      [tenantId, lesson.id, 'cancellation', instructorEmail, 'instructor']
    );
  }
}

/** Cancels any still-pending reminders for these lessons. */
export async function cancelPendingLessonReminders(
  db: Queryable,
  tenantId: string,
  lessonIds: string[]
): Promise<void> {
  if (lessonIds.length === 0) return;
  await db.query(
    `UPDATE notification_queue
     SET status = 'cancelled'
     WHERE lesson_id = ANY($1::uuid[])
     AND tenant_id = $2
     AND status = 'pending'
     AND notification_type IN ('reminder_24h', 'reminder_1h')`,
    [lessonIds, tenantId]
  );
}

/**
 * After a cancel has COMMITTED: update each instructor's Google Calendar
 * event to cancelled (fire-and-forget, as the normal cancel path does). The
 * ICS feed needs nothing - it reads lessons.status live and emits
 * STATUS:CANCELLED.
 */
export function syncCancelledLessonsToCalendar(
  lessons: Pick<Lesson, 'id' | 'instructorId'>[],
  tenantId: string
): void {
  for (const lesson of lessons) {
    triggerGoogleCalendarSync(lesson.id, lesson.instructorId, tenantId);
  }
}

export const cancelLesson = async (
  id: string,
  tenantId: string,
  userId?: string,
  allowCorrection = false,
  // Why it was cancelled (§71) - required from an instructor (the
  // controller enforces that), optional from the office. Stored on the
  // lesson; 'instructor_or_school' never creates a late-cancellation fee.
  cancelReason: CancelReason | null = null,
  waiveFeeAs?: Actor
): Promise<Lesson> => {
  logger.info('Cancelling lesson', { tenantId, lessonId: id, allowCorrection, cancelReason });

  try {
    const { lesson, changed } = await markLesson(id, tenantId, 'cancelled', { allowCorrection, waiveFeeAs }, async (db, from) => {
      const [cancelled] = await markLessonsCancelled(db, tenantId, [id], {
        userId: userId || null,
        closeOutId: null,
        cancelReason,
      });
      if (!cancelled) return undefined;

      if (cancelReasonWaivesFee(cancelReason)) {
        logger.info('Lesson cancelled by instructor/school - no late-cancellation fee', { tenantId, lessonId: id });
      } else if (from.status === 'no_show') {
        // A correction of what was recorded, not a late cancellation (§107).
        logger.info('No-show corrected to cancelled - no late-cancellation fee', { tenantId, lessonId: id });
      } else {
        // Fee-window check: only ever produces a flag when the lesson's
        // start is still in the future and within
        // tenant_settings.cancellation_fee_window_hours - a queue correction
        // on an already-past lesson naturally produces no flag.
        await decideFee(db, tenantId, id, async () => {
          const settings = await getTenantSettings(tenantId, db);
          const timezone = resolveTenantTimezone(settings?.timezone);
          const windowHours =
            settings?.cancellationFeeWindowHours != null ? Number(settings.cancellationFeeWindowHours) : 0;
          const amount = settings?.cancellationFeeAmount != null ? Number(settings.cancellationFeeAmount) : 0;

          // timezone-audit: the lesson's day as Postgres text, never the JS
          // Date pg parses `date` into (midnight in the server's own time) -
          // a shifted day would wrongly create or skip a fee.
          const startInstant = zonedWallClockToUtc(from.existingDateText, from.startTime, timezone);
          const hoursUntilStart = (startInstant.getTime() - Date.now()) / (60 * 60 * 1000);

          // A $0 fee = the fee is off (section 91): no flag.
          if (amount > 0 && hoursUntilStart > 0 && hoursUntilStart <= windowHours) {
            await feeFlagService.createFeeFlag(
              tenantId, cancelled.studentId, cancelled.enrollmentId, cancelled.id, amount, 'Late cancellation', db
            );
          }
        });
      }
      return cancelled;
    });
    if (!changed) return lesson;

    // BDP Phase 2A: Queue cancellation notifications
    try {
      await queueLessonCancellationNotices(poolQueryable, tenantId, lesson, { student: true, instructor: true });
      await cancelPendingLessonReminders(poolQueryable, tenantId, [id]);

      logger.info('Cancellation notifications queued successfully', {
        tenantId,
        lessonId: id,
      });
    } catch (error) {
      logger.warn('Cancellation notification queueing failed (non-blocking)', {
        tenantId,
        lessonId: id,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      // Don't fail the lesson cancellation if notification queueing fails
    }

    logger.info('Lesson cancelled successfully', { tenantId, lessonId: id });

    triggerGoogleCalendarSync(lesson.id, lesson.instructorId, tenantId);
    triggerStudentCalendarResync(tenantId, lesson.studentId);

    return lesson;
  } catch (error) {
    logger.error('Failed to cancel lesson', error as Error, {
      tenantId,
      lessonId: id,
    });
    throw error;
  }
};
