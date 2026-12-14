import { AppError } from '../middleware/errorHandler';

/**
 * Student date rules, in ONE place (docs/ARCHITECTURE.md §74, "Student
 * details from the worksheet"). studentService.updateStudent calls them, so
 * the student page (PUT /students/:id) and Record from worksheet can't
 * drift apart.
 *
 *   - A date the student record holds must be a real calendar date,
 *     YYYY-MM-DD: a 400 naming the field (Postgres used to reject it later,
 *     which surfaced as a 500). Absent, null and empty mean "not provided"
 *     or "clear it", as before.
 *   - The permit issue date must be on or before the expiration, checked
 *     only when the update CHANGES either permit date, so a student who
 *     already has inconsistent dates on file can still have other fields
 *     edited (the student page sends both dates on every save).
 *
 * Pure: no database access. The caller passes what is on file.
 */

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

const DATE_FIELDS = {
  dateOfBirth: 'Date of birth',
  learnerPermitIssueDate: 'Permit issue date',
  learnerPermitExpiration: 'Permit expiration',
} as const;

/** True for a real calendar date written YYYY-MM-DD (2009-02-30 is not). */
export function isCalendarDate(value: string): boolean {
  const m = DATE_ONLY.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d;
}

const notProvided = (v: unknown) => v === undefined || v === null || v === '';
// Internal callers may pass a Date (the API always sends text).
const isValidDateObject = (v: unknown): v is Date => v instanceof Date && !Number.isNaN(v.getTime());

/** Every date field present in the update must be a real YYYY-MM-DD date. */
export function checkStudentDateFormats(patch: Record<string, unknown>): void {
  for (const [field, label] of Object.entries(DATE_FIELDS)) {
    const value = patch[field];
    if (notProvided(value) || isValidDateObject(value)) continue;
    if (typeof value !== 'string' || !isCalendarDate(value)) {
      throw new AppError(`${label} must be a real date (YYYY-MM-DD)`, 400);
    }
  }
}

/**
 * Permit issue date on or before expiration, when the update changes either
 * one. `onFile` holds the stored dates as YYYY-MM-DD text (or null).
 */
export function checkPermitDateOrder(
  patch: Record<string, unknown>,
  onFile: { issueDate: string | null; expiration: string | null }
): void {
  const resulting = (field: 'learnerPermitIssueDate' | 'learnerPermitExpiration', stored: string | null): string | null => {
    const value = patch[field];
    if (value === undefined) return stored;
    if (notProvided(value)) return null;
    return isValidDateObject(value) ? value.toISOString().slice(0, 10) : (value as string);
  };
  const issueDate = resulting('learnerPermitIssueDate', onFile.issueDate);
  const expiration = resulting('learnerPermitExpiration', onFile.expiration);
  const changed = issueDate !== onFile.issueDate || expiration !== onFile.expiration;
  if (!changed || issueDate === null || expiration === null) return;
  // YYYY-MM-DD strings compare in calendar order.
  if (issueDate > expiration) {
    throw new AppError('The permit issue date must be on or before the permit expiration date', 400);
  }
}
