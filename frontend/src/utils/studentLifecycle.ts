// The ONE frontend copy of the student lifecycle labels and colours
// (docs/ARCHITECTURE.md §67): Active / Dropped / Completed / Archived. The
// status itself always comes from the server (student.lifecycleStatus,
// closeOutRecords.studentLifecycleFor) - never worked out in the browser.
// Used by the Students list filter chips, the record header's status chip
// and Credits to refund, so the same status always reads and looks the same.
import type { StudentLifecycleStatus } from '@/types';

/** A FilterButton variant name; the header chip maps it to a soft badge. */
export type LifecycleTone = 'default' | 'warning' | 'success' | 'info';

export const LIFECYCLE_STATUSES: { value: StudentLifecycleStatus; label: string; tone: LifecycleTone }[] = [
  // Active is the normal case: neutral, so it doesn't shout.
  { value: 'active', label: 'Active', tone: 'default' },
  { value: 'dropped', label: 'Dropped', tone: 'warning' },
  { value: 'completed', label: 'Completed', tone: 'success' },
  { value: 'archived', label: 'Archived', tone: 'info' },
];

export const isLifecycleStatus = (v: string): v is StudentLifecycleStatus =>
  LIFECYCLE_STATUSES.some((s) => s.value === v);

export function lifecycleInfo(status: StudentLifecycleStatus): { label: string; tone: LifecycleTone } {
  return LIFECYCLE_STATUSES.find((s) => s.value === status) ?? { label: status, tone: 'default' };
}

/** Soft badge classes per tone - the same hues as FilterButton's variants. */
export const LIFECYCLE_CHIP_CLASSES: Record<LifecycleTone, string> = {
  default: 'bg-surface2 text-tx-secondary border-edge-strong',
  warning: 'bg-status-warning-bg text-status-warning-text border-status-warning-border/50',
  success: 'bg-status-success-bg text-status-success-text border-status-success-border/50',
  info: 'bg-status-info-bg text-primary border-primary/30',
};
