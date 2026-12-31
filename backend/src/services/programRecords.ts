/**
 * What the records of a program are made from (docs/ARCHITECTURE.md §125):
 * holding the program still, and the hours really done. Used when a program is
 * completed and when a certificate is issued.
 */

import type { Enrollment, Lesson } from '../types';
import { canonicalDecimal, type ProgramHours } from '../utils/canonicalCertificate';
import { keysToCamel } from '../utils/caseConversion';
import { countsAsDriving } from '../utils/drivingLessons';
import type { Queryable } from './balanceService';
import { loadOtherSchoolHours, minutesThatCount } from './otherSchoolHoursReads';
import { minutesIn } from './studentProgressService';

export interface LockedProgram {
  student: { id: string; dateOfBirth: Date | null; archivedAt: Date | null };
  enrollment: Enrollment;
}

/**
 * Holds the student and the program for the rest of the transaction, so that
 * nobody completes, drops, archives or deletes them, or changes their hours
 * from another school, in between. Student first, then enrollment: the order
 * of studentService and closeOutService. Null when this school has no such
 * program.
 *
 * `studentLock`: FOR SHARE lets two programs of one student be held at once.
 * Reopening looks at the student's other programs, so it takes FOR NO KEY
 * UPDATE, which only one can hold. Not FOR UPDATE: a new program being saved
 * would then wait for us, and we for it.
 */
export async function lockProgram(
  db: Queryable,
  tenantId: string,
  enrollmentId: string,
  studentLock: 'FOR SHARE' | 'FOR NO KEY UPDATE' = 'FOR SHARE'
): Promise<LockedProgram | null> {
  const student = await db.query(
    `SELECT s.id, s.date_of_birth, s.archived_at
       FROM students s
      WHERE s.tenant_id = $2
        AND s.id = (SELECT e.student_id FROM enrollments e WHERE e.id = $1 AND e.tenant_id = $2)
        ${studentLock}`,
    [enrollmentId, tenantId]
  );
  const enrollment = await db.query(`SELECT * FROM enrollments WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, [enrollmentId, tenantId]);
  if (student.rows.length === 0 || enrollment.rows.length === 0) return null;
  return {
    student: keysToCamel(student.rows[0]) as LockedProgram['student'],
    enrollment: keysToCamel(enrollment.rows[0]) as Enrollment,
  };
}

/**
 * The hours of a program as they are now, for its records. The caller holds the
 * enrollment's row, and `program` is that row as locked: hours from another
 * school can't change then, and our lessons are read in one statement, so the
 * figures always belong together.
 *
 * Behind the wheel: minutes are added up first and only then become hours, as
 * in §122 and §124. Driver education: what the office entered, "" when nothing
 * was. The required hours never stand in for the real ones.
 */
export async function loadProgramHours(
  db: Queryable,
  tenantId: string,
  program: Pick<Enrollment, 'id' | 'programType' | 'hoursRequired' | 'manualCompletedHours'>
): Promise<ProgramHours> {
  const hoursRequired = canonicalDecimal(program.hoursRequired);
  if (program.programType === 'driver_education') {
    return { hoursRequired, hoursTaught: '', hoursElsewhere: '', hoursTotal: canonicalDecimal(program.manualCompletedHours) };
  }
  const { rows } = await db.query(
    `SELECT duration, lesson_type, status FROM lessons WHERE enrollment_id = $1 AND tenant_id = $2 AND status = 'completed'`,
    [program.id, tenantId]
  );
  const lessons = rows.map((row) => keysToCamel(row) as Pick<Lesson, 'duration' | 'lessonType' | 'status'>);
  const taught = minutesIn(lessons.filter((l) => countsAsDriving(l.lessonType)), 'completed');
  const elsewhere = minutesThatCount((await loadOtherSchoolHours(tenantId, [program.id], db)).get(program.id));
  return {
    hoursRequired,
    hoursTaught: canonicalDecimal(taught / 60),
    hoursElsewhere: canonicalDecimal(elsewhere / 60),
    hoursTotal: canonicalDecimal((taught + elsewhere) / 60),
  };
}
