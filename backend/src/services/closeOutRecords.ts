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

/** The facts the close-out availability rule needs, per student. */
export interface CloseOutAvailabilityFacts {
  archived: boolean;
  // Any enrollment with status 'active'.
  hasActive: boolean;
  // Any enrollment withdrawn and not completed (a plain Withdraw, before
  // Close out existed, can still be closed out once).
  hasOpenWithdrawn: boolean;
  // Any student_close_outs row for this student.
  hasCloseOut: boolean;
}

/**
 * THE close-out availability rule (docs/ARCHITECTURE.md §67): null when
 * Close out can run, otherwise the reason it can't. closeOutService uses it
 * to refuse, and the student list/detail use it to decide whether to offer
 * the action at all - one rule, so the button is never shown for a student
 * the server would refuse.
 */
export function closeOutUnavailableReasonFor(facts: CloseOutAvailabilityFacts): string | null {
  if (facts.archived) {
    return 'This student is archived. Restore them from the Archive first.';
  }
  const hasLegacyWithdrawn = !facts.hasCloseOut && facts.hasOpenWithdrawn;
  if (!facts.hasActive && !hasLegacyWithdrawn) {
    return facts.hasCloseOut
      ? 'This student is already closed out.'
      : 'This student has no active enrollment to close out. A student who finished can be archived instead.';
  }
  return null;
}

/**
 * THE standalone write-off rule (POST /students/:id/write-off): only a
 * closed-out student with no active enrollment, not archived. Whether
 * anything is owed is checked separately against the live balance.
 */
export function writeOffUnavailableReasonFor(facts: CloseOutAvailabilityFacts): string | null {
  if (facts.archived) {
    return 'This student is archived. Restore them from the Archive first.';
  }
  if (!facts.hasCloseOut || facts.hasActive) {
    return "Only a closed-out student's balance can be written off here.";
  }
  return null;
}

/**
 * Extra columns for a `FROM students <alias>` SELECT that carry the
 * availability facts with the student row itself - no extra query, for a
 * list or a single record. Every subquery is tenant-scoped through the
 * student row (which the caller's WHERE already filters by tenant_id).
 * Read them back with takeCloseOutFacts.
 */
export function closeOutFactsColumnsSql(alias = 's'): string {
  return `,
       EXISTS (SELECT 1 FROM enrollments cof_e
               WHERE cof_e.tenant_id = ${alias}.tenant_id AND cof_e.student_id = ${alias}.id
                 AND cof_e.status = 'active') AS close_out_fact_has_active,
       EXISTS (SELECT 1 FROM enrollments cof_e
               WHERE cof_e.tenant_id = ${alias}.tenant_id AND cof_e.student_id = ${alias}.id
                 AND cof_e.status = 'withdrawn' AND cof_e.completed IS NOT TRUE) AS close_out_fact_has_open_withdrawn,
       EXISTS (SELECT 1 FROM student_close_outs cof_c
               WHERE cof_c.tenant_id = ${alias}.tenant_id AND cof_c.student_id = ${alias}.id) AS close_out_fact_has_close_out`;
}

/** The same facts from a raw (snake_case) row that selected those columns. */
export function closeOutFactsFromRow(row: Record<string, unknown>, archived: boolean): CloseOutAvailabilityFacts {
  return {
    archived,
    hasActive: row.close_out_fact_has_active === true,
    hasOpenWithdrawn: row.close_out_fact_has_open_withdrawn === true,
    hasCloseOut: row.close_out_fact_has_close_out === true,
  };
}

/**
 * Reads (and removes, so they never reach an API response) the columns
 * closeOutFactsColumnsSql added, from a keysToCamel'd student row.
 */
export function takeCloseOutFacts(student: object): CloseOutAvailabilityFacts {
  const row = student as Record<string, unknown>;
  const facts: CloseOutAvailabilityFacts = {
    archived: row.archivedAt !== null && row.archivedAt !== undefined,
    hasActive: row.closeOutFactHasActive === true,
    hasOpenWithdrawn: row.closeOutFactHasOpenWithdrawn === true,
    hasCloseOut: row.closeOutFactHasCloseOut === true,
  };
  delete row.closeOutFactHasActive;
  delete row.closeOutFactHasOpenWithdrawn;
  delete row.closeOutFactHasCloseOut;
  return facts;
}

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
