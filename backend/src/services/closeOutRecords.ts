/**
 * Read helpers for close-out records (docs/ARCHITECTURE.md §67). Kept apart
 * from closeOutService so studentService can attach a student's close-out
 * without importing the whole close-out flow (which itself uses
 * studentService's archive seal).
 */

import { query } from '../config/database';
import { StudentCloseOutSummary } from '../types';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone, tenantLocalDateSql } from '../utils/tenantTime';

/**
 * Each student's most recent close-out - only for students with no active
 * enrollment now (a student closed out and later re-enrolled is no longer
 * "closed out"). Tenant-scoped on every table. One query for the whole
 * list, not N+1.
 */
export async function getLatestCloseOutsBatch(
  tenantId: string,
  studentIds: string[],
  knownTimezone?: string
): Promise<Map<string, StudentCloseOutSummary>> {
  const map = new Map<string, StudentCloseOutSummary>();
  if (studentIds.length === 0) return map;

  const timezone = knownTimezone ?? resolveTenantTimezone((await getTenantSettings(tenantId))?.timezone);
  const result = await query(
    `SELECT DISTINCT ON (c.student_id)
            c.id, c.student_id, c.reason_code, c.note,
            ${tenantLocalDateSql('c.created_at', 3)} AS closed_on_date,
            u.full_name AS closed_by_name,
            c.lessons_cancelled, c.amount_written_off, c.amount_kept_owed, c.archived
     FROM student_close_outs c
     LEFT JOIN users u ON u.id = c.created_by
     WHERE c.tenant_id = $1 AND c.student_id = ANY($2::uuid[])
       AND NOT EXISTS (
         SELECT 1 FROM enrollments e
         WHERE e.tenant_id = $1 AND e.student_id = c.student_id AND e.status = 'active'
       )
     ORDER BY c.student_id, c.created_at DESC`,
    [tenantId, studentIds, timezone]
  );

  for (const row of result.rows) {
    map.set(row.student_id, {
      id: row.id,
      reasonCode: row.reason_code,
      note: row.note,
      closedOnDate: row.closed_on_date,
      closedByName: row.closed_by_name,
      lessonsCancelled: Number(row.lessons_cancelled),
      amountWrittenOff: Number(row.amount_written_off),
      amountKeptOwed: Number(row.amount_kept_owed),
      archived: row.archived === true,
    });
  }
  return map;
}
