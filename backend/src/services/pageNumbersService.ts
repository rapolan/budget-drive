/**
 * The three numbers at the top of Students and of Lessons (docs/ARCHITECTURE.md
 * §132): always of today, this week and this month at the school, and of the
 * whole school, whatever the page has loaded. Read-only; no names and no money.
 * One query per kind of number, never one per student.
 */

import { query } from '../config/database';
import {
  resolveTenantTimezone,
  tenantLocalDateSql,
  tenantMonthBoundaries,
  tenantMonthSoFar,
  tenantToday,
  tenantWeekBoundaries,
} from '../utils/tenantTime';
import { isUpcomingSql } from '../utils/upcomingLessons';
import { studentLifecycleSql } from './closeOutRecords';
import { loadLessonsToMark } from './dashboardService';
import { getTenantSettings } from './tenantService';

const timezoneOf = async (tenantId: string) => resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);

/** `...LastMonth` is last month up to the same day (tenantMonthSoFar). */
export interface StudentNumbers {
  newThisMonth: number;
  newLastMonth: number;
  lessonBooked: number;
  finishedThisMonth: number;
  finishedLastMonth: number;
}

export async function getStudentNumbers(tenantId: string): Promise<StudentNumbers> {
  const timezone = await timezoneOf(tenantId);
  const now = new Date();
  const { thisMonth, lastMonth } = tenantMonthSoFar(timezone, now);
  const months = [thisMonth.start, thisMonth.end, lastMonth.start, lastMonth.end];
  // One of today that is over is no lesson still to come, as on the cards (§108).
  const { waiting } = await loadLessonsToMark(tenantId, timezone);

  const [added, booked, finished] = await Promise.all([
    query(
      `SELECT (COUNT(*) FILTER (WHERE day BETWEEN $3::date AND $4::date))::int AS this_month,
              (COUNT(*) FILTER (WHERE day BETWEEN $5::date AND $6::date))::int AS last_month
       FROM (SELECT (${tenantLocalDateSql('created_at', 2)})::date AS day FROM students WHERE tenant_id = $1) s`,
      [tenantId, timezone, ...months]
    ),
    query(
      `SELECT COUNT(*)::int AS n
       FROM students s
       WHERE s.tenant_id = $1 AND (${studentLifecycleSql('s')}) = 'active'
         AND s.id IN (SELECT e.student_id
                      FROM lessons l
                      JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
                      WHERE l.tenant_id = $1 AND ${isUpcomingSql('l', 2)} AND l.id <> ALL($3::uuid[]))`,
      [tenantId, tenantToday(timezone, now), waiting.map(({ lesson }) => lesson.id)]
    ),
    // One row per student, so two programs are one student. Who left a program
    // and has no active one is dropped (studentLifecycleSql), also once archived.
    query(
      `SELECT (COUNT(*) FILTER (WHERE this_month))::int AS this_month,
              (COUNT(*) FILTER (WHERE last_month))::int AS last_month
       FROM (SELECT BOOL_OR(done AND day BETWEEN $3::date AND $4::date) AS this_month,
                    BOOL_OR(done AND day BETWEEN $5::date AND $6::date) AS last_month
             FROM (SELECT student_id, status,
                          completed IS TRUE AND status <> 'withdrawn' AND NOT is_extra AS done,
                          status = 'withdrawn' AND completed IS NOT TRUE AS left_it,
                          (${tenantLocalDateSql('completed_at', 2)})::date AS day
                   FROM enrollments
                   WHERE tenant_id = $1) e
             GROUP BY student_id
             HAVING BOOL_OR(status = 'active') OR NOT BOOL_OR(left_it)) by_student`,
      [tenantId, timezone, ...months]
    ),
  ]);

  return {
    newThisMonth: added.rows[0].this_month,
    newLastMonth: added.rows[0].last_month,
    lessonBooked: booked.rows[0].n,
    finishedThisMonth: finished.rows[0].this_month,
    finishedLastMonth: finished.rows[0].last_month,
  };
}

export interface LessonNumbers {
  today: number;
  /** Sunday to Saturday, as the calendar. */
  thisWeek: number;
  doneThisMonth: number;
  /** From start and end, not from `duration`. */
  doneMinutesThisMonth: number;
}

/** `instructorId`: only that instructor's. One of another school finds nothing, as in searchLessons. */
export async function getLessonNumbers(tenantId: string, instructorId?: string): Promise<LessonNumbers> {
  const timezone = await timezoneOf(tenantId);
  const now = new Date();
  const today = tenantToday(timezone, now);
  const week = tenantWeekBoundaries(timezone, now);
  const month = tenantMonthBoundaries(timezone, now);

  const { rows } = await query(
    `SELECT (COUNT(*) FILTER (WHERE status <> 'cancelled' AND date = $2::date))::int AS today,
            (COUNT(*) FILTER (WHERE status <> 'cancelled' AND date BETWEEN $3::date AND $4::date))::int AS this_week,
            (COUNT(*) FILTER (WHERE status = 'completed' AND date BETWEEN $5::date AND $6::date))::int AS done,
            COALESCE(ROUND(SUM(EXTRACT(EPOCH FROM (end_time - start_time)) / 60)
                             FILTER (WHERE status = 'completed' AND date BETWEEN $5::date AND $6::date)), 0)::int AS done_minutes
     FROM lessons
     WHERE tenant_id = $1
       AND date BETWEEN LEAST($3::date, $5::date) AND GREATEST($4::date, $6::date)
       ${instructorId ? 'AND instructor_id = $7::uuid' : ''}`,
    [tenantId, today, week.start, week.end, month.start, month.end, ...(instructorId ? [instructorId] : [])]
  );
  const [counted] = rows;
  return {
    today: counted.today,
    thisWeek: counted.this_week,
    doneThisMonth: counted.done,
    doneMinutesThisMonth: counted.done_minutes,
  };
}
