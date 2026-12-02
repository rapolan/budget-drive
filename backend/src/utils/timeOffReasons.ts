/**
 * The ONE backend list of allowed instructor time-off reasons
 * (fix/time-off-reason-dropdown, docs/ARCHITECTURE.md section 59).
 *
 * Must match `instructor_time_off.reason`'s CHECK constraint
 * (`instructor_time_off_reason_check`, 001_baseline.sql) exactly - lowercase,
 * same set. A real-database test checks the constraint still accepts every
 * value here and nothing else, and a test checks the frontend dropdown
 * (frontend/src/utils/timeOffReasons.ts) offers the same values.
 *
 * Used by the time-off routes' validation (400 with this list instead of a
 * database 500) and by the InstructorTimeOff type.
 */
export const TIME_OFF_REASONS = [
  'vacation',
  'sick',
  'personal',
  'training',
  'maintenance',
  'holiday',
  'other',
] as const;

export type TimeOffReason = (typeof TIME_OFF_REASONS)[number];
