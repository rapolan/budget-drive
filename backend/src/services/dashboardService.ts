/**
 * Dashboard Service
 *
 * First dedicated backend aggregation service for Dashboard-shaped queries
 * that can't be answered purely by filtering already-fetched REST lists
 * client-side (e.g. because they depend on a join the frontend hasn't
 * fetched, like notification dismissal state).
 */

import { query } from '../config/database';
import { createLogger } from '../utils/logger';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone, zonedWallClockToUtc, tenantToday, daysBetweenTenantDates } from '../utils/tenantTime';

const logger = createLogger('DashboardService');

export interface NoShowAlert {
  studentId: string;
  studentName: string;
  noShowDate: string;
  notificationId: string;
}

export interface LicenseExpiryAlert {
  instructorId: string;
  instructorName: string;
  expirationDate: string;
  daysUntilExpiry: number; // negative if already expired
  severity: 'warning' | 'danger';
}

export interface ReviewQueueLesson {
  id: string;
  studentId: string;
  studentName: string;
  instructorId: string;
  instructorName: string;
  date: string;
  startTime: string;
  endTime: string;
}

export interface ReviewQueueDay {
  date: string;
  lessons: ReviewQueueLesson[];
  overdue: boolean;
}

/**
 * Students with a no-show lesson that still has an active (undismissed)
 * follow_up_due notification. The join to notifications IS the "still
 * active" check - dismissal (manual or via a new booking) is the sole
 * clearing mechanism, there is no separate time-decay window.
 */
export const getStudentsWithActiveNoShowAlert = async (
  tenantId: string,
  /** Only this student's. */
  studentId?: string
): Promise<NoShowAlert[]> => {
  logger.debug('Fetching students with active no-show alerts', { tenantId });

  const result = await query(
    `SELECT DISTINCT ON (e.student_id)
       e.student_id AS "studentId",
       s.full_name AS "studentName",
       l.date AS "noShowDate",
       n.id AS "notificationId"
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id
     JOIN students s ON s.id = e.student_id AND s.tenant_id = l.tenant_id
     JOIN notifications n ON n.tenant_id = l.tenant_id
       AND n.related_entity_type = 'student'
       AND n.related_entity_id = e.student_id
       AND n.type = 'follow_up_due'
       AND n.is_read = false
     WHERE l.tenant_id = $1 AND l.status = 'no_show' ${studentId ? 'AND e.student_id = $2' : ''}
     ORDER BY e.student_id, l.date DESC`,
    studentId ? [tenantId, studentId] : [tenantId]
  );

  return result.rows;
};

interface LessonsToMark {
  /** Oldest first. */
  waiting: { lesson: ReviewQueueLesson; endInstant: Date }[];
  /** When the next of today's lessons ends and has to be marked too (HH:MM:SS), or null. */
  nextEnd: string | null;
}

/**
 * THE lessons somebody still has to mark: 'scheduled', and their end time has
 * passed on the school's clock, so also one of today as soon as it is over.
 * The Review Queue and the Students page (docs/ARCHITECTURE.md §104, §108)
 * both ask here, so they can't name different lessons. "Has this lesson
 * ended" is inherently tenant-timezone-aware math (Constraint C) - resolved
 * via zonedWallClockToUtc, never client-side.
 */
export const loadLessonsToMark = async (
  tenantId: string,
  timezone: string,
  { instructorId, studentId }: { instructorId?: string; studentId?: string } = {}
): Promise<LessonsToMark> => {
  const now = new Date();
  const today = tenantToday(timezone, now);
  const params: string[] = [tenantId, today];
  const instructorFilter = instructorId ? `AND l.instructor_id = $${params.push(instructorId)}` : '';
  const studentFilter = studentId ? `AND e.student_id = $${params.push(studentId)}` : '';

  const { rows } = await query(
    `SELECT
       l.id,
       e.student_id AS "studentId",
       s.full_name AS "studentName",
       l.instructor_id AS "instructorId",
       i.full_name AS "instructorName",
       l.date,
       l.start_time AS "startTime",
       l.end_time AS "endTime"
     FROM lessons l
     JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
     JOIN students s ON s.id = e.student_id AND s.tenant_id = l.tenant_id
     JOIN instructors i ON i.id = l.instructor_id AND i.tenant_id = l.tenant_id
     WHERE l.tenant_id = $1 AND l.status = 'scheduled' AND l.date <= $2::date ${instructorFilter} ${studentFilter}
     ORDER BY l.date ASC, l.start_time ASC, l.id ASC`,
    params
  );

  const waiting: LessonsToMark['waiting'] = [];
  let nextEnd: string | null = null;
  for (const row of rows) {
    // row.date comes back from pg as a native Date object (the `date`
    // column type, no time component - UTC-midnight-safe) - same
    // normalization lessonService.ts's cancelLesson fee-window check uses.
    const date = row.date instanceof Date ? row.date.toISOString().split('T')[0] : row.date;
    const endInstant = zonedWallClockToUtc(date, row.endTime, timezone);
    if (endInstant < now) waiting.push({ lesson: { ...row, date }, endInstant });
    else if (date === today && (nextEnd === null || row.endTime < nextEnd)) nextEnd = row.endTime;
  }
  return { waiting, nextEnd };
};

/**
 * The lessons to mark (loadLessonsToMark), grouped by day,
 * most-overdue-day-first.
 *
 * A day group is `overdue: true` when its earliest still-scheduled lesson's
 * end time is more than 24 hours in the past.
 *
 * Accepts an optional `instructorId` to scope to a single instructor's own
 * lessons - nothing calls it with one yet, but the query is built to accept
 * it from day one so wiring an instructor's own account into this view
 * later is a controller-only change, mirroring
 * lessonController.getAllLessons's existing instructor-scoping branch.
 */
export const getLessonsNeedingReview = async (
  tenantId: string,
  instructorId?: string
): Promise<ReviewQueueDay[]> => {
  logger.debug('Fetching lessons needing review', { tenantId, instructorId });

  const settings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(settings?.timezone);

  const { waiting } = await loadLessonsToMark(tenantId, timezone, { instructorId });
  const now = new Date();
  const OVERDUE_THRESHOLD_MS = 24 * 60 * 60 * 1000;

  const byDate = new Map<string, { lessons: ReviewQueueLesson[]; earliestEndInstant: Date }>();
  for (const { lesson, endInstant } of waiting) {
    const existing = byDate.get(lesson.date);
    if (existing) {
      existing.lessons.push(lesson);
      if (endInstant < existing.earliestEndInstant) {
        existing.earliestEndInstant = endInstant;
      }
    } else {
      byDate.set(lesson.date, { lessons: [lesson], earliestEndInstant: endInstant });
    }
  }

  const days: ReviewQueueDay[] = Array.from(byDate.entries()).map(([date, { lessons, earliestEndInstant }]) => ({
    date,
    lessons,
    overdue: now.getTime() - earliestEndInstant.getTime() > OVERDUE_THRESHOLD_MS,
  }));

  days.sort((a, b) => a.date.localeCompare(b.date));

  return days;
}

// Matches instructorLicenseNotificationService's furthest pre-expiry
// reminder (180 days) - no point surfacing something further out than the
// escalation schedule itself would ever remind about.
const LICENSE_ALERT_WINDOW_DAYS = 180;
// Matches the existing "Permits Expiring" dashboard tile's own 30-day
// danger cutoff - the established convention for "urgent" on this dashboard.
const LICENSE_DANGER_WINDOW_DAYS = 30;

/**
 * Active instructors with a non-null license expiration inside the alert
 * window (already expired, or expiring within 180 days) - live-computed
 * from instructors.instructor_license_expiration + tenant "today" on every
 * call, the same pattern getLessonsNeedingReview uses (not a join against
 * persisted notification/dismissal state like the no-show alert - there is
 * no "dismiss" concept here, the alert simply stops appearing once the
 * expiration is updated to a comfortable future date).
 */
export const getInstructorsWithExpiringLicenses = async (tenantId: string): Promise<LicenseExpiryAlert[]> => {
  logger.debug('Fetching instructors with expiring licenses', { tenantId });

  const settings = await getTenantSettings(tenantId);
  const timezone = resolveTenantTimezone(settings?.timezone);
  const todayStr = tenantToday(timezone);

  const result = await query(
    `SELECT id, full_name, instructor_license_expiration
     FROM instructors
     WHERE tenant_id = $1 AND status = 'active' AND instructor_license_expiration IS NOT NULL`,
    [tenantId]
  );

  const alerts: LicenseExpiryAlert[] = result.rows
    .map((row) => {
      // Same DATE-column normalization as loadLessonsToMark above -
      // pg returns a native Date object for a `date`-typed column, no time
      // component, UTC-midnight-safe.
      const expirationDate = row.instructor_license_expiration instanceof Date
        ? row.instructor_license_expiration.toISOString().split('T')[0]
        : String(row.instructor_license_expiration).split('T')[0];

      const daysUntilExpiry = daysBetweenTenantDates(todayStr, expirationDate);

      return {
        instructorId: row.id,
        instructorName: row.full_name,
        expirationDate,
        daysUntilExpiry,
        severity: (daysUntilExpiry <= LICENSE_DANGER_WINDOW_DAYS ? 'danger' : 'warning') as 'warning' | 'danger',
      };
    })
    .filter((alert) => alert.daysUntilExpiry <= LICENSE_ALERT_WINDOW_DAYS)
    .sort((a, b) => a.daysUntilExpiry - b.daysUntilExpiry);

  return alerts;
};

export interface GettingStartedCounts {
  instructorCount: number;
  vehicleCount: number;
  studentCount: number;
  lessonCount: number;
}

/**
 * Four cheap scalar counts backing the Dashboard's getting-started
 * checklist - deliberately NOT the studentsApi.getAll(1,1000)-then-
 * .length pattern already used elsewhere on the Dashboard for other
 * stats, since that would mean fetching up to 1000 full rows from four
 * tables just to read four numbers, every time the checklist is
 * visible. A pure COUNT(*) is the textbook case this service's own
 * aggregation-endpoint precedent exists for. Every item's "done" state
 * is derived live from these counts on every render - nothing about
 * done-ness is ever persisted, so the checklist can never drift from
 * what's actually true.
 */
export const getGettingStartedCounts = async (tenantId: string): Promise<GettingStartedCounts> => {
  const result = await query(
    `SELECT
       (SELECT COUNT(*) FROM instructors WHERE tenant_id = $1) AS instructor_count,
       (SELECT COUNT(*) FROM vehicles WHERE tenant_id = $1) AS vehicle_count,
       (SELECT COUNT(*) FROM students WHERE tenant_id = $1) AS student_count,
       (SELECT COUNT(*) FROM lessons WHERE tenant_id = $1) AS lesson_count`,
    [tenantId]
  );
  const row = result.rows[0];
  return {
    instructorCount: parseInt(row.instructor_count, 10),
    vehicleCount: parseInt(row.vehicle_count, 10),
    studentCount: parseInt(row.student_count, 10),
    lessonCount: parseInt(row.lesson_count, 10),
  };
};
