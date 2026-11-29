/**
 * Shared "DOB required to continue" gate (student-dob-optional).
 *
 * A student may be created and booked with no date of birth at all (see
 * studentService.createStudent/createStudentWithGuardian) - an unknown DOB
 * is treated as a minor everywhere age matters (calculateAge returns null,
 * isMinor = age === null || age < 18), the safest assumption. The ONE place
 * this is not enough is completion/certificate/transcript generation: those
 * are permanent, legally-meaningful records, and a few of them read age
 * directly (adult-vs-minor language, guardian sign-off). Call this at the
 * start of each such write path, right after fetching the student's own
 * date_of_birth, so every caller throws the exact same error shape rather
 * than each one inventing its own message/code.
 */
import { AppError } from '../middleware/errorHandler';

export function requireDateOfBirth(dateOfBirth: unknown): void {
  if (!dateOfBirth) {
    throw new AppError("Add this student's date of birth to continue", 400, undefined, 'DOB_REQUIRED');
  }
}
