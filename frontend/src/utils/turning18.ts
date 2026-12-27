/**
 * Turning-18 Alert Predicate
 *
 * Fires only when a student is on the hours track (age-derived or pinned
 * via trackOverride) and there are hours still to book: completed and
 * scheduled together are less than hours_required (progress.hoursToBook). A student who has booked enough lessons to finish must
 * NOT trigger this alert, even if they haven't completed those hours yet.
 *
 * All numbers consumed here come from the backend-computed progress
 * payload (student.progress).
 */

import type { Student } from '@/types';
import { calculateAge } from './age';

/**
 * `todayStr` is the school's today (tenantNow.today) - REQUIRED, so age is
 * judged on the school's calendar day, never the browser's (fix/date-decisions,
 * ARCHITECTURE section 61). While it is still loading (undefined), age is
 * unknown and no alert fires.
 */
export function needsTurning18Alert(student: Student, todayStr: string | null | undefined): boolean {
  if (!student.progress || student.progress.track !== 'hours') return false;
  if (student.progress.needsDateOfBirth) return false;

  const age = calculateAge(student.dateOfBirth ?? null, todayStr);
  if (age === null || age < 18) return false;

  return (student.progress.hoursToBook ?? 0) > 0;
}
