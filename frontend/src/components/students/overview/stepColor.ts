import type { Tone } from '@/utils/studentCards';

// Amber (attention) and green (finish) are fixed; blue is the accent.
export const STEP_COLOR: Record<Tone, string> = {
  attention: '!bg-status-warning-border/50 !text-status-warning-text dark:!bg-status-warning-bg',
  done: '!bg-status-success-border/50 !text-status-success-text dark:!bg-status-success-bg',
  accent: '',
  plain: '',
};
