/**
 * Extra lessons (docs/ARCHITECTURE.md §135): a student who finished behind the
 * wheel books one or more lessons later on. They get a program of their own
 * (`enrollments.is_extra`) beside the finished one, which is never touched. The
 * booking makes it, in its own transaction; it has no required hours and no
 * certificate; and it is the only program the app ends by itself.
 *
 * settleExtraLessons is the one place that ends it or lets it run again. Call it
 * at the end of every transaction that changes a lesson, a payment, a fee, a
 * write-off or a no-show follow-up.
 */

import { AppError } from '../middleware/errorHandler';
import type { Enrollment, ExtraLessons, LessonBooking } from '../types';
import { keysToCamel } from '../utils/caseConversion';
import { resolveTenantTimezone, tenantToday } from '../utils/tenantTime';
import { recordAudit } from './auditService';
import { loadEnrollmentBalances, poolQueryable, studentMoney, type Queryable } from './balanceService';
import { getTenantSettings } from './tenantService';

export const EXTRA_HAS_NO_CERTIFICATE = 'These are extra lessons. The certificate belongs to the finished program.';
export const EXTRA_ENDS_ITSELF = "These are extra lessons: they end by themselves when every lesson is marked and paid. To stop them, cancel the lessons.";
export const EXTRA_HAS_NO_HOURS = "These are extra lessons, so there are no hours to fill in. The finished program stays as it is.";
export const EXTRA_IS_OVER = 'These extra lessons are over. Book a new extra lesson instead of reopening them.';
export const EXTRA_IS_RUNNING_REOPEN = "This student has extra lessons now, so the finished program can't be reopened. Mark or cancel the extra lessons first.";
export const EXTRA_IS_RUNNING_ADD = "This student has extra lessons now. Mark or cancel the extra lessons before you add behind the wheel again.";
export const EXTRA_IS_RUNNING_ARCHIVE = "This student has extra lessons now, so they can't be archived yet. Mark or cancel the extra lessons first.";
export const EXTRA_IS_RUNNING_DROP = 'This student finished and has extra lessons now. Cancel the extra lessons instead of dropping the student.';
export const EXTRA_IS_BOOKED_WRITE_OFF = 'An extra lesson is still on the calendar. Mark it or cancel it first.';

/** 409 with this sentence when the program is one of extra lessons. */
export function refuseExtra(program: { isExtra?: boolean }, sentence: string): void {
  if (program.isExtra) throw new AppError(sentence, 409);
}

type ProgramFacts = Pick<Enrollment, 'id' | 'status' | 'completed' | 'completedAt' | 'programType' | 'isExtra'>;

/**
 * THE rule for what a new lesson of this student belongs to (§135): the program
 * that is going on, or extra lessons, or a sentence that says what to do first.
 * The booking form shows it before a time is picked, and the booking itself asks
 * again under the lock.
 */
export function lessonBookingFor(
  student: { firstName?: string | null; fullName?: string | null; archivedAt?: Date | string | null },
  programs: ProgramFacts[]
): LessonBooking {
  const name = student.firstName?.trim() || student.fullName || 'This student';
  const no = (reason: string): LessonBooking => ({ extra: false, enrollmentId: null, reason });
  if (student.archivedAt) return no(`${name} is archived. Restore them from the Archive first.`);

  const btw = programs.filter((p) => p.programType === 'driver_training');
  const active = btw.find((p) => p.status === 'active');
  if (active) return { extra: active.isExtra === true, enrollmentId: active.id, reason: null };

  const anyActive = programs.some((p) => p.status === 'active');
  const dropped = programs.some((p) => p.status === 'withdrawn' && !p.completed);
  if (!anyActive && dropped) return no(`${name} was dropped. Reopen the program first: on their page, under Programs.`);
  const own = btw.filter((p) => !p.isExtra);
  if (own.length === 0) return no(`${name} has no behind the wheel. Add behind the wheel first: on their page, under Programs.`);
  const day = (p: ProgramFacts) => (p.completedAt ? new Date(p.completedAt).getTime() : 0);
  const [finished] = own.filter((p) => p.status === 'completed' && p.completed).sort((a, b) => day(b) - day(a));
  if (finished) return { extra: true, enrollmentId: finished.id, reason: null };
  if (own.some((p) => p.status === 'withdrawn')) return no(`${name} was withdrawn from behind the wheel. Reopen it first: on their page, under Programs.`);
  return no(`${name}'s behind the wheel isn't active, so no lesson can be booked.`);
}

/** The extra program that is going on now, or null. */
export const extraLessonsOf = (programs: ProgramFacts[]): ExtraLessons | null => {
  const running = programs.find((p) => p.isExtra && p.status === 'active');
  return running ? { enrollmentId: running.id } : null;
};

/** Every program of these students, only what the two above look at. */
export async function loadProgramFacts(tenantId: string, studentIds: string[], db: Queryable = poolQueryable): Promise<Map<string, ProgramFacts[]>> {
  const byStudent = new Map<string, ProgramFacts[]>();
  if (studentIds.length === 0) return byStudent;
  const { rows } = await db.query(
    `SELECT id, student_id, status, completed, completed_at, program_type, is_extra FROM enrollments
      WHERE tenant_id = $1 AND student_id = ANY($2::uuid[])
      ORDER BY created_at, id`,
    [tenantId, studentIds]
  );
  for (const row of rows) {
    const { studentId, ...program } = keysToCamel(row) as ProgramFacts & { studentId: string };
    byStudent.set(studentId, [...(byStudent.get(studentId) ?? []), program]);
  }
  return byStudent;
}

const studentRow = async (db: Queryable, tenantId: string, studentId: string, lock = '') =>
  (await db.query(`SELECT id, first_name, full_name, archived_at FROM students WHERE id = $1 AND tenant_id = $2 ${lock}`, [studentId, tenantId])).rows[0] as
    | { id: string; first_name: string | null; full_name: string | null; archived_at: Date | null }
    | undefined;

/** The rule, for the database as it is now. 404 for another school's student, 400 with the sentence when nothing can be booked. */
async function readBooking(db: Queryable, tenantId: string, studentId: string, lock = ''): Promise<LessonBooking> {
  const student = await studentRow(db, tenantId, studentId, lock);
  if (!student) throw new AppError('Student not found or does not belong to this organization', 404);
  const programs = (await loadProgramFacts(tenantId, [studentId], db)).get(studentId) ?? [];
  const booking = lessonBookingFor({ firstName: student.first_name, fullName: student.full_name, archivedAt: student.archived_at }, programs);
  if (booking.reason) throw new AppError(booking.reason, 400);
  return booking;
}

/** Before the locks: whether anything can be booked, and on what. */
export const bookingOf = (tenantId: string, studentId: string): Promise<LessonBooking> =>
  readBooking(poolQueryable, tenantId, studentId);

const HAS_EXTRA = 'EXISTS (SELECT 1 FROM enrollments x WHERE x.student_id = students.id AND x.tenant_id = students.tenant_id AND x.is_extra)';

/**
 * Two changes of one student's extra lessons wait for each other here. Student before
 * everything else (§107). For a student without extra lessons nothing is locked and
 * nobody waits: for them everything goes as it always did.
 */
export const holdStudent = async (db: Queryable, tenantId: string, studentId: string | null | undefined): Promise<void> => {
  if (studentId) await db.query(`SELECT id FROM students WHERE id = $1 AND tenant_id = $2 AND ${HAS_EXTRA} FOR NO KEY UPDATE`, [studentId, tenantId]);
};

const STUDENT_OF = {
  fee: 'SELECT student_id FROM fee_flags WHERE id = $1 AND tenant_id = $2',
  payment: 'SELECT e.student_id FROM payments p JOIN enrollments e ON e.id = p.enrollment_id AND e.tenant_id = p.tenant_id WHERE p.id = $1 AND p.tenant_id = $2',
  writeOff: 'SELECT e.student_id FROM balance_write_offs w JOIN enrollments e ON e.id = w.enrollment_id AND e.tenant_id = w.tenant_id WHERE w.id = $1 AND w.tenant_id = $2',
  followUp: "SELECT related_entity_id FROM notifications WHERE id = $1 AND tenant_id = $2 AND related_entity_type = 'student' AND type = 'follow_up_due'",
};

/** holdStudent for a change that only names the fee, the payment, the write-off or the follow-up. Gives the student's id, or null without extra lessons: then there is nothing to settle. */
export async function holdStudentOf(db: Queryable, tenantId: string, what: keyof typeof STUDENT_OF, id: string): Promise<string | null> {
  const { rows } = await db.query(`SELECT id FROM students WHERE tenant_id = $2 AND id = (${STUDENT_OF[what]}) AND ${HAS_EXTRA} FOR NO KEY UPDATE`, [id, tenantId]);
  return rows[0]?.id ?? null;
}

/**
 * Inside the booking's transaction: the program the new lessons go to, held until
 * the commit (§106). Extra lessons get a new one when none is going on. `expected`
 * is what bookingOf said before the locks: when that was a program that ended in
 * the meantime, nothing is booked, because nobody has been told of extra lessons.
 */
export async function holdProgramToBookOn(
  db: Queryable,
  tenantId: string,
  studentId: string,
  expected: LessonBooking,
  userId: string | undefined
): Promise<{ id: string; hasOwnPrice: boolean }> {
  const booking = await readBooking(db, tenantId, studentId, 'FOR NO KEY UPDATE');
  if (!expected.extra && booking.enrollmentId !== expected.enrollmentId) {
    throw new AppError('The program of this student changed in the meantime. Look at it again.', 400);
  }
  const { rows } = await db.query('SELECT id, status, total_cost FROM enrollments WHERE id = $1 AND tenant_id = $2 FOR SHARE', [booking.enrollmentId, tenantId]);
  if (rows[0]?.status === 'active') return { id: rows[0].id, hasOwnPrice: rows[0].total_cost !== null };
  if (!booking.extra) throw new AppError('The program of this student changed in the meantime. Look at it again.', 400);

  const timezone = resolveTenantTimezone((await getTenantSettings(tenantId, db))?.timezone);
  const made = await db.query(
    `INSERT INTO enrollments (tenant_id, student_id, program_type, is_extra, hours_required, license_type, enrollment_date, created_by, updated_by)
     SELECT tenant_id, student_id, 'driver_training', true, 0, license_type, $3, $4, $4
       FROM enrollments WHERE id = $1 AND tenant_id = $2
     RETURNING id`,
    [booking.enrollmentId, tenantId, tenantToday(timezone), userId ?? null]
  );
  const { id } = made.rows[0];
  await recordAudit(
    { tenantId, actorUserId: userId, action: 'enrollment.extra_started', subjectType: 'enrollment', subjectId: id, oldValue: null, newValue: { status: 'active', finishedEnrollmentId: booking.enrollmentId } },
    db
  );
  return { id, hasOwnPrice: false };
}

/**
 * Ends the extra program that is going on, or lets the last one run again, as the
 * lessons, the money, the fees and the follow-up are now (§135). It ends when no
 * extra lesson is on the calendar, the student owes nothing, no fee is unpaid and
 * no no-show follow-up is open. An ended one runs again when one of those is there
 * again because of an extra lesson.
 *
 * In the caller's transaction, after its change: both are saved, or neither is.
 * A caller that locks a payment or a fee first must call holdStudent before that.
 */
export async function settleExtraLessons(
  db: Queryable,
  tenantId: string,
  studentId: string | null | undefined,
  userId: string | null | undefined
): Promise<void> {
  if (!studentId) return;
  const any = await db.query('SELECT 1 FROM enrollments WHERE student_id = $1 AND tenant_id = $2 AND is_extra LIMIT 1', [studentId, tenantId]);
  if (any.rows.length === 0) return;

  await holdStudent(db, tenantId, studentId);
  // One statement, read after the lock: who waited sees what the other one saved.
  const { rows } = await db.query(
    `SELECT e.id, e.status, s.archived_at IS NOT NULL AS archived,
            EXISTS (SELECT 1 FROM lessons l WHERE l.enrollment_id = e.id AND l.tenant_id = e.tenant_id AND l.status = 'scheduled') AS booked,
            EXISTS (SELECT 1 FROM fee_flags f JOIN lessons l ON l.id = f.lesson_id AND l.tenant_id = f.tenant_id
                     WHERE f.tenant_id = e.tenant_id AND f.student_id = e.student_id AND f.status = 'outstanding' AND l.enrollment_id = e.id) AS own_fee,
            EXISTS (SELECT 1 FROM fee_flags f WHERE f.tenant_id = e.tenant_id AND f.student_id = e.student_id AND f.status = 'outstanding') AS any_fee,
            EXISTS (SELECT 1 FROM notifications n WHERE n.tenant_id = e.tenant_id AND n.related_entity_type = 'student' AND n.related_entity_id = e.student_id
                       AND n.type = 'follow_up_due' AND n.is_read = false)
              AND EXISTS (SELECT 1 FROM lessons l JOIN enrollments le ON le.id = l.enrollment_id AND le.tenant_id = l.tenant_id
                           WHERE le.student_id = e.student_id AND l.tenant_id = e.tenant_id AND l.status = 'no_show') AS follow_up,
            (SELECT l.enrollment_id FROM lessons l JOIN enrollments le ON le.id = l.enrollment_id AND le.tenant_id = l.tenant_id
              WHERE le.student_id = e.student_id AND l.tenant_id = e.tenant_id AND l.status = 'no_show'
              ORDER BY l.reviewed_at DESC NULLS LAST, l.date DESC LIMIT 1) AS missed_in,
            EXISTS (SELECT 1 FROM enrollments o WHERE o.student_id = e.student_id AND o.tenant_id = e.tenant_id
                       AND o.program_type = 'driver_training' AND o.status = 'active' AND NOT o.is_extra) AS other_active
       FROM enrollments e JOIN students s ON s.id = e.student_id AND s.tenant_id = e.tenant_id
      WHERE e.student_id = $1 AND e.tenant_id = $2 AND e.is_extra
      ORDER BY e.created_at DESC, e.id`,
    [studentId, tenantId]
  );
  const balances = await loadEnrollmentBalances(tenantId, { studentId }, db);
  const owedOn = (id: string) => balances.get(id)?.summary.outstandingBalance ?? 0;
  const line = (id: string, action: 'enrollment.extra_ended' | 'enrollment.extra_running_again', from: string, to: string) =>
    recordAudit({ tenantId, actorUserId: userId, action, subjectType: 'enrollment', subjectId: id, oldValue: { status: from }, newValue: { status: to } }, db);

  const running = rows.find((e) => e.status === 'active');
  if (running) {
    if (rows.some((e) => e.booked) || studentMoney(balances.values()).owed > 0 || running.any_fee || running.follow_up) return;
    await db.query(
      `UPDATE enrollments SET status = 'completed', completed = true, completed_at = now(), completed_by = $3, updated_by = $3 WHERE id = $1 AND tenant_id = $2`,
      [running.id, tenantId, userId ?? null]
    );
    return line(running.id, 'enrollment.extra_ended', 'active', 'completed');
  }

  const again = rows.find((e) => e.status === 'completed' && (e.booked || e.own_fee || owedOn(e.id) > 0 || (e.follow_up && e.missed_in === e.id)));
  // Behind the wheel once more (one program at a time), or archived: it stays ended, and the money and the fee show as of any other program.
  if (!again || again.other_active || again.archived) return;
  await db.query(
    `UPDATE enrollments SET status = 'active', completed = false, completed_at = NULL, completed_by = NULL, updated_by = $3 WHERE id = $1 AND tenant_id = $2`,
    [again.id, tenantId, userId ?? null]
  );
  return line(again.id, 'enrollment.extra_running_again', 'completed', 'active');
}
