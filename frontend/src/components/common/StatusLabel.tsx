import React from 'react';

/** The colors of a word, a box or a label that says how something stands. They follow light and dark by themselves. */
const TONES = {
  success: 'border-status-success-border bg-status-success-bg text-status-success-text',
  warning: 'border-status-warning-border bg-status-warning-bg text-status-warning-text',
  danger: 'border-status-danger-border bg-status-danger-bg text-status-danger-text',
  info: 'border-status-info-border bg-status-info-bg text-status-info-text',
  terracotta: 'border-status-terracotta-border bg-status-terracotta-bg text-status-terracotta-text',
  gold: 'border-gold-border bg-gold-bg text-gold-text',
  accent: 'border-primary/40 bg-accent-soft text-primary',
  neutral: 'border-edge-strong bg-surface2 text-tx-secondary',
} as const;
export type StatusTone = keyof typeof TONES;

interface StatusLabelProps extends React.HTMLAttributes<HTMLSpanElement> {
  tone: StatusTone;
}

/** How something stands, in a word (docs/ARCHITECTURE.md §134). The color only helps: never leave the word out. */
export const StatusLabel: React.FC<StatusLabelProps> = ({ tone, className = '', children, ...rest }) => (
  <span {...rest} className={`inline-flex max-w-full shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-sm font-medium leading-5 ${TONES[tone]} ${className}`}>
    {children}
  </span>
);
