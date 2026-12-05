/**
 * Closed lists for Drop student (internally "close-out", docs/ARCHITECTURE.md §67).
 *
 * Each list must match its database CHECK constraint in
 * 010_student_close_out.sql exactly, and the frontend's copy in
 * frontend/src/utils/closeOutReasons.ts - closeOutReasons.test.ts
 * checks all three agree (same pattern as utils/timeOffReasons.ts, §59).
 */

export const CLOSE_OUT_REASONS = [
  'dropped_out',
  'moved_away',
  'switched_school',
  'finished_elsewhere',
  'duplicate_record',
  'other',
] as const;
export type CloseOutReason = (typeof CLOSE_OUT_REASONS)[number];

/** Plain-language labels, also written into enrollments.withdrawn_reason. */
export const CLOSE_OUT_REASON_LABELS: Record<CloseOutReason, string> = {
  dropped_out: 'Dropped out / stopped responding',
  moved_away: 'Moved away',
  switched_school: 'Switched to another school',
  finished_elsewhere: 'Finished elsewhere / no longer needed',
  duplicate_record: 'Duplicate record',
  other: 'Other',
};

export const WRITE_OFF_REASONS = ['uncollectable', 'goodwill', 'billing_error', 'other'] as const;
export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number];

export const WRITE_OFF_REASON_LABELS: Record<WriteOffReason, string> = {
  uncollectable: 'Uncollectable',
  goodwill: 'Goodwill / waived',
  billing_error: 'Billing error',
  other: 'Other',
};

export const WRITE_OFF_REVERSAL_REASONS = ['written_off_by_mistake', 'family_paid', 'other'] as const;
export type WriteOffReversalReason = (typeof WRITE_OFF_REVERSAL_REASONS)[number];

export const WRITE_OFF_REVERSAL_REASON_LABELS: Record<WriteOffReversalReason, string> = {
  written_off_by_mistake: 'Written off by mistake',
  family_paid: 'The family is paying after all',
  other: 'Other',
};

/** "Other" always needs a note; everything else may have one. */
export function noteRequired(reasonCode: string): boolean {
  return reasonCode === 'other';
}

export function hasNote(note: unknown): note is string {
  return typeof note === 'string' && note.trim().length > 0;
}

/**
 * The withdrawal reason text a drop writes into enrollments.withdrawn_reason,
 * so every screen that already shows that column (Students list "Dropped"
 * reason, the withdrawal transcript) shows the drop reason with no change.
 * Rows written before the rename keep their "Closed out: ..." text - stored
 * history is never rewritten.
 */
export function closeOutWithdrawnReasonText(reasonCode: CloseOutReason, note: string | null): string {
  const label = CLOSE_OUT_REASON_LABELS[reasonCode];
  return note && note.trim() ? `Dropped: ${label} - ${note.trim()}` : `Dropped: ${label}`;
}
