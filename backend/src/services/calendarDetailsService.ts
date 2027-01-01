/**
 * Takes the student's contact, the pickup address and the office's note out of
 * events that are already in an instructor's Google Calendar, once the lesson
 * may no longer come with them (docs/ARCHITECTURE.md §93): a cancelled lesson,
 * a no-show, and a lesson of more than CONTACT_DAYS ago. The daily job runs it
 * (jobs/calendarDetailsCron.ts).
 *
 * It only changes the event's description and place. It never makes, deletes,
 * brings back or moves an event, also not one that somebody took out of their
 * calendar. Which events are left to do is in google_calendar_events
 * (googleCalendarSyncService.ts), so a run that stops halfway goes on the next
 * day, and a second run finds nothing.
 */

import { calendar as googleCalendar, calendar_v3 } from '@googleapis/calendar';
import { query } from '../config/database';
import { contactSince } from '../utils/contactDays';
import { createLogger } from '../utils/logger';
import { resolveTenantTimezone, tenantToday } from '../utils/tenantTime';
import { buildLessonEventContent, getLessonForCalendarEvent } from './calendarFeedService';
import { GOOGLE_API_TIMEOUT_MS, getAuthenticatedClient, getSyncableConnectionRow } from './googleCalendarService';
import { deriveGoogleEventId, forgetEventDetails, inTurn, isHttpStatus } from './googleCalendarSyncService';
import { getTenantSettings } from './tenantService';

const logger = createLogger('CalendarDetailsService');

/** In small groups and calmly: at most about three events a second. */
export const GROUP_SIZE = 25;
const BETWEEN_EVENTS_MS = 300;
const BETWEEN_GROUPS_MS = 3000;

export type Pause = (ms: number) => Promise<void>;
const pauseFor: Pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export interface CleanedCounts {
  /** The details are out of these. */
  cleaned: number;
  /** Google didn't take these, or didn't answer. Tried again the next day. */
  failed: number;
}

interface EventToClean {
  id: string;
  lesson_id: string;
  instructor_id: string;
}

/** Google is down, busy, or doesn't let us in: no use in asking for the next event of the same calendar. */
const googleSaysNotNow = (error: unknown): boolean => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status !== 'number' || status === 401 || status === 403 || status === 429 || status >= 500;
};

/** One school. `keepGoing` is asked before every event, for a server that is shutting down. */
export async function takeDetailsOutOfOldEvents(
  tenantId: string,
  pause: Pause = pauseFor,
  keepGoing: () => boolean = () => true
): Promise<CleanedCounts> {
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const since = contactSince(tenantToday(timezone), timezone);
  const counts: CleanedCounts = { cleaned: 0, failed: 0 };
  /** Not in this run any more: Google said not now, or nothing may be written there (§93). */
  const leaveAlone = new Set<string>();
  const calendars = new Map<string, { api: calendar_v3.Calendar; calendarId: string }>();
  let after: string | null = null;

  const calendarOf = async (instructorId: string) => {
    const known = calendars.get(instructorId);
    if (known) return known;
    const connection = await getSyncableConnectionRow(instructorId, tenantId);
    if (!connection) return null;
    const opened = {
      api: googleCalendar({ version: 'v3', auth: await getAuthenticatedClient(connection) }),
      calendarId: connection.googleCalendarId,
    };
    calendars.set(instructorId, opened);
    return opened;
  };

  const clean = async ({ lesson_id: lessonId, instructor_id: instructorId }: EventToClean): Promise<void> => {
    const calendar = await calendarOf(instructorId);
    if (!calendar) {
      leaveAlone.add(instructorId);
      return;
    }
    await inTurn(lessonId, async () => {
      const lesson = await getLessonForCalendarEvent(lessonId, tenantId);
      if (!lesson) return;
      const content = buildLessonEventContent(lesson, timezone);
      // Put back to booked in the meantime.
      if (content.withDetails) return;
      try {
        await calendar.api.events.patch(
          {
            calendarId: calendar.calendarId,
            eventId: deriveGoogleEventId(lessonId),
            requestBody: { description: content.description, location: content.location },
          },
          { timeout: GOOGLE_API_TIMEOUT_MS }
        );
      } catch (error) {
        // Not in the calendar any more: nothing to take out.
        if (!isHttpStatus(error, 404) && !isHttpStatus(error, 410)) throw error;
      }
      await forgetEventDetails(tenantId, lessonId, instructorId);
      counts.cleaned += 1;
    });
  };

  for (;;) {
    const group: EventToClean[] = (
      await query(
        `SELECT ge.id, ge.lesson_id, ge.instructor_id
           FROM google_calendar_events ge
           JOIN lessons l ON l.id = ge.lesson_id AND l.tenant_id = ge.tenant_id
           JOIN google_calendar_connections c ON c.instructor_id = ge.instructor_id AND c.tenant_id = ge.tenant_id
          WHERE ge.tenant_id = $1
            AND (l.status NOT IN ('scheduled', 'completed') OR l.date < $2::date)
            AND ($3::uuid IS NULL OR ge.id > $3)
            AND ge.instructor_id <> ALL($4::uuid[])
          ORDER BY ge.id
          LIMIT ${GROUP_SIZE}`,
        [tenantId, since, after, [...leaveAlone]]
      )
    ).rows;
    if (group.length === 0) return counts;
    for (const event of group) {
      if (!keepGoing()) return counts;
      if (leaveAlone.has(event.instructor_id)) continue;
      try {
        await clean(event);
      } catch (error) {
        counts.failed += 1;
        if (googleSaysNotNow(error)) leaveAlone.add(event.instructor_id);
      }
      await pause(BETWEEN_EVENTS_MS);
    }
    if (group.length < GROUP_SIZE) return counts;
    after = group[group.length - 1].id;
    await pause(BETWEEN_GROUPS_MS);
  }
}

/** Every school, one after the other. Counts go to the log, never a name, an address or what Google answered. */
export async function takeDetailsOutEverywhere(pause: Pause = pauseFor, keepGoing: () => boolean = () => true): Promise<void> {
  const tenants = await query('SELECT id FROM tenants ORDER BY id', []);
  for (const { id: tenantId } of tenants.rows as Array<{ id: string }>) {
    if (!keepGoing()) return;
    try {
      const counts = await takeDetailsOutOfOldEvents(tenantId, pause, keepGoing);
      if (counts.cleaned + counts.failed > 0) logger.info('Details taken out of old calendar events', { tenantId, ...counts });
    } catch (error) {
      logger.warn('Old calendar events of a school were not finished, the next run goes on', {
        tenantId,
        error: error instanceof Error ? error.name : 'Unknown error',
      });
    }
  }
}
