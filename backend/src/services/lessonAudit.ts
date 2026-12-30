/**
 * The logbook of lessons (docs/ARCHITECTURE.md §107): one line in audit_log
 * for every change of a lesson, on the client and in the transaction of that
 * change. If the line can't be written, the change isn't saved either.
 *
 * audit_log can't be deleted. So only facts go in: ids, dates, numbers and
 * codes. Of the pickup address and the notes it only says that they changed.
 */

import { recordAudit, type AuditAction } from './auditService';
import type { Queryable } from './balanceService';

/** A lesson's facts, from a row of lessons read with its date as text (LESSON_DATE_TEXT_SQL). */
export interface LessonFacts {
  date: string;
  startTime: string;
  endTime: string;
  duration: number;
  instructorId: string;
  vehicleId: string | null;
  enrollmentId: string;
  lessonType: string;
  lessonNumber: number | null;
  cost: number;
  status: string;
  cancelReason: string | null;
}

/** The day as Postgres writes it: a DATE read as a JS Date can shift (§46). */
export const LESSON_DATE_TEXT_SQL = 'lessons.date::text AS existing_date_text';

/** What lessonFacts reads. Rows from lessonService's own statements have all of it, in camelCase. */
export interface LessonForAudit {
  id: string;
  existingDateText: string;
  startTime: string;
  endTime: string;
  // Numeric columns arrive as text.
  duration: number | string;
  instructorId: string;
  vehicleId?: string | null;
  enrollmentId: string;
  lessonType: string;
  lessonNumber?: number | null;
  cost: number | string;
  status: string;
  cancelReason?: string | null;
  pickupAddress?: string | null;
  notes?: string | null;
  studentPerformance?: string | null;
  instructorRating?: number | null;
  completionVerified?: boolean | null;
}

const lessonFacts = (lesson: LessonForAudit): LessonFacts => ({
  date: lesson.existingDateText,
  startTime: lesson.startTime,
  endTime: lesson.endTime,
  duration: Number(lesson.duration),
  instructorId: lesson.instructorId,
  vehicleId: lesson.vehicleId ?? null,
  enrollmentId: lesson.enrollmentId,
  lessonType: lesson.lessonType,
  lessonNumber: lesson.lessonNumber ?? null,
  cost: Number(lesson.cost),
  status: lesson.status,
  cancelReason: lesson.cancelReason ?? null,
});

/** Only named when they change, never what is in them. */
const NAMED_ONLY = ['pickupAddress', 'notes', 'studentPerformance', 'instructorRating', 'completionVerified'] as const;

/** Another day, time or instructor. */
const MOVES: ReadonlyArray<string> = ['date', 'startTime', 'endTime', 'instructorId'];

const changedFields = (before: LessonForAudit, after: LessonForAudit): string[] => {
  const [was, is] = [lessonFacts(before), lessonFacts(after)];
  return [
    ...(Object.keys(is) as Array<keyof LessonFacts>).filter((key) => was[key] !== is[key]),
    // An empty text and none are the same.
    ...NAMED_ONLY.filter((key) => (before[key] || null) !== (after[key] || null)),
  ];
};

const write = (db: Queryable, tenantId: string, userId: string | null | undefined, action: AuditAction, before: LessonForAudit | null, after: LessonForAudit, more: object = {}) =>
  recordAudit(
    {
      tenantId,
      actorUserId: userId,
      action,
      subjectType: 'lesson',
      subjectId: after.id,
      oldValue: before && { ...lessonFacts(before) },
      newValue: { ...lessonFacts(after), ...more },
    },
    db
  );

export const logLessonBooked = (db: Queryable, tenantId: string, userId: string | null | undefined, lesson: LessonForAudit): Promise<void> =>
  write(db, tenantId, userId, 'lesson.booked', null, lesson);

/** An edit: nothing is written when it changed nothing. */
export const logLessonEdited = async (
  db: Queryable, tenantId: string, userId: string | null | undefined, before: LessonForAudit, after: LessonForAudit
): Promise<void> => {
  const changed = changedFields(before, after);
  if (changed.length === 0) return;
  const action = changed.some((field) => MOVES.includes(field)) ? 'lesson.moved' : 'lesson.details_changed';
  await write(db, tenantId, userId, action, before, after, { changed });
};

const MARKED: Record<string, AuditAction> = {
  completed: 'lesson.completed',
  no_show: 'lesson.no_show',
  cancelled: 'lesson.cancelled',
};

/** Marked completed, no-show or cancelled; from one of those to another it is a correction. */
export const logLessonMarked = (
  db: Queryable, tenantId: string, userId: string | null | undefined, before: LessonForAudit, after: LessonForAudit
): Promise<void> =>
  write(db, tenantId, userId, before.status in MARKED ? 'lesson.corrected' : MARKED[after.status], before, after);
