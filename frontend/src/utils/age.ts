/**
 * Age Calculation Utility
 */

import { toDateOnlyString } from './timeFormat';

const YYYY_MM_DD = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Age in whole years on the school's calendar day `todayStr`.
 *
 * Pure calendar arithmetic on two YYYY-MM-DD values - no browser clock and
 * no `new Date()` on the birth date (fix/date-decisions, ARCHITECTURE
 * section 61). The old version read the date of birth with `new Date(dob)`
 * (midnight UTC = the previous evening in every US zone) and "today" from
 * the browser, so a student's age went up the DAY BEFORE their birthday -
 * and age decides minor status (guardian, DMV certificate rules).
 *
 * A Feb 29 birthday counts from Mar 1 in non-leap years (the same rule as
 * the backend's calculateAge).
 *
 * @param dob - Date of birth: API ISO string, YYYY-MM-DD, or Date (or null)
 * @param todayStr - The school's today as YYYY-MM-DD (tenantNow.today) -
 *   REQUIRED so a caller can't fall back to the browser's clock. Pass
 *   `undefined` while tenantNow is still loading.
 * @returns Age in years, or null if either date is unknown (callers treat
 *   an unknown age as a minor, the safe default)
 */
export function calculateAge(
  dob: string | Date | null | undefined,
  todayStr: string | null | undefined
): number | null {
  if (!dob || !todayStr) return null;
  const birth = YYYY_MM_DD.exec(toDateOnlyString(dob));
  const today = YYYY_MM_DD.exec(todayStr);
  if (!birth || !today) return null;

  const [, by, bm, bd] = birth.map(Number);
  const [, ty, tm, td] = today.map(Number);

  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age--;
  return age;
}
