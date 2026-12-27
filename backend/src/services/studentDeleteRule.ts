/**
 * Whether a student can be deleted (docs/ARCHITECTURE.md §66, §126): only one
 * with no history at all. This is the one place that says what history is:
 * studentService.deleteStudent refuses by it, under its locks, and the "…"
 * menu offers Delete by it. A new table with records of a student goes here.
 */
import type { Queryable } from './balanceService';

export interface DeleteBlocker {
  kind: string;
  count: number;
}

/** The enrollments looked at. $1: the school, $2: the students. */
const THEIR_ENROLLMENTS = 'enrollments e WHERE e.tenant_id = $1 AND e.student_id = ANY($2::uuid[])';
const enrollmentsThat = (condition: string) =>
  `SELECT e.student_id, count(*) AS n FROM ${THEIR_ENROLLMENTS} AND ${condition} GROUP BY 1`;
const underAnEnrollment = (table: string, more = '') =>
  `SELECT e.student_id, count(*) AS n FROM ${table} x JOIN enrollments e ON e.id = x.enrollment_id
   WHERE e.tenant_id = $1 AND e.student_id = ANY($2::uuid[]) ${more} GROUP BY 1`;
const onTheStudent = (table: string, column = 'student_id') =>
  `SELECT x.${column}, count(*) AS n FROM ${table} x
   WHERE x.tenant_id = $1 AND x.${column} = ANY($2::uuid[]) GROUP BY 1`;

/** In the order the refusal names them. */
const HISTORY: Record<string, string> = {
  completed_enrollments: enrollmentsThat('e.completed IS TRUE'),
  withdrawn_enrollments: enrollmentsThat("e.completed IS NOT TRUE AND e.status = 'withdrawn'"),
  other_enrollments: enrollmentsThat(`e.completed IS NOT TRUE AND e.status <> 'withdrawn'
    AND (
      e.status <> 'active'
      OR e.completed_at IS NOT NULL
      OR e.completion_hash IS NOT NULL
      OR e.ledger_txid IS NOT NULL
      OR e.reopened_at IS NOT NULL
      OR e.withdrawn_at IS NOT NULL
      OR e.external_de_completed IS TRUE
      OR COALESCE(e.manual_completed_hours, 0) <> 0
      OR e.payment_arrangement_set_at IS NOT NULL
      OR e.close_out_id IS NOT NULL
    )`),
  lessons: underAnEnrollment('lessons'),
  payments: underAnEnrollment('payments'),
  write_offs: underAnEnrollment('balance_write_offs', 'AND x.tenant_id = $1'),
  certificates: underAnEnrollment('certificates'),
  attendance: underAnEnrollment('de_attendance'),
  cohort: underAnEnrollment('de_cohort_enrollments'),
  // Removed ones too (§123).
  other_school_hours: underAnEnrollment('other_school_hours', 'AND x.tenant_id = $1'),
  // By the student or by their enrollment, each fee once.
  fee_flags: `SELECT t.student_id, count(*) AS n FROM (
      SELECT x.id, x.student_id FROM fee_flags x WHERE x.tenant_id = $1 AND x.student_id = ANY($2::uuid[])
      UNION
      SELECT x.id, e.student_id FROM fee_flags x JOIN enrollments e ON e.id = x.enrollment_id
      WHERE x.tenant_id = $1 AND e.tenant_id = $1 AND e.student_id = ANY($2::uuid[])
    ) t GROUP BY 1`,
  invoices: onTheStudent('invoices'),
  payment_plans: onTheStudent('payment_plans'),
  lesson_invites: onTheStudent('lesson_invites'),
  follow_ups: onTheStudent('follow_ups'),
  recurring_patterns: onTheStudent('recurring_lesson_patterns'),
  converted_lead: onTheStudent('leads', 'converted_to_student_id'),
  close_outs: onTheStudent('student_close_outs'),
  archive_history: `SELECT s.id, 1 AS n FROM students s
    WHERE s.tenant_id = $1 AND s.id = ANY($2::uuid[])
      AND (s.archived_at IS NOT NULL OR s.archive_hash IS NOT NULL
           OR s.archive_held IS TRUE OR s.archive_held_at IS NOT NULL)`,
};
const KINDS = Object.keys(HISTORY);

const HISTORY_SQL = KINDS.map((kind) => `SELECT '${kind}' AS kind, h.* FROM (${HISTORY[kind]}) AS h (student_id, n)`).join('\nUNION ALL\n');

/**
 * What must be kept of each of these students, in one query however many they
 * are. A student with nothing isn't in the answer: that is one who can be
 * deleted, if they are this school's at all.
 */
export async function loadDeleteBlockers(db: Queryable, tenantId: string, studentIds: string[]): Promise<Map<string, DeleteBlocker[]>> {
  const blockers = new Map<string, DeleteBlocker[]>();
  if (studentIds.length === 0) return blockers;
  const { rows } = await db.query(HISTORY_SQL, [tenantId, studentIds]);
  for (const { student_id: id, kind, n } of rows as { student_id: string; kind: string; n: string | number }[]) {
    const theirs = blockers.get(id) ?? [];
    theirs.push({ kind, count: Number(n) });
    blockers.set(id, theirs);
  }
  for (const theirs of blockers.values()) theirs.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind));
  return blockers;
}
