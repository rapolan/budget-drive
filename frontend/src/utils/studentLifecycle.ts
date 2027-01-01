// The ONE frontend copy of the student lifecycle labels and colours
// (docs/ARCHITECTURE.md §67): Active / Dropped / Completed / Archived. The
// status itself always comes from the server (student.lifecycleStatus,
// closeOutRecords.studentLifecycleFor) - never worked out in the browser.
// Used by the Students page's filters, the record header's status chip
// and Credits to refund, so the same status always reads and looks the same.
import type { StudentLifecycleStatus } from '@/types';

/** The color of its <StatusLabel>; `default` is the neutral one, `info` the accent. */
export type LifecycleTone = 'default' | 'warning' | 'success' | 'info';

export const LIFECYCLE_STATUSES: { value: StudentLifecycleStatus; label: string; tone: LifecycleTone }[] = [
  // Active is the normal case: neutral, so it doesn't shout.
  { value: 'active', label: 'Active', tone: 'default' },
  { value: 'dropped', label: 'Dropped', tone: 'warning' },
  { value: 'completed', label: 'Completed', tone: 'success' },
  { value: 'archived', label: 'Archived', tone: 'info' },
];

export function lifecycleInfo(status: StudentLifecycleStatus): { label: string; tone: LifecycleTone } {
  return LIFECYCLE_STATUSES.find((s) => s.value === status) ?? { label: status, tone: 'default' };
}
