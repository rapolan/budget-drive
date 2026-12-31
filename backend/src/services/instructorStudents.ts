/**
 * THE rule for whose students an instructor sees (docs/ARCHITECTURE.md §28),
 * used by every answer to an instructor. By the lessons they teach, never by
 * enrollments.assigned_instructor_id, which no screen sets.
 *
 * "Last lesson" is this instructor's latest completed driving lesson with the
 * student, whichever program it was in. Days are the school's own.
 *
 *   now   an active driving program, and a lesson booked with them (also one
 *         that is over and not marked yet) or a last lesson at most
 *         CONTACT_DAYS ago.
 *   past  not `now`, and a last lesson at most PAST_DAYS ago.
 *   null  no longer theirs: on no list, and the page is refused.
 *
 * Who to call, the pickup address and the permit come with `now`, and with
 * `past` only while the last lesson is at most CONTACT_DAYS ago.
 */

import { query } from '../config/database';
import type { Student } from '../types';
import { countsAsDrivingSql } from '../utils/drivingLessons';
import { addTenantDays, resolveTenantTimezone, tenantToday } from '../utils/tenantTime';
import { getStudentsForOverview } from './studentService';
import { getTenantSettings } from './tenantService';

/** Counted in whole days, both ends in: 90 days ago still has contact, 91 hasn't. */
export const CONTACT_DAYS = 90;
export const PAST_DAYS = 365;

export interface InstructorStanding {
  list: 'now' | 'past' | null;
  /** YYYY-MM-DD, or null when they have taught this student no driving lesson. */
  lastLesson: string | null;
  /** The last lesson is at most CONTACT_DAYS ago. */
  recent: boolean;
  /** May the instructor have the contact of this student, on a list or a page? */
  contact: boolean;
}

/** The rule itself, from facts. */
export function standingFor(
  facts: { active: boolean; booked: boolean; lastLesson: string | null },
  today: string,
  timezone: string
): InstructorStanding {
  const { lastLesson } = facts;
  const within = (days: number) => lastLesson !== null && lastLesson >= addTenantDays(today, -days, timezone);
  const recent = within(CONTACT_DAYS);
  const list = facts.active && (facts.booked || recent) ? 'now' : within(PAST_DAYS) ? 'past' : null;
  return { list, lastLesson, recent, contact: list === 'now' || (list === 'past' && recent) };
}

/**
 * Everyone this instructor taught or has a lesson booked with, by student id;
 * also those who are on no list any more. One query for all of them.
 * An instructor login that is not linked to an instructor has nobody.
 */
export async function getStandings(
  tenantId: string,
  instructorId: string | undefined,
  studentId?: string
): Promise<Map<string, InstructorStanding>> {
  if (!instructorId) return new Map();
  const { rows } = await query(
    `SELECT s.id,
            bool_or(l.status = 'scheduled') AS booked,
            (MAX(l.date) FILTER (WHERE l.status = 'completed' AND ${countsAsDrivingSql('l')}))::text AS last_lesson,
            s.archived_at IS NULL AND EXISTS (
              SELECT 1 FROM enrollments a
               WHERE a.tenant_id = s.tenant_id AND a.student_id = s.id AND a.program_type = 'driver_training' AND a.status = 'active'
            ) AS active
       FROM lessons l
       JOIN enrollments e ON e.id = l.enrollment_id AND e.tenant_id = l.tenant_id
       JOIN students s ON s.id = e.student_id AND s.tenant_id = l.tenant_id
      WHERE l.tenant_id = $1 AND l.instructor_id = $2 AND l.status IN ('scheduled', 'completed')
        AND ($3::uuid IS NULL OR s.id = $3)
      GROUP BY s.id`,
    [tenantId, instructorId, studentId ?? null]
  );
  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const today = tenantToday(timezone);
  return new Map(rows.map((row) => [row.id, standingFor({ active: row.active, booked: row.booked, lastLesson: row.last_lesson }, today, timezone)]));
}

/** One student. undefined: on none of this instructor's lists, so nothing about them may be sent. */
export async function getStandingOf(tenantId: string, instructorId: string | undefined, studentId: string): Promise<InstructorStanding | undefined> {
  const standing = (await getStandings(tenantId, instructorId, studentId)).get(studentId);
  return standing?.list ? standing : undefined;
}

/**
 * Does this lesson of theirs come with the student's contact? One to come
 * does, one they taught while the last lesson with that student is recent;
 * a cancelled lesson and a no-show don't.
 */
export const lessonHasContact = (status: string, standing: InstructorStanding | undefined): boolean =>
  status === 'scheduled' || (status === 'completed' && (standing?.recent ?? false));

/** Students (newest record first, as before) or Past students (newest last lesson first). */
export async function getStudentsOnList(
  tenantId: string,
  instructorId: string | undefined,
  list: 'now' | 'past'
): Promise<{ students: Student[]; standings: Map<string, InstructorStanding> }> {
  const standings = new Map([...(await getStandings(tenantId, instructorId))].filter(([, standing]) => standing.list === list));
  const students = await getStudentsForOverview(tenantId, { ids: [...standings.keys()] });
  const created = (s: Student) => new Date(s.createdAt).getTime();
  const lastLesson = (s: Student) => standings.get(s.id)?.lastLesson ?? '';
  students.sort((a, b) =>
    (list === 'past' && lastLesson(b).localeCompare(lastLesson(a))) || created(b) - created(a) || a.id.localeCompare(b.id));
  return { students, standings };
}
