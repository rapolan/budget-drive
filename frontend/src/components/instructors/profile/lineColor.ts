export type LineTone = 'plain' | 'warning' | 'danger';
export const LINE_COLOR: Record<LineTone, string> = {
  plain: 'text-tx-secondary',
  warning: 'text-status-warning-text',
  danger: 'text-status-danger-text',
};
