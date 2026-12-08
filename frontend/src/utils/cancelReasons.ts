/**
 * Why a lesson was cancelled (docs/ARCHITECTURE.md §71) - the choices in
 * the instructor's cancel dialog and the label shown in Lesson History.
 *
 * Must match backend/src/utils/cancelReasons.ts and the lessons CHECK in
 * migration 012 (backend cancelReasons.test.ts checks all three).
 */

export const CANCEL_REASONS = [
  { value: 'student_requested', label: 'Student asked to cancel' },
  { value: 'instructor_or_school', label: 'Instructor / school cancelled' },
] as const;

export type CancelReason = (typeof CANCEL_REASONS)[number]['value'];

export function cancelReasonLabel(reason: string | null | undefined): string | null {
  return CANCEL_REASONS.find((r) => r.value === reason)?.label ?? null;
}
