import type { CardView, Tone } from '@/utils/studentCards';

// Amber (attention) and green (finish) are fixed; blue is the accent.
export const STEP_COLOR: Record<Tone, string> = {
  attention: '!bg-status-warning-border/50 !text-status-warning-text dark:!bg-status-warning-bg',
  done: '!bg-status-success-border/50 !text-status-success-text dark:!bg-status-success-bg',
  accent: '',
  plain: '',
};

/** Amber only on the words that need attention. */
const BOLD = 'font-semibold text-status-warning-text';
export const lineClass = (view: CardView) => (view.bold === 'line' ? BOLD : 'text-tx-secondary');
export const moneyClass = (view: CardView) => (view.bold === 'money' ? BOLD : 'text-tx-secondary');
