/**
 * services/extraLessons.ts for a student without extra lessons, for tests that
 * answer each query by hand: `vi.mock('../services/extraLessons', () => import('./mocks/noExtraLessons'))`.
 * A booking asks the same two questions as the real one for a program that is going
 * on. What the real one does is in extraLessonsRealDb.integration.test.ts.
 */
import { AppError } from '../../middleware/errorHandler';
import type { LessonBooking } from '../../types';

interface Db { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> }

export async function bookingOf(tenantId: string, studentId: string): Promise<LessonBooking> {
  const { query } = (await import('../../config/database')) as unknown as Db;
  const student = await query('SELECT id FROM students WHERE id = $1 AND tenant_id = $2', [studentId, tenantId]);
  if (student.rows.length === 0) throw new AppError('Student not found or does not belong to this organization', 404);
  const { getActiveDriverTrainingEnrollment } = await import('../../services/enrollmentService');
  const active = await getActiveDriverTrainingEnrollment(studentId, tenantId);
  if (!active) throw new AppError('This student has no behind the wheel.', 400);
  return { extra: false, enrollmentId: active.id, reason: null };
}
export async function holdProgramToBookOn(db: Db, tenantId: string, _studentId: string, { enrollmentId }: LessonBooking) {
  const { rows } = await db.query('SELECT status FROM enrollments WHERE id = $1 AND tenant_id = $2 FOR SHARE', [enrollmentId, tenantId]);
  if (rows[0]?.status !== 'active') throw new AppError('The program of this student changed in the meantime. Look at it again.', 400);
  return { id: enrollmentId, hasOwnPrice: false };
}
export const refuseExtra = () => undefined;
export const holdStudent = async () => undefined;
export const holdStudentOf = async () => null;
export const settleExtraLessons = async () => undefined;
export const loadProgramFacts = async () => new Map();
export const extraLessonsOf = () => null;
export const lessonBookingFor = (): LessonBooking => ({ extra: false, enrollmentId: null, reason: null });
// The sentences: only somebody with extra lessons ever reads them.
export const [EXTRA_HAS_NO_CERTIFICATE, EXTRA_ENDS_ITSELF, EXTRA_HAS_NO_HOURS, EXTRA_IS_OVER, EXTRA_IS_RUNNING_REOPEN, EXTRA_IS_RUNNING_ADD, EXTRA_IS_RUNNING_ARCHIVE, EXTRA_IS_RUNNING_DROP, EXTRA_IS_BOOKED_WRITE_OFF] = Array<string>(9).fill('');
