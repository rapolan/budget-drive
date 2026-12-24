import type { LessonState } from '@/utils/homeDay';

/** A lesson's colors by state: Home's day, and the Lessons calendar's Day and Week. */
export const LOOK: Record<LessonState, string> = {
  done: 'border-transparent bg-surface3/70 text-tx-primary',
  mark: 'border-status-warning-strong bg-status-warning-bg text-status-warning-text',
  now: 'border-primary bg-surface text-tx-primary',
  upcoming: 'border-transparent bg-accent-soft text-primary',
  cancelled: 'border-dashed border-edge-strong bg-surface text-tx-muted',
  no_show: 'border-dashed border-edge-strong bg-surface text-tx-muted',
};
