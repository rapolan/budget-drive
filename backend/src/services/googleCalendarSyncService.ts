/**
 * Google Calendar Event Sync
 *
 * Pushes a single lesson's create/update/cancel into the instructor's own
 * dedicated "Driving Lessons" Google Calendar (see googleCalendarService.ts
 * for connection management). One-directional: this app is always the
 * source of truth, and overwrites the Google event unconditionally on
 * every sync - a manual edit made directly in Google Calendar is silently
 * lost on the next sync. Never blocks or fails a lesson write: every
 * export here is designed to be called fire-and-forget (not awaited) from
 * lessonService.ts, and every failure is caught, logged, and recorded on
 * google_calendar_connections.last_sync_error.
 *
 * Deterministic event ids: derived directly from the lesson's own UUID
 * (dashes stripped -> 32 lowercase hex characters). UUID hex digits
 * (0-9, a-f) are a strict subset of Google's accepted event-id charset
 * (base32hex, lowercase a-v and 0-9), so this is always valid with no
 * transformation needed. This makes "the Google event for lesson X"
 * derivable from lesson.id alone, with no DB lookup required.
 *
 * google_calendar_events names the events that can have the
 * student's details in them (contact, pickup address, the office's note). Once they
 * are out of an event its row goes, and the daily job
 * (calendarDetailsService.ts) has nothing left to do for it (§93).
 */

import { query } from '../config/database';
import { calendar as googleCalendar, calendar_v3 } from '@googleapis/calendar';
import { getLessonForCalendarEvent, buildLessonEventContent } from './calendarFeedService';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone, tenantToday } from '../utils/tenantTime';
import { createLogger } from '../utils/logger';
import { testPrefixed } from '../config/appEnv';
import * as googleCalendarService from './googleCalendarService';
import { GOOGLE_API_TIMEOUT_MS } from './googleCalendarService';

const logger = createLogger('GoogleCalendarSyncService');

/** Derives the deterministic Google event id for a lesson - see file doc above. */
export const deriveGoogleEventId = (lessonId: string): string => lessonId.replace(/-/g, '');

function toGoogleEventResource(content: ReturnType<typeof buildLessonEventContent>): calendar_v3.Schema$Event {
  return {
    // "[TEST] " first in staging only (config/appEnv.ts); production unchanged.
    summary: testPrefixed(content.summary),
    description: content.description,
    location: content.location,
    start: { dateTime: content.startInstant.toISOString() },
    end: { dateTime: content.endInstant.toISOString() },
    status: content.isCancelled ? 'cancelled' : 'confirmed',
  };
}

export function isHttpStatus(error: unknown, status: number): boolean {
  return typeof error === 'object' && error !== null && (error as { status?: number }).status === status;
}

async function recordSyncOutcome(instructorId: string, tenantId: string, error: string | null): Promise<void> {
  await query(
    `UPDATE google_calendar_connections SET last_sync_at = NOW(), last_sync_error = $1, updated_at = NOW()
     WHERE instructor_id = $2 AND tenant_id = $3`,
    [error, instructorId, tenantId]
  );
}

/** The event is written with details in it. */
async function upsertEventMapping(
  tenantId: string,
  lessonId: string,
  instructorId: string,
  googleEventId: string
): Promise<void> {
  await query(
    `INSERT INTO google_calendar_events (tenant_id, lesson_id, instructor_id, google_event_id, last_synced_at)
     VALUES ($1, $2, $3, $4, NOW())
     ON CONFLICT (lesson_id, instructor_id)
     DO UPDATE SET google_event_id = $4, last_synced_at = NOW()`,
    [tenantId, lessonId, instructorId, googleEventId]
  );
}

/** No details are in the event any more, or the event is gone. */
export async function forgetEventDetails(tenantId: string, lessonId: string, instructorId: string): Promise<void> {
  await query(
    `DELETE FROM google_calendar_events WHERE lesson_id = $1 AND instructor_id = $2 AND tenant_id = $3`,
    [lessonId, instructorId, tenantId]
  );
}

// One write at a time for the event of one lesson (this backend runs a single
// replica). Each reads the lesson when its turn comes, so the last one writes
// what is true then: a lesson cancelled and put back never loses its details.
const turns = new Map<string, Promise<unknown>>();

export function inTurn<T>(lessonId: string, work: () => Promise<T>): Promise<T> {
  const before = turns.get(lessonId);
  const mine = before ? before.then(work, work) : work();
  turns.set(lessonId, mine);
  const done = () => {
    if (turns.get(lessonId) === mine) turns.delete(lessonId);
  };
  mine.then(done, done);
  return mine;
}

/**
 * Syncs a single lesson to its instructor's Google Calendar: no-ops
 * silently if the instructor hasn't connected Google. Treats a 409 on
 * insert as "the event already exists" and falls through to update -
 * this covers both a retried sync and an A->B->A instructor reassignment
 * landing back on a previously-deleted (soft-deleted/"tombstoned" for
 * ~30 days by Google) event id, where the update must explicitly set
 * status: 'confirmed' to undo the tombstone, not just update content
 * fields (content-only fields would be silently ignored on a
 * cancelled/tombstoned event otherwise).
 *
 * Designed to be called without awaiting on the request path - every
 * Google API call below carries GOOGLE_API_TIMEOUT_MS, so a hanging
 * connection fails fast into the catch block rather than hanging
 * indefinitely.
 */
export function syncLessonToGoogle(lessonId: string, instructorId: string, tenantId: string): Promise<void> {
  return inTurn(lessonId, () => writeLessonToGoogle(lessonId, instructorId, tenantId));
}

async function writeLessonToGoogle(lessonId: string, instructorId: string, tenantId: string): Promise<void> {
  try {
    // Only an active instructor with an active login (§93): a non-active
    // instructor's calendar is never written, even if a connection remains.
    const connection = await googleCalendarService.getSyncableConnectionRow(instructorId, tenantId);
    if (!connection) {
      return; // not connected, or not an active instructor - nothing to do
    }

    const lesson = await getLessonForCalendarEvent(lessonId, tenantId);
    if (!lesson) {
      logger.warn('Lesson not found for Google Calendar sync', { tenantId, instructorId, lessonId });
      return;
    }

    const tenantSettings = await getTenantSettings(tenantId);
    const timezone = resolveTenantTimezone(tenantSettings?.timezone);
    const content = buildLessonEventContent(lesson, timezone);
    const eventResource = toGoogleEventResource(content);
    const eventId = deriveGoogleEventId(lessonId);

    const client = await googleCalendarService.getAuthenticatedClient(connection);
    const cal = googleCalendar({ version: 'v3', auth: client });

    // Before the event gets them, so that none is ever missed.
    if (content.withDetails) await upsertEventMapping(tenantId, lessonId, instructorId, eventId);

    try {
      await cal.events.insert(
        { calendarId: connection.googleCalendarId, requestBody: { id: eventId, ...eventResource } },
        { timeout: GOOGLE_API_TIMEOUT_MS }
      );
    } catch (insertError) {
      if (!isHttpStatus(insertError, 409)) {
        throw insertError;
      }
      // Already exists (retried sync, or reviving a tombstoned event from
      // an A->B->A reassignment) - update must explicitly set status:
      // 'confirmed' to undo a prior cancellation/tombstone.
      await cal.events.update(
        { calendarId: connection.googleCalendarId, eventId, requestBody: eventResource },
        { timeout: GOOGLE_API_TIMEOUT_MS }
      );
    }

    if (!content.withDetails) await forgetEventDetails(tenantId, lessonId, instructorId);
    await recordSyncOutcome(instructorId, tenantId, null);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    logger.warn('Google Calendar lesson sync failed (non-blocking)', {
      tenantId,
      instructorId,
      lessonId,
      error: message,
    });
    try {
      await recordSyncOutcome(instructorId, tenantId, message);
    } catch (recordError) {
      logger.warn('Failed to record Google Calendar sync error (non-blocking)', {
        tenantId,
        instructorId,
        error: recordError instanceof Error ? recordError.message : 'Unknown error',
      });
    }
  }
}

/**
 * Removes a lesson's event from a SPECIFIC instructor's Google Calendar -
 * used only when a lesson is reassigned to a different instructor
 * (A -> B): the lesson is synced onto B's calendar via syncLessonToGoogle
 * as usual, but A's calendar would otherwise keep showing a lesson A no
 * longer teaches. Deletes (rather than just cancels) the event, since
 * Google's own events.delete is itself a soft delete/tombstone for ~30
 * days - the exact mechanism syncLessonToGoogle's 409-as-exists-update
 * handling already accounts for if this same lesson is ever reassigned
 * back to A (A->B->A).
 */
export async function removeLessonEventFromInstructorCalendar(
  lessonId: string,
  instructorId: string,
  tenantId: string
): Promise<void> {
  try {
    // Same rule as syncLessonToGoogle: never written for a non-active instructor.
    const connection = await googleCalendarService.getSyncableConnectionRow(instructorId, tenantId);
    if (!connection) {
      return;
    }

    const client = await googleCalendarService.getAuthenticatedClient(connection);
    const cal = googleCalendar({ version: 'v3', auth: client });
    const eventId = deriveGoogleEventId(lessonId);

    try {
      await cal.events.delete(
        { calendarId: connection.googleCalendarId, eventId },
        { timeout: GOOGLE_API_TIMEOUT_MS }
      );
    } catch (deleteError) {
      // Already gone (never existed, or already removed) - not an error
      // for this operation's purpose (make sure A's calendar doesn't show
      // this lesson).
      if (!isHttpStatus(deleteError, 404) && !isHttpStatus(deleteError, 410)) {
        throw deleteError;
      }
    }

    await forgetEventDetails(tenantId, lessonId, instructorId);
  } catch (error) {
    logger.warn('Failed to remove lesson event from previous instructor\'s Google Calendar (non-blocking)', {
      tenantId,
      instructorId,
      lessonId,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}

/**
 * Backfills every upcoming (today forward) scheduled lesson for an
 * instructor into their newly-connected Google Calendar - fired
 * non-blocking right after a successful OAuth connect, and exposed via
 * the "Resync now" button/route for on-demand re-sync. A failed
 * individual lesson here is only retried the next time that lesson
 * itself changes, or the next time this function is called again
 * (resync), never automatically in the background.
 *
 * "Today" is the school's today (utils/tenantTime.ts), never the
 * database's UTC CURRENT_DATE: on a UTC server that rolled over at 4 or
 * 5 pm Pacific and dropped the rest of today's lessons (docs/ARCHITECTURE.md
 * section 90).
 */
export async function syncAllUpcomingLessonsForInstructor(instructorId: string, tenantId: string): Promise<void> {
  const tenantSettings = await getTenantSettings(tenantId);
  const today = tenantToday(resolveTenantTimezone(tenantSettings?.timezone));
  const result = await query(
    `SELECT id FROM lessons
     WHERE instructor_id = $1 AND tenant_id = $2 AND status = 'scheduled' AND date >= $3::date
     ORDER BY date, start_time`,
    [instructorId, tenantId, today]
  );

  for (const row of result.rows) {
    await syncLessonToGoogle(row.id, instructorId, tenantId);
  }
}

/**
 * Re-syncs one student's upcoming (the school's today forward) scheduled
 * lessons, each to ITS OWN instructor's calendar - every instructor who
 * teaches the student, not only the one whose action triggered it. Their
 * events show the student's progress and the previous lesson's note
 * (docs/ARCHITECTURE.md §93), which change when a lesson is completed,
 * no-showed or cancelled, or an after-lesson note is saved.
 * syncLessonToGoogle skips any instructor who isn't connected or isn't
 * active.
 */
export async function resyncStudentUpcomingLessons(tenantId: string, studentId: string): Promise<void> {
  const tenantSettings = await getTenantSettings(tenantId);
  const today = tenantToday(resolveTenantTimezone(tenantSettings?.timezone));
  const result = await query(
    `SELECT l.id, l.instructor_id
       FROM lessons l
       JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
      WHERE l.tenant_id = $1 AND e.student_id = $2 AND l.status = 'scheduled' AND l.date >= $3::date
      ORDER BY l.date, l.start_time`,
    [tenantId, studentId, today]
  );

  for (const row of result.rows) {
    await syncLessonToGoogle(row.id, row.instructor_id, tenantId);
  }
}

// One re-sync chain per student (this backend runs a single replica, so an
// in-process chain is enough). Completing a lesson with a note fires two
// re-syncs back to back (complete, then the note); chained, the later one
// always writes last, so Google ends with the newest content. Each run reads
// the database fresh when it starts.
const studentResyncChains = new Map<string, Promise<void>>();

/**
 * Fire-and-forget entry point for resyncStudentUpcomingLessons: queued
 * behind any re-sync already running for the same student, never throws
 * (failures are logged, as for every other Google sync).
 */
export function queueStudentCalendarResync(tenantId: string, studentId: string): Promise<void> {
  const key = `${tenantId}:${studentId}`;
  const previous = studentResyncChains.get(key) ?? Promise.resolve();
  const next = previous
    .then(() => resyncStudentUpcomingLessons(tenantId, studentId))
    .catch((error) => {
      logger.warn('Google Calendar student re-sync failed (non-blocking)', {
        tenantId,
        studentId,
        error: error instanceof Error ? error.message : 'Unknown error',
      });
    });
  studentResyncChains.set(key, next);
  void next.then(() => {
    if (studentResyncChains.get(key) === next) studentResyncChains.delete(key);
  });
  return next;
}
