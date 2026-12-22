/**
 * Instructor Departure
 *
 * When an instructor leaves - their instructor record is set to anything
 * but active (inactive, on leave, terminated, or Delete), their login at
 * the school is suspended or removed, or their role is changed from
 * instructor to another role (§95) - their calendars stop receiving
 * students' details at once (docs/ARCHITECTURE.md §93):
 *  - Google Calendar is disconnected (googleCalendarService.disconnect
 *    deletes the school's calendar from their Google account and the stored
 *    tokens);
 *  - their ICS feed address is revoked (it answers 404 from then on).
 *
 * Non-blocking and logged: the change that triggered it has already been
 * saved and never fails because of this. If it does fail, the sync still
 * never writes to a non-active instructor (getSyncableConnectionRow) and the
 * feed still refuses a non-active instructor (getInstructorByFeedToken).
 */

import { disconnect } from './googleCalendarService';
import { revokeFeedToken } from './calendarFeedService';
import { createLogger } from '../utils/logger';

const logger = createLogger('InstructorDeparture');

export type DepartureReason =
  | 'instructor_status'
  | 'instructor_deleted'
  | 'membership_status'
  | 'membership_removed'
  | 'role_changed';

async function closeCalendars(instructorId: string, tenantId: string, reason: DepartureReason): Promise<void> {
  try {
    await revokeFeedToken(instructorId, tenantId);
  } catch (error) {
    logger.warn('Failed to revoke the calendar feed of a departed instructor (non-blocking)', {
      tenantId,
      instructorId,
      reason,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
  try {
    await disconnect(instructorId, tenantId);
  } catch (error) {
    logger.warn('Failed to disconnect Google Calendar of a departed instructor (non-blocking)', {
      tenantId,
      instructorId,
      reason,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    return;
  }
  logger.info('Calendars closed for a departed instructor', { tenantId, instructorId, reason });
}

/** Fire-and-forget: never awaited on the request path, never throws. */
export function closeCalendarsForDepartedInstructor(
  instructorId: string,
  tenantId: string,
  reason: DepartureReason
): void {
  closeCalendars(instructorId, tenantId, reason).catch((error) => {
    logger.warn('Unexpected error closing a departed instructor\'s calendars (non-blocking)', {
      tenantId,
      instructorId,
      reason,
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  });
}
