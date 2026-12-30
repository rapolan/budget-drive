/**
 * Every version of an after-lesson note (docs/ARCHITECTURE.md §72):
 * lesson_note_versions, migration 018. lessons.instructor_note stays the newest
 * text, for everything that reads it; this table has how it came to be.
 *
 * - Written, changed or cleared: one new version, in the transaction of the
 *   change (saveNoteVersion, called by writeInstructorNote).
 * - A version never changes, with one exception: the owner can remove its text.
 * - audit_log only gets that it happened, never a text.
 */

import { query } from '../config/database';
import { AppError } from '../middleware/errorHandler';
import { createLogger } from '../utils/logger';
import { formatInTenantZone, resolveTenantTimezone } from '../utils/tenantTime';
import { recordAudit } from './auditService';
import type { Queryable } from './balanceService';
import { withTransaction } from './bookingLocks';
import { queueStudentCalendarResync } from './googleCalendarSyncService';
import { getTenantSettings } from './tenantService';

const logger = createLogger('LessonNoteVersions');

export const NOTE_REMOVAL_REASONS = ['private_information', 'wrong_student', 'other'] as const;
export type NoteRemovalReason = (typeof NOTE_REMOVAL_REASONS)[number];

export interface NoteVersion {
  id: string;
  version: number;
  kind: 'text' | 'cleared' | 'removed';
  /** null when it was cleared or removed. */
  note: string | null;
  /** The school's own day, YYYY-MM-DD; null when it isn't known. */
  writtenOn: string | null;
  writtenByName: string | null;
  removedOn: string | null;
  removedByName: string | null;
  removedReason: NoteRemovalReason | null;
  /** What the lesson has now. */
  isNewest: boolean;
}

/**
 * Makes the newest version the lesson's own note again, if it isn't. That
 * happens only while an older release of the app is running next to, or after,
 * migration 018: it writes the note without a version. Who wrote it isn't
 * known here (nothing in the app reads audit_log), so the version has no name.
 * The caller holds the lesson's row.
 */
const catchUp = async (db: Queryable, tenantId: string, lessonId: string): Promise<void> => {
  await db.query(
    `INSERT INTO lesson_note_versions (tenant_id, lesson_id, version, note, written_by, written_at)
     SELECT l.tenant_id, l.id, COALESCE(newest.version, 0) + 1, NULLIF(l.instructor_note, ''),
            NULL, l.instructor_note_updated_at
       FROM lessons l
       LEFT JOIN LATERAL (
         SELECT v.version, v.note FROM lesson_note_versions v
          WHERE v.tenant_id = l.tenant_id AND v.lesson_id = l.id
          ORDER BY v.version DESC LIMIT 1
       ) newest ON true
      WHERE l.id = $1 AND l.tenant_id = $2
        AND NULLIF(l.instructor_note, '') IS DISTINCT FROM newest.note`,
    [lessonId, tenantId]
  );
};

/**
 * The version and the audit_log line of a note that changes from `before` to
 * `note`. On the client, and in the transaction, that changes the lesson, which
 * must hold the lesson's row and call this before it writes the note.
 */
export const saveNoteVersion = async (
  db: Queryable,
  { tenantId, lessonId, userId, before, note }: { tenantId: string; lessonId: string; userId: string | undefined; before: string | null; note: string | null }
): Promise<void> => {
  await catchUp(db, tenantId, lessonId);
  const { rows } = await db.query(
    `INSERT INTO lesson_note_versions (tenant_id, lesson_id, version, note, written_by, written_at)
     SELECT $1, $2, COALESCE(max(version), 0) + 1, $3, $4, clock_timestamp()
       FROM lesson_note_versions WHERE tenant_id = $1 AND lesson_id = $2
     RETURNING version`,
    [tenantId, lessonId, note, userId ?? null]
  );
  await logNote(db, tenantId, lessonId, userId, { change: note === null ? 'cleared' : before ? 'changed' : 'written', version: rows[0].version });
};

/** audit_log can't be deleted: that it happened, and to which version. Never a text. */
const logNote = (
  db: Queryable,
  tenantId: string,
  lessonId: string,
  userId: string | undefined,
  newValue: { change: 'written' | 'changed' | 'cleared' | 'removed'; version: number; reason?: NoteRemovalReason }
): Promise<void> =>
  recordAudit(
    { tenantId, actorUserId: userId, action: 'lesson.instructor_note', subjectType: 'lesson', subjectId: lessonId, oldValue: null, newValue },
    db
  );

/**
 * The versions of one lesson's note, newest first. `writtenBy`: only the ones
 * that this user wrote, for an instructor. Who may ask is the controller's.
 */
export const getNoteVersions = async (
  tenantId: string,
  lessonId: string,
  { writtenBy }: { writtenBy?: string } = {}
): Promise<NoteVersion[]> => {
  const behind = await query(
    `SELECT 1 FROM lessons l
      WHERE l.id = $1 AND l.tenant_id = $2
        AND NULLIF(l.instructor_note, '') IS DISTINCT FROM
            (SELECT v.note FROM lesson_note_versions v
              WHERE v.tenant_id = l.tenant_id AND v.lesson_id = l.id ORDER BY v.version DESC LIMIT 1)`,
    [lessonId, tenantId]
  );
  if (behind.rows.length > 0) {
    await withTransaction(async (db) => {
      await db.query('SELECT 1 FROM lessons WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [lessonId, tenantId]);
      await catchUp(db, tenantId, lessonId);
    });
  }

  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const { rows } = await query(
    `SELECT v.id, v.version, v.note, v.written_by, v.written_at, v.removed_at, v.removed_reason,
            v.version = max(v.version) OVER () AS is_newest,
            writer.full_name AS written_by_name, remover.full_name AS removed_by_name
       FROM lesson_note_versions v
       LEFT JOIN users writer ON writer.id = v.written_by
       LEFT JOIN users remover ON remover.id = v.removed_by
      WHERE v.tenant_id = $1 AND v.lesson_id = $2
      ORDER BY v.version DESC`,
    [tenantId, lessonId]
  );
  const day = (moment: Date | null) => (moment ? formatInTenantZone(moment, timezone) : null);
  return rows
    .filter((row) => writtenBy === undefined || row.written_by === writtenBy)
    .map((row) => ({
      id: row.id,
      version: row.version,
      kind: row.removed_at ? 'removed' : row.note === null ? 'cleared' : 'text',
      note: row.note,
      writtenOn: day(row.written_at),
      writtenByName: row.written_by_name ?? null,
      removedOn: day(row.removed_at),
      removedByName: row.removed_by_name ?? null,
      removedReason: row.removed_reason,
      isNewest: row.is_newest,
    }));
};

/**
 * Removes the text of one version for good: from the table, and from the lesson
 * when it is the newest. The lesson never goes back to an older text. The
 * owner's alone (the route), at any time, whatever became of the lesson.
 */
export const removeNoteText = async (
  tenantId: string,
  lessonId: string,
  versionId: string,
  userId: string,
  reason: NoteRemovalReason
): Promise<void> => {
  const studentId = await withTransaction(async (db) => {
    // The lesson first, as writeInstructorNote does: a note saved at the same moment waits, or came before.
    const lesson = (await db.query(
      `SELECT (SELECT e.student_id FROM enrollments e WHERE e.id = l.enrollment_id AND e.tenant_id = l.tenant_id) AS student_id
         FROM lessons l WHERE l.id = $1 AND l.tenant_id = $2 FOR UPDATE OF l`,
      [lessonId, tenantId]
    )).rows[0];
    if (!lesson) throw new AppError('Lesson not found', 404);
    await catchUp(db, tenantId, lessonId);

    const version = (await db.query(
      `SELECT v.version, v.note, v.removed_at,
              v.version = (SELECT max(n.version) FROM lesson_note_versions n WHERE n.tenant_id = v.tenant_id AND n.lesson_id = v.lesson_id) AS is_newest
         FROM lesson_note_versions v
        WHERE v.id = $1 AND v.lesson_id = $2 AND v.tenant_id = $3`,
      [versionId, lessonId, tenantId]
    )).rows[0];
    if (!version) throw new AppError('This version of the note was not found', 404);
    if (version.removed_at) throw new AppError('This text was removed already', 409);
    if (version.note === null) throw new AppError('This version has no text to remove', 409);

    await db.query(
      `UPDATE lesson_note_versions SET note = NULL, removed_at = clock_timestamp(), removed_by = $4, removed_reason = $5
        WHERE id = $1 AND lesson_id = $2 AND tenant_id = $3`,
      [versionId, lessonId, tenantId, userId, reason]
    );
    if (version.is_newest) {
      await db.query(
        `UPDATE lessons SET instructor_note = NULL, instructor_note_updated_at = NOW() WHERE id = $1 AND tenant_id = $2`,
        [lessonId, tenantId]
      );
    }
    await logNote(db, tenantId, lessonId, userId, { change: 'removed', version: version.version, reason });
    return lesson.student_id as string | null;
  });

  logger.info('Text of an after-lesson note removed', { tenantId, lessonId, versionId, reason });
  // The student's next lesson's event may show it (§93). A failure there never undoes the removal.
  if (studentId) {
    queueStudentCalendarResync(tenantId, studentId).catch((error: unknown) =>
      logger.warn('Calendar re-sync after removing a note text failed (non-blocking)', {
        tenantId,
        lessonId,
        error: error instanceof Error ? error.message : 'Unknown error',
      })
    );
  }
};
