// The ONE frontend copy of the Close out student lists (docs/ARCHITECTURE.md
// §67): the close-out reason, the write-off reason and the write-off
// reversal reason. Dropdowns, the student record and the Archive worklist
// all read their labels from here, so the wording can't drift.
//
// Each `value` must be exactly what the database allows (the CHECK
// constraints in backend/database/migrations/010_student_close_out.sql) and
// what the backend accepts (backend/src/utils/closeOutReasons.ts) - same
// set, same order. A backend test reads this file and fails if they ever
// disagree (same pattern as timeOffReasons.ts).

export const CLOSE_OUT_REASONS = [
  { value: 'dropped_out', label: 'Dropped out / stopped responding' },
  { value: 'moved_away', label: 'Moved away' },
  { value: 'switched_school', label: 'Switched to another school' },
  { value: 'finished_elsewhere', label: 'Finished elsewhere / no longer needed' },
  { value: 'duplicate_record', label: 'Duplicate record' },
  { value: 'other', label: 'Other' },
] as const;

export type CloseOutReason = (typeof CLOSE_OUT_REASONS)[number]['value'];

export const WRITE_OFF_REASONS = [
  { value: 'uncollectable', label: 'Uncollectable' },
  { value: 'goodwill', label: 'Goodwill / waived' },
  { value: 'billing_error', label: 'Billing error' },
  { value: 'other', label: 'Other' },
] as const;

export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number]['value'];

export const WRITE_OFF_REVERSAL_REASONS = [
  { value: 'written_off_by_mistake', label: 'Written off by mistake' },
  { value: 'family_paid', label: 'The family is paying after all' },
  { value: 'other', label: 'Other' },
] as const;

export type WriteOffReversalReason = (typeof WRITE_OFF_REVERSAL_REASONS)[number]['value'];

/** "Other" always needs a note; the server checks this too. */
export function noteRequired(value: string): boolean {
  return value === 'other';
}

function labelFrom(list: readonly { value: string; label: string }[], value: string | null | undefined): string {
  if (!value) return '—';
  return list.find((reason) => reason.value === value)?.label ?? value;
}

export const getCloseOutReasonLabel = (value: string | null | undefined) => labelFrom(CLOSE_OUT_REASONS, value);
export const getWriteOffReasonLabel = (value: string | null | undefined) => labelFrom(WRITE_OFF_REASONS, value);
export const getWriteOffReversalReasonLabel = (value: string | null | undefined) =>
  labelFrom(WRITE_OFF_REVERSAL_REASONS, value);
