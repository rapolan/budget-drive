/**
 * Read helpers for drop records (docs/ARCHITECTURE.md §67). "Drop student"
 * is the user-facing name; internally it is still a "close-out" (the
 * /close-out API paths and the student_close_outs table). Kept apart from
 * closeOutService so studentService can attach a student's drop without
 * importing the whole drop flow.
 */

import { query } from '../config/database';
import { StudentCloseOutSummary, StudentLifecycleStatus } from '../types';
import type { Queryable } from './balanceService';
import { EXTRA_IS_BOOKED_WRITE_OFF, EXTRA_IS_RUNNING_DROP } from './extraLessons';
import { getTenantSettings } from './tenantService';
import { resolveTenantTimezone, tenantLocalDateSql } from '../utils/tenantTime';

/** The facts the drop / write-off / status rules need, per student. */
export interface CloseOutAvailabilityFacts {
  archived: boolean;
  // Any enrollment with status 'active'.
  hasActive: boolean;
  // Any enrollment withdrawn and not completed (a plain Withdraw, before
  // Drop student existed, can still be dropped once).
  hasOpenWithdrawn: boolean;
  // Any student_close_outs row for this student.
  hasCloseOut: boolean;
  // Any completed enrollment.
  hasCompleted: boolean;
  // Any payment (any status) or write-off on record - read only where the
  // facts came from closeOutFactsColumnsSql (the Balance box's "money
  // history"); not part of any rule above.
  hasMoneyRecords?: boolean;
  // Extra lessons after finishing (§135) are going on (also hasActive), another
  // program is active as well, and an extra lesson is still on the calendar.
  hasExtraRunning?: boolean;
  hasOtherActive?: boolean;
  hasExtraBooked?: boolean;
}

/**
 * THE drop availability rule (docs/ARCHITECTURE.md §67): null when Drop
 * student can run, otherwise the reason it can't. closeOutService uses it to
 * refuse, and the student list/detail use it to decide whether to offer the
 * action at all - one rule, so the button is never shown for a student the
 * server would refuse.
 */
export function closeOutUnavailableReasonFor(facts: CloseOutAvailabilityFacts): string | null {
  if (facts.archived) {
    return 'This student is archived. Restore them from the Archive first.';
  }
  if (facts.hasExtraRunning) return EXTRA_IS_RUNNING_DROP;
  const hasLegacyWithdrawn = !facts.hasCloseOut && facts.hasOpenWithdrawn;
  if (!facts.hasActive && !hasLegacyWithdrawn) {
    // A drop from before the program was reopened and completed no longer counts.
    return facts.hasCloseOut && facts.hasOpenWithdrawn
      ? 'This student is already dropped.'
      : 'This student has no active enrollment to drop. A student who finished can be archived instead.';
  }
  return null;
}

/**
 * THE student status shown on chips and used by the Students list filter:
 * archived, else active (any active enrollment), else dropped (a withdrawn,
 * not-completed enrollment), else completed (a completed enrollment), else
 * active (a new student with no enrollment yet). studentLifecycleSql is the
 * same rule in SQL - dropBalanceRealDb.integration.test.ts ("lifecycle
 * filter") proves they agree on every status.
 */
export function studentLifecycleFor(facts: Omit<CloseOutAvailabilityFacts, 'hasCloseOut' | 'hasMoneyRecords'>): StudentLifecycleStatus {
  if (facts.archived) return 'archived';
  if (facts.hasActive) return 'active';
  if (facts.hasOpenWithdrawn) return 'dropped';
  if (facts.hasCompleted) return 'completed';
  return 'active';
}

/**
 * THE standalone write-off rule (POST /students/:id/write-off): any student
 * who is not active - Dropped or Completed - and not archived. Extra lessons
 * (§135) don't count as active here once none is on the calendar: writing the
 * rest off is one of the ways they end. Whether
 * anything is owed is checked separately against the live balance.
 */
export function writeOffUnavailableReasonFor(facts: CloseOutAvailabilityFacts): string | null {
  if (facts.archived) {
    return 'This student is archived. Restore them from the Archive first.';
  }
  const status = studentLifecycleFor(facts.hasExtraRunning ? { ...facts, hasActive: facts.hasOtherActive === true } : facts);
  if (facts.hasExtraBooked && status === 'completed') return EXTRA_IS_BOOKED_WRITE_OFF;
  if (status !== 'dropped' && status !== 'completed') {
    return "Only a dropped or completed student's balance can be written off.";
  }
  return null;
}

/**
 * Extra columns for a `FROM students <alias>` SELECT that carry the facts
 * with the student row itself - no extra query, for a list or a single
 * record. Every subquery is tenant-scoped through the student row (which
 * the caller's WHERE already filters by tenant_id). Read them back with
 * takeCloseOutFacts.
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
               WHERE cof_c.tenant_id = ${alias}.tenant_id AND cof_c.student_id = ${alias}.id) AS close_out_fact_has_close_out,
       EXISTS (SELECT 1 FROM enrollments cof_e
               WHERE cof_e.tenant_id = ${alias}.tenant_id AND cof_e.student_id = ${alias}.id
                 AND cof_e.completed IS TRUE) AS close_out_fact_has_completed,
       (EXISTS (SELECT 1 FROM payments cof_p
                JOIN enrollments cof_e ON cof_e.id = cof_p.enrollment_id AND cof_e.tenant_id = cof_p.tenant_id
                WHERE cof_p.tenant_id = ${alias}.tenant_id AND cof_e.student_id = ${alias}.id)
        OR EXISTS (SELECT 1 FROM balance_write_offs cof_w
                   JOIN enrollments cof_e ON cof_e.id = cof_w.enrollment_id AND cof_e.tenant_id = cof_w.tenant_id
                   WHERE cof_w.tenant_id = ${alias}.tenant_id AND cof_e.student_id = ${alias}.id)
       ) AS close_out_fact_has_money_records,
       EXISTS (SELECT 1 FROM enrollments cof_e
               WHERE cof_e.tenant_id = ${alias}.tenant_id AND cof_e.student_id = ${alias}.id
                 AND cof_e.status = 'active' AND cof_e.is_extra) AS close_out_fact_has_extra_running,
       EXISTS (SELECT 1 FROM enrollments cof_e
               WHERE cof_e.tenant_id = ${alias}.tenant_id AND cof_e.student_id = ${alias}.id
                 AND cof_e.status = 'active' AND NOT cof_e.is_extra) AS close_out_fact_has_other_active,
       EXISTS (SELECT 1 FROM lessons cof_l
               JOIN enrollments cof_e ON cof_e.id = cof_l.enrollment_id AND cof_e.tenant_id = cof_l.tenant_id
               WHERE cof_l.tenant_id = ${alias}.tenant_id AND cof_e.student_id = ${alias}.id
                 AND cof_e.is_extra AND cof_l.status = 'scheduled') AS close_out_fact_has_extra_booked`;
}

/**
 * studentLifecycleFor as one SQL expression over a `students <alias>` row,
 * for filtering and counting the Students list in the database (so the
 * pages and totals are right, not filtered one page at a time).
 */
export function studentLifecycleSql(alias = 's'): string {
  return `CASE
    WHEN ${alias}.archived_at IS NOT NULL THEN 'archived'
    WHEN EXISTS (SELECT 1 FROM enrollments lc_e
                 WHERE lc_e.tenant_id = ${alias}.tenant_id AND lc_e.student_id = ${alias}.id
                   AND lc_e.status = 'active') THEN 'active'
    WHEN EXISTS (SELECT 1 FROM enrollments lc_e
                 WHERE lc_e.tenant_id = ${alias}.tenant_id AND lc_e.student_id = ${alias}.id
                   AND lc_e.status = 'withdrawn' AND lc_e.completed IS NOT TRUE) THEN 'dropped'
    WHEN EXISTS (SELECT 1 FROM enrollments lc_e
                 WHERE lc_e.tenant_id = ${alias}.tenant_id AND lc_e.student_id = ${alias}.id
                   AND lc_e.completed IS TRUE) THEN 'completed'
    ELSE 'active'
  END`;
}

/** The same facts from a raw (snake_case) row that selected those columns. */
export function closeOutFactsFromRow(row: Record<string, unknown>, archived: boolean): CloseOutAvailabilityFacts {
  return {
    archived,
    hasActive: row.close_out_fact_has_active === true,
    hasOpenWithdrawn: row.close_out_fact_has_open_withdrawn === true,
    hasCloseOut: row.close_out_fact_has_close_out === true,
    hasCompleted: row.close_out_fact_has_completed === true,
    hasMoneyRecords: row.close_out_fact_has_money_records === true,
    hasExtraRunning: row.close_out_fact_has_extra_running === true,
    hasOtherActive: row.close_out_fact_has_other_active === true,
    hasExtraBooked: row.close_out_fact_has_extra_booked === true,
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
    hasCompleted: row.closeOutFactHasCompleted === true,
    hasMoneyRecords: row.closeOutFactHasMoneyRecords === true,
    hasExtraRunning: row.closeOutFactHasExtraRunning === true,
    hasOtherActive: row.closeOutFactHasOtherActive === true,
    hasExtraBooked: row.closeOutFactHasExtraBooked === true,
  };
  delete row.closeOutFactHasActive;
  delete row.closeOutFactHasOpenWithdrawn;
  delete row.closeOutFactHasCloseOut;
  delete row.closeOutFactHasCompleted;
  delete row.closeOutFactHasMoneyRecords;
  delete row.closeOutFactHasExtraRunning;
  delete row.closeOutFactHasOtherActive;
  delete row.closeOutFactHasExtraBooked;
  return facts;
}

/** The three facts about extra lessons, for who has one student's programs already (raw rows with `is_extra`). */
export async function extraFactsOf(
  db: Queryable,
  tenantId: string,
  enrollments: Record<string, unknown>[]
): Promise<Pick<CloseOutAvailabilityFacts, 'hasExtraRunning' | 'hasOtherActive' | 'hasExtraBooked'>> {
  const active = enrollments.filter((e) => e.status === 'active');
  const running = active.find((e) => e.is_extra === true);
  if (!running) return {};
  const booked = await db.query(`SELECT 1 FROM lessons WHERE enrollment_id = $1 AND tenant_id = $2 AND status = 'scheduled' LIMIT 1`, [running.id, tenantId]);
  return { hasExtraRunning: true, hasOtherActive: active.length > 1, hasExtraBooked: booked.rows.length > 0 };
}

/**
 * Each student's most recent drop - only for students with no active
 * enrollment now (a student dropped and later re-enrolled is no longer
 * "dropped") and with one that is withdrawn (a program that was reopened and
 * then completed isn't, though its drop record stays). Tenant-scoped on every table. One query for the whole list,
 * not N+1.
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
       AND EXISTS (
         SELECT 1 FROM enrollments e
         WHERE e.tenant_id = $1 AND e.student_id = c.student_id AND e.status = 'withdrawn' AND e.completed IS NOT TRUE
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
