/**
 * Why a lesson was cancelled (docs/ARCHITECTURE.md §71).
 *
 * Must match the lessons_cancel_reason_check CHECK in
 * 012_lesson_cancel_reason.sql and the frontend's copy in
 * frontend/src/utils/cancelReasons.ts - cancelReasons.test.ts checks all
 * three agree (same pattern as utils/closeOutReasons.ts).
 *
 * Required when an instructor cancels; optional for the office (their
 * cancel flow is unchanged and does not ask).
 */

export const CANCEL_REASONS = ['student_requested', 'instructor_or_school'] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

export const CANCEL_REASON_LABELS: Record<CancelReason, string> = {
  student_requested: 'Student asked to cancel',
  instructor_or_school: 'Instructor / school cancelled',
};

/** A cancel for this reason never creates a late-cancellation fee flag. */
export const cancelReasonWaivesFee = (reason: CancelReason | null | undefined): boolean =>
  reason === 'instructor_or_school';
