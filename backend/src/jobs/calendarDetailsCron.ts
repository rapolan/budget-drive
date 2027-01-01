import cron, { ScheduledTask } from 'node-cron';
import { takeDetailsOutEverywhere } from '../services/calendarDetailsService';
import { createLogger } from '../utils/logger';

const logger = createLogger('CalendarDetailsCron');

let scheduledTask: ScheduledTask | null = null;
let running = false;

/**
 * Once a day: the student's details go out of events in instructors' Google
 * Calendars that may no longer have them (docs/ARCHITECTURE.md §93). Scheduled
 * as instructorLicenseCron: at a server time, and "today" is each school's own.
 * At 10:00 UTC it is night in the United States.
 */
export function startCalendarDetailsCron(): void {
  const schedule = process.env.CALENDAR_DETAILS_CRON_SCHEDULE || '0 10 * * *';
  const task = cron.schedule(schedule, async () => {
    // The first run can have much to do. The next one goes on where it is.
    if (running) return;
    running = true;
    try {
      await takeDetailsOutEverywhere(undefined, () => scheduledTask === task);
    } catch (error) {
      logger.error('Error while taking details out of old calendar events', error as Error);
    } finally {
      running = false;
    }
  });
  scheduledTask = task;
  logger.info('Calendar details cron job started', { schedule });
}

/** A run that is busy stops before its next event. */
export function stopCalendarDetailsCron(): void {
  scheduledTask?.stop();
  scheduledTask = null;
}
