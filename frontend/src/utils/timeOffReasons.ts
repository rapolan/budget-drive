// The ONE frontend list of instructor time-off reasons: the dropdown on the
// Time Off form and the Reason column both read it, so the wording can't
// drift between them (same idea as adjustmentReasons.ts).
//
// `value` must be exactly what the database allows
// (instructor_time_off_reason_check) and what the backend accepts
// (backend/src/utils/timeOffReasons.ts) - lowercase, same set, same order.
// A backend test reads this file and fails if the values ever disagree.
// (fix/time-off-reason-dropdown, docs/ARCHITECTURE.md section 59)
export const TIME_OFF_REASONS = [
  { value: 'vacation', label: 'Vacation' },
  { value: 'sick', label: 'Sick' },
  { value: 'personal', label: 'Personal' },
  { value: 'training', label: 'Training' },
  { value: 'maintenance', label: 'Vehicle maintenance' },
  { value: 'holiday', label: 'Holiday' },
  { value: 'other', label: 'Other' },
] as const;

export type TimeOffReason = (typeof TIME_OFF_REASONS)[number]['value'];

/**
 * Friendly label for a stored reason ("maintenance" -> "Vehicle
 * maintenance"). An unknown value is shown as-is rather than hidden, and a
 * missing one as an em dash - matching how the table rendered it before.
 */
export function getTimeOffReasonLabel(value: string | null | undefined): string {
  if (!value) return '—';
  return TIME_OFF_REASONS.find((reason) => reason.value === value)?.label ?? value;
}
