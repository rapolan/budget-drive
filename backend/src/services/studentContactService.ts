/**
 * "Mark as contacted" (docs/ARCHITECTURE.md §108): the office spoke to a
 * student. One press saves the contact and closes the student's no-show
 * alerts, in one transaction.
 */

import { createLogger } from '../utils/logger';
import { withTransaction } from './bookingLocks';
import { holdStudent, settleExtraLessons } from './extraLessons';
import { dismissNoShowNotificationsForStudent } from './notificationService';
import { whenToCall } from './studentOverviewService';
import { updateStudent } from './studentService';

const logger = createLogger('StudentContactService');

/**
 * Answers whether the student is still to call (an expired permit), and if
 * not, when again. null: it is saved, but that couldn't be worked out.
 */
export async function markContacted(tenantId: string, studentId: string, userId?: string): ReturnType<typeof whenToCall> {
  await withTransaction(async (db) => {
    await holdStudent(db, tenantId, studentId);
    // A student of another school: 404, before any alert is touched.
    await updateStudent(studentId, tenantId, { lastContactedAt: new Date() }, userId, db);
    await dismissNoShowNotificationsForStudent(tenantId, studentId, db);
    await settleExtraLessons(db, tenantId, studentId, userId);
  });
  try {
    return await whenToCall(tenantId, studentId);
  } catch (error) {
    // It is saved: a failure here must not say that it isn't.
    logger.warn('Contact saved, but not when to call again', { tenantId, studentId, error: error instanceof Error ? error.message : 'Unknown error' });
    return null;
  }
}
