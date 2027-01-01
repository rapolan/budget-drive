/**
 * For how long an instructor has who to call and where to pick up
 * (docs/ARCHITECTURE.md §28): for a student by their last lesson together
 * (services/instructorStudents.ts), for a calendar event by its own lesson
 * (§93). One number for both.
 */

import { addTenantDays } from './tenantTime';

/** Counted in whole days of the school, both ends in: 90 days ago still has contact, 91 hasn't. */
export const CONTACT_DAYS = 90;

/** The last calendar day (YYYY-MM-DD) that no longer has contact is the one before this. */
export const contactSince = (today: string, timezone: string): string => addTenantDays(today, -CONTACT_DAYS, timezone);

/** Does the event of this lesson carry the student's contact, pickup address and the office's note? */
export const eventHasDetails = (lesson: { status: string; date: string }, today: string, timezone: string): boolean =>
  (lesson.status === 'scheduled' || lesson.status === 'completed') && lesson.date >= contactSince(today, timezone);
