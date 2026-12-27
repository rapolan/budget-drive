/**
 * Reading the hours from another school (docs/ARCHITECTURE.md §123). Apart from
 * otherSchoolHoursService, which adds and removes them: that one also updates
 * the calendar, whose events read these.
 */

import { query } from '../config/database';
import type { OtherSchoolHours } from '../types';
import { poolQueryable, type Queryable } from './balanceService';

/** The minutes that count, for each enrollment that has any. One query, whatever the number of enrollments. */
export const loadMinutesElsewhere = async (tenantId: string, enrollmentIds: string[]): Promise<Map<string, number>> => {
  if (enrollmentIds.length === 0) return new Map();
  const { rows } = await query(
    `SELECT enrollment_id, SUM(minutes) AS minutes
       FROM other_school_hours
      WHERE tenant_id = $1 AND enrollment_id = ANY($2::uuid[]) AND removed_at IS NULL
      GROUP BY enrollment_id`,
    [tenantId, enrollmentIds]
  );
  return new Map(rows.map((row) => [row.enrollment_id as string, Number(row.minutes)]));
};

/** Every entry of these enrollments, the removed ones too, in the order they were added. */
export const loadOtherSchoolHours = async (
  tenantId: string,
  enrollmentIds: string[],
  db: Queryable = poolQueryable
): Promise<Map<string, OtherSchoolHours[]>> => {
  const byEnrollment = new Map<string, OtherSchoolHours[]>();
  if (enrollmentIds.length === 0) return byEnrollment;
  const { rows } = await db.query(
    `SELECT h.id, h.enrollment_id, h.school_name, h.minutes, h.proof_date::text AS proof_date, h.proof_kind,
            h.added_at, a.full_name AS added_by_name, h.removed_at, r.full_name AS removed_by_name
       FROM other_school_hours h
       LEFT JOIN users a ON a.id = h.added_by
       LEFT JOIN users r ON r.id = h.removed_by
      WHERE h.tenant_id = $1 AND h.enrollment_id = ANY($2::uuid[])
      ORDER BY h.added_at, h.id`,
    [tenantId, enrollmentIds]
  );
  for (const row of rows) {
    const list = byEnrollment.get(row.enrollment_id) ?? [];
    list.push({
      id: row.id,
      schoolName: row.school_name,
      minutes: row.minutes,
      hours: row.minutes / 60,
      proofDate: row.proof_date,
      proofKind: row.proof_kind,
      addedAt: row.added_at,
      addedByName: row.added_by_name ?? null,
      removedAt: row.removed_at,
      removedByName: row.removed_by_name ?? null,
    });
    byEnrollment.set(row.enrollment_id, list);
  }
  return byEnrollment;
};

export const minutesThatCount = (entries: OtherSchoolHours[] = []): number =>
  entries.reduce((sum, entry) => sum + (entry.removedAt ? 0 : entry.minutes), 0);

/** A school's name as the database compares it (other_school_hours_no_copies): capitals and spaces make no difference. */
export const sameSchool = (schoolName: string): string => schoolName.replace(/\s+/g, '').toLowerCase();
